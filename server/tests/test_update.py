"""Test dell'aggiornamento automatico (server/update.py): gira a ogni avvio, un errore qui blocca l'app.

Ogni prova lancia update.py come fa l'app, su un'installazione finta in una cartella temporanea e con uno ZIP
locale al posto di GitHub. Il Python della .venv finta è uno script che registra le chiamate a pip.
"""
import importlib.util
import io
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import textwrap
import unittest
import ssl
import urllib.error
from unittest import mock
import zipfile
from pathlib import Path

UPDATE = Path(__file__).resolve().parent.parent / "update.py"
A, B, C = "a" * 40, "b" * 40, "c" * 40
APP = "import common\n"
HTML = "<html>1</html>"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@unittest.skipIf(sys.platform == "win32", "usa uno script al posto del Python della .venv")
class UpdateTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="reelfx-test-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.root = self.tmp / "Reel FX é"   # spazi e accenti nel percorso
        self.zips = self.tmp / "zips"
        self.zips.mkdir()
        self.port = free_port()
        py = self.root / ".venv/bin/python"
        py.parent.mkdir(parents=True)
        py.write_text(textwrap.dedent(f"""\
            #!/bin/bash
            if [ "$2" = pip ]; then
              echo "pip" >> "{self.tmp}/pip.log"
              cp "${{@: -1}}" "{self.tmp}/librerie.txt"   # anche se poi fallisce: le librerie sono già cambiate
              [ -f "{self.tmp}/pip-kill" ] && kill -9 $PPID
              [ -f "{self.tmp}/pip-fail" ] && exit 1
              exit 0
            fi
            exec "{sys.executable}" "$@"
            """))
        py.chmod(0o755)

    # ------------------------------------------------------------ attrezzi
    def files(self, changes=None):
        """File di una versione finta; changes = {percorso: testo} (None = file assente)."""
        base = {"server/app.py": APP, "server/common.py": "X = 1\n", "server/update.py": UPDATE.read_text("utf-8"),
                "web/index.html": HTML, "requirements-lock.txt": "a==1\n", "ReelFX.app/Contents/MacOS/ReelFX": "#!/bin/bash\n"}
        return {k: v for k, v in {**base, **(changes or {})}.items() if v is not None}

    def zip(self, sha, changes=None, comment=True, raw=()):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for rel, text in self.files(changes).items():
                i = zipfile.ZipInfo(f"reelfx-{sha}/{rel}")
                i.external_attr = (0o100755 if "MacOS" in rel else 0) << 16
                z.writestr(i, text)
            for name, text in raw:
                z.writestr(name, text)
            if comment:
                z.comment = sha.encode()
        (self.zips / sha).write_bytes(buf.getvalue())

    def env(self, sha):
        (self.tmp / "sha").write_text(sha)
        return dict(os.environ, REELFX_DIR=str(self.root), REELFX_SHA_URL=(self.tmp / "sha").as_uri(),
                    REELFX_ZIP_BASE=self.zips.as_uri() + "/", REELFX_PORT=str(self.port))

    def run_update(self, sha, *args):
        script = self.root / "server/update.py"
        return subprocess.run([sys.executable, str(script if script.exists() else UPDATE), *args], env=self.env(sha),
                              capture_output=True, text=True, timeout=60)

    def install(self, sha=A, changes=None):
        self.zip(sha, changes)
        r = self.run_update(sha)
        self.assertEqual(r.returncode, 10, r.stdout + r.stderr)

    def text(self, rel):
        return (self.root / rel).read_text("utf-8")

    def version(self):
        return self.text(".work/version.txt")

    def pips(self):
        p = self.tmp / "pip.log"
        return len(p.read_text().split()) if p.exists() else 0

    def snapshot(self):
        return {p.relative_to(self.root): p.read_bytes() for p in self.root.rglob("*") if p.is_file() and ".work" not in p.parts}

    def module(self):
        """update.py caricato in questo processo, per simulare un guasto a metà."""
        os.environ["REELFX_DIR"] = str(self.root)
        self.addCleanup(os.environ.pop, "REELFX_DIR", None)
        spec = importlib.util.spec_from_file_location("upd_under_test", UPDATE)
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        m.say = lambda *_: None
        m.UPDATE.mkdir(parents=True, exist_ok=True)
        return m

    # ------------------------------------------------------------ prove
    def test_update_then_nothing_to_do(self):
        self.install()
        self.assertEqual(self.version(), A)
        self.assertTrue(os.access(self.root / "ReelFX.app/Contents/MacOS/ReelFX", os.X_OK))
        self.assertFalse((self.root / ".work/update").exists())
        self.assertEqual(self.run_update(A).returncode, 0)
        self.zip(B, {"web/index.html": "nuovo"})
        self.assertEqual(self.run_update(B).returncode, 10)
        self.assertEqual(self.text("web/index.html"), "nuovo")

    def test_user_files_survive_and_obsolete_are_removed(self):
        self.install(A, {"web/old.js": "vecchio", "web/toccato.js": "originale", "web/sub/x.js": "x"})
        mine = {"mio_video.mp4": "video", "tools/gt/frame.png": "png", "web/mio.js": "x"}
        for rel, t in mine.items():
            (self.root / rel).parent.mkdir(parents=True, exist_ok=True)
            (self.root / rel).write_text(t)
        (self.root / "web/toccato.js").write_text("modificato da me")
        self.zip(B)
        self.assertEqual(self.run_update(B).returncode, 10)
        for rel, t in mine.items():
            self.assertEqual(self.text(rel), t)
        self.assertEqual(self.text("web/toccato.js"), "modificato da me")
        self.assertFalse((self.root / "web/old.js").exists())
        self.assertFalse((self.root / "web/sub").exists())

    def test_first_run_without_manifest_deletes_nothing(self):
        (self.root / "server").mkdir()
        (self.root / "server/vecchio.py").write_text("x = 1")
        self.install()
        self.assertTrue((self.root / "server/vecchio.py").exists())

    def test_git_checkout_is_never_touched(self):
        (self.root / ".git").mkdir()
        (self.root / ".git/HEAD").write_text("ref: refs/heads/main")
        self.zip(A)
        self.assertEqual(self.run_update(A).returncode, 0)
        self.assertFalse((self.root / "server").exists())
        self.assertEqual(self.run_update(A, "--install-zip", str(self.zips / A)).returncode, 1)
        # .git svuotata dal vecchio aggiornamento: non è più una copia di sviluppo, l'app deve continuare ad aggiornarsi
        (self.root / ".git/HEAD").unlink()
        self.assertEqual(self.run_update(A).returncode, 10)

    def test_failed_pip_keeps_old_version_and_is_retried(self):
        self.install()
        n = self.pips()
        (self.tmp / "pip-fail").touch()
        self.zip(B, {"requirements-lock.txt": "a==2\n", "web/index.html": "nuovo"})
        for i in (1, 2):
            self.assertEqual(self.run_update(B).returncode, 0)
            self.assertEqual(self.pips(), n + 2 * i)   # quelle nuove, poi di nuovo quelle della versione installata
            self.assertEqual((self.version(), self.text("web/index.html")), (A, HTML))
        (self.tmp / "pip-fail").unlink()
        self.assertEqual(self.run_update(B).returncode, 10)
        self.assertEqual((self.version(), self.text("web/index.html")), (B, "nuovo"))
        self.assertEqual(self.run_update(B).returncode, 0)
        self.assertEqual(self.pips(), n + 5)   # librerie già a posto: pip non riparte a ogni avvio

    def test_refused_release_does_not_leave_its_libraries(self):
        self.install()
        libs = self.tmp / "librerie.txt"
        self.zip(B, {"requirements-lock.txt": "a==2\n", "server/app.py": "import modulo_che_manca\n"})
        self.assertEqual(self.run_update(B).returncode, 0)
        self.assertEqual((self.version(), libs.read_text()), (A, "a==1\n"))
        # pip si rompe a metà e non riesce nemmeno a tornare indietro: si rimedia appena torna una versione buona
        (self.tmp / "pip-fail").touch()
        self.run_update(B)
        (self.tmp / "pip-fail").unlink()
        libs.write_text("a==2, a metà")
        self.zip(C)   # stesse librerie di A
        self.assertEqual(self.run_update(C).returncode, 10)
        self.assertEqual(libs.read_text(), "a==1\n")

    def test_killed_during_pip(self):
        self.install()
        (self.tmp / "pip-kill").touch()
        self.zip(B, {"requirements-lock.txt": "a==2\n"})
        self.assertLess(self.run_update(B).returncode, 0)
        self.assertEqual(self.version(), A)
        (self.tmp / "pip-kill").unlink()
        self.assertEqual(self.run_update(B).returncode, 10)
        self.assertEqual(self.version(), B)

    def test_libraries_left_behind_by_the_old_updater_are_repaired_once(self):
        self.install()
        (self.root / ".work/req.sha").unlink()   # il vecchio aggiornamento non registrava le librerie
        n = self.pips()
        self.assertEqual(self.run_update(A).returncode, 0)
        self.assertEqual(self.pips(), n + 1)
        self.run_update(A)
        self.assertEqual(self.pips(), n + 1)

    def test_broken_release_is_refused_then_fixed(self):
        self.install()
        bad = {"sintassi in update.py": {"server/update.py": "def ("}, "import nel server": {"server/app.py": "import modulo_che_manca\n"},
               "json rovinato": {"web/t.json": "{"}, "manca index": {"web/index.html": None}}
        for i, (what, changes) in enumerate(bad.items()):
            sha = str(i) * 40
            self.zip(sha, changes)
            with self.subTest(what):
                r = self.run_update(sha)
                self.assertEqual(r.returncode, 0, r.stdout)
                self.assertIn("non riuscito", r.stdout)
                self.assertEqual((self.version(), self.text("server/app.py"), self.text("web/index.html")), (A, APP, HTML))
        self.zip(C)
        self.assertEqual(self.run_update(C).returncode, 10)

    def test_bad_downloads(self):
        self.install()
        self.zip(B)
        data = (self.zips / B).read_bytes()
        for what, d in {"troncato": data[:len(data) // 2], "pagina di un hotspot": b"<html>login</html>", "vuoto": b""}.items():
            (self.zips / B).write_bytes(d)
            with self.subTest(what):
                self.assertEqual(self.run_update(B).returncode, 0)
                self.assertEqual(self.version(), A)
        (self.zips / B).write_bytes(data)
        self.assertEqual(self.run_update(B).returncode, 10)
        (self.zips / C).write_bytes(data)   # commit scritto nello ZIP diverso da quello chiesto
        self.assertEqual(self.run_update(C).returncode, 0)
        self.assertEqual(self.version(), B)

    def test_zip_cannot_write_outside(self):
        self.install()
        out = self.tmp / "fuori.txt"
        for bad in (f"reelfx-{B}/../../fuori.txt", f"reelfx-{B}/{out}", "altro/fuori.txt", f"reelfx-{B}/C:\\fuori.txt"):
            self.zip(B, raw=[(bad, "x")])
            with self.subTest(bad):
                self.assertEqual(self.run_update(B).returncode, 0)
                self.assertEqual(self.version(), A)
                self.assertFalse(out.exists())
        self.zip(B, raw=[(f"reelfx-{B}/.work/version.txt", "x"), (f"reelfx-{B}/.venv/x", "x")])
        self.assertEqual(self.run_update(B).returncode, 10)
        self.assertEqual(self.version(), B)
        self.assertFalse((self.root / ".venv/x").exists())

    def test_interrupted_replacement_is_completed_offline(self):
        self.install(A, {"web/old.js": "vecchio"})
        self.zip(B, {"web/index.html": "nuovo", "server/common.py": "X = 2\n", "web/nuovo.js": "n"})
        m = self.module()
        sha, files = m.stage_zip(self.zips / B, B)
        real, calls = m.replace, []

        def cut(src, dst):   # la corrente salta dopo due file
            calls.append(dst)
            if len(calls) > 2:
                raise KeyboardInterrupt
            real(src, dst)
        m.replace = cut
        with self.assertRaises(KeyboardInterrupt):
            m.activate(sha, files)
        self.assertEqual(self.version(), A)
        r = self.run_update("offline")   # GitHub non raggiungibile: si completa lo stesso
        self.assertEqual(r.returncode, 10, r.stdout + r.stderr)
        self.assertEqual((self.version(), self.text("web/index.html"), self.text("server/common.py"), self.text("web/nuovo.js")),
                         (B, "nuovo", "X = 2\n", "n"))
        self.assertFalse((self.root / "web/old.js").exists())
        self.assertFalse((self.root / ".work/update").exists())

    def test_failed_replacement_rolls_back(self):
        self.install(A, {"web/old.js": "vecchio"})
        before = self.snapshot()
        self.zip(B, {"web/index.html": "nuovo", "server/common.py": "X = 2\n", "web/dir/nuovo.js": "n"})
        m = self.module()
        sha, files = m.stage_zip(self.zips / B, B)
        real = m.replace

        def locked(src, dst):
            if dst.name == "nuovo.js":
                raise PermissionError("file in uso")
            real(src, dst)
        m.replace = locked
        with self.assertRaises(PermissionError):
            m.activate(sha, files)
        self.assertEqual(before, self.snapshot())
        self.assertFalse((self.root / "web/dir").exists())
        self.assertEqual(self.version(), A)
        self.assertEqual(self.run_update(B).returncode, 10)

    def test_file_becomes_folder_and_back(self):
        self.install(A, {"web/x": "file"})
        self.zip(B, {"web/x/y.js": "dentro"})
        self.assertEqual(self.run_update(B).returncode, 10)
        self.assertEqual(self.text("web/x/y.js"), "dentro")
        self.zip(C, {"web/x": "di nuovo file"})
        self.assertEqual(self.run_update(C).returncode, 10)
        self.assertEqual(self.text("web/x"), "di nuovo file")

    def test_skipped_while_app_is_open(self):
        self.install()
        self.zip(B)
        with socket.socket() as s:
            s.bind(("127.0.0.1", self.port))
            s.listen()
            self.assertEqual(self.run_update(B).returncode, 0)
        self.assertEqual(self.version(), A)

    def test_launches_at_the_same_time(self):
        self.install()
        self.zip(B, {"requirements-lock.txt": "a==2\n"})
        n, env = self.pips(), self.env(B)
        ps = [subprocess.Popen([sys.executable, str(self.root / "server/update.py")], env=env, stdout=subprocess.DEVNULL) for _ in range(4)]
        self.assertEqual(sorted(p.wait(60) for p in ps), [0, 0, 0, 10])
        self.assertEqual((self.pips(), self.version()), (n + 1, B))

    def test_installer_flow(self):
        self.zip(A)
        (self.root / "miei appunti.txt").write_text("restano")
        r = self.run_update(A, "--install-zip", str(self.zips / A))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual((self.version(), self.text("miei appunti.txt")), (A, "restano"))
        self.assertEqual(self.run_update(A, "--mark").returncode, 0)
        self.assertEqual(self.run_update(A).returncode, 0)
        self.assertEqual(self.pips(), 0)   # le librerie le ha già installate l'installer
        self.zip(B, comment=False)   # ZIP senza commit: versione sconosciuta, al primo avvio si ricontrolla
        self.assertEqual(self.run_update(B, "--install-zip", str(self.zips / B)).returncode, 0)
        self.assertEqual(self.version(), "")
        self.assertEqual(self.run_update(A, "--install-zip", str(self.tmp / "non-esiste.zip")).returncode, 1)
        self.assertTrue((self.root / "server/app.py").exists())


class CertificateTest(unittest.TestCase):
    """Certificato non riconosciuto dal sistema: un secondo tentativo con certifi, sempre con la verifica accesa."""

    def open_with(self, error):
        spec = importlib.util.spec_from_file_location("update_ssl", Path(__file__).resolve().parent.parent / "update.py")
        update = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(update)
        calls = []

        def urlopen(req, timeout=None, context=None):
            calls.append(context)
            if context is None:
                raise urllib.error.URLError(error)
            return "ok"
        with mock.patch.object(update.urllib.request, "urlopen", urlopen):
            return update.open_url("https://example.test", 1), calls

    @unittest.skipUnless(importlib.util.find_spec("certifi"), "serve certifi")
    def test_second_try_still_verifies(self):
        res, calls = self.open_with(ssl.SSLCertVerificationError("certificate has expired"))
        self.assertEqual(res, "ok")
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[1].verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(calls[1].check_hostname)

    def test_offline_is_not_retried(self):
        with self.assertRaises(urllib.error.URLError):
            self.open_with(OSError("offline"))


if __name__ == "__main__":
    unittest.main()
