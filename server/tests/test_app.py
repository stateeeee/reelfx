"""Test del server (server/app.py) avviato come processo vero, con Demucs e Whisper finti (fake_ai.py).

Esecuzione: cd server && python3 -m unittest tests.test_app -v
Il server usa solo cartelle temporanee (REELFX_WORK e HOME) e una porta libera.
"""
import atexit
import http.client
import importlib.util
import json
import os
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import uuid
from pathlib import Path
from urllib.parse import quote

TESTS = Path(__file__).resolve().parent
APP = TESTS.parent / "app.py"
WIN = sys.platform == "win32"
HAVE = bool(shutil.which("ffmpeg") and shutil.which("ffprobe") and importlib.util.find_spec("fastapi")
            and importlib.util.find_spec("uvicorn"))
sys.path.insert(0, str(TESTS))
import fake_ai  # noqa: E402


def _png_writer():
    """png_rgba di test_export; l'import di export crea le cartelle di lavoro: le si manda in una temporanea."""
    work = tempfile.mkdtemp(prefix="reelfx-test-imp-")
    atexit.register(shutil.rmtree, work, True)
    old = os.environ.get("REELFX_WORK")
    os.environ["REELFX_WORK"] = work
    try:
        from test_export import png_rgba
        return png_rgba
    finally:
        if old is None:
            del os.environ["REELFX_WORK"]
        else:
            os.environ["REELFX_WORK"] = old


png_rgba = _png_writer()


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def alive(pid: int) -> bool:
    """Processo vivo (uno zombie non conta)."""
    if WIN:   # os.kill(pid, 0) qui manderebbe Ctrl+C
        return str(pid) in subprocess.run(["tasklist", "/NH", "/FI", f"PID eq {pid}"], capture_output=True, text=True).stdout
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    try:
        return Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[0] != "Z"
    except OSError:
        return not Path("/proc").exists()


def wait_for(cond, timeout: float, what: str):
    end = time.monotonic() + timeout
    while True:
        v = cond()
        if v:
            return v
        if time.monotonic() > end:
            raise AssertionError(f"attesa scaduta ({timeout} s): {what}")
        time.sleep(0.05)


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-y", "-v", "error", *map(str, args)], check=True, stdin=subprocess.DEVNULL)


def make_video(path: Path, rate="30000/1001", seconds=2.0, size="64x48"):
    ffmpeg("-f", "lavfi", "-i", f"color=c=gray:s={size}:r={rate}:d={seconds}",
           "-f", "lavfi", "-i", f"sine=frequency=440:duration={seconds}",
           "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path)


def make_wav(path: Path, seconds: float):
    ffmpeg("-f", "lavfi", "-i", f"sine=frequency=300:duration={seconds}", "-c:a", "pcm_s16le", path)


class Server:
    """Un server ReelFX in un processo a parte, con tutte le cartelle dentro `base`."""

    def __init__(self, base: Path):
        self.base = base
        self.work, self.home = base / "work", base / "home"
        self.slow = base / "slow"
        self.home.mkdir(parents=True, exist_ok=True)
        self.port = free_port()
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("REELFX_", "HF_", "XDG_"))}
        self.env.update(REELFX_WORK=str(self.work), REELFX_PORT=str(self.port), HOME=str(self.home), USERPROFILE=str(self.home),
                        REELFX_PY=fake_ai.launcher(base / "stub"), FAKE_AI_SLOW=str(self.slow))
        self.out = base / "server.out"
        self.proc = None

    def popen(self, out: Path):
        with open(out, "ab") as f:
            return subprocess.Popen([sys.executable, str(APP)], env=self.env, stdout=f, stderr=f,
                                    stdin=subprocess.DEVNULL)

    def start(self):
        self.proc = self.popen(self.out)
        self.wait_ready()

    def wait_ready(self):
        def ready():
            if self.proc is not None and self.proc.poll() is not None:
                raise AssertionError("il server è uscito:\n" + self.out.read_text(errors="replace")[-3000:])
            try:
                return self.request("GET", "/api/health")[0] == 200
            except OSError:
                return False
        wait_for(ready, 15, "avvio del server")

    def stop(self):
        if self.proc is None:
            return
        self.proc.terminate()
        try:
            self.proc.wait(10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()

    def request(self, method, path, body=None, headers=None, host=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        try:
            c.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
            c.putheader("Host", host or f"127.0.0.1:{self.port}")
            h = dict(headers or {})
            if body is not None or method in ("POST", "PUT"):
                h.setdefault("Content-Length", str(len(body or b"")))
            for k, v in h.items():
                c.putheader(k, v)
            c.endheaders(body)
            r = c.getresponse()
            return r.status, {k.lower(): v for k, v in r.getheaders()}, r.read()
        finally:
            c.close()

    def json(self, method, path, data=None, body=None, headers=None):
        h = dict(headers or {})
        if data is not None:
            body = json.dumps(data).encode()
            h["Content-Type"] = "application/json"
        status, _, raw = self.request(method, path, body, h)
        try:
            return status, json.loads(raw)
        except ValueError:
            return status, {"raw": raw}


@unittest.skipUnless(HAVE, "servono ffmpeg, fastapi e uvicorn")
class ServerCase(unittest.TestCase):
    """Base: un server per classe e due file di prova."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="reelfx-test-app-"))
        cls.addClassCleanup(shutil.rmtree, cls.tmp, True)
        cls.video = cls.tmp / "v.mp4"
        make_video(cls.video)
        cls.srv = Server(cls.tmp)
        cls.addClassCleanup(cls.srv.stop)
        cls.srv.start()

    def upload(self, data=None, name="v.mp4"):
        return self.srv.json("POST", "/api/upload?name=" + quote(name), body=self.video.read_bytes() if data is None else data)

    def uploaded(self) -> str:
        status, r = self.upload()
        self.assertEqual(status, 200, r)
        return r["id"]

    def uploads(self) -> list:
        return sorted(p.name for p in (self.srv.work / "uploads").iterdir())

    def job(self, jid):
        status, r = self.srv.json("GET", f"/api/jobs/{jid}")
        self.assertEqual(status, 200, r)
        return r

    def wait_job(self, jid, states=("done", "error", "cancelled"), timeout=20):
        def ended():
            r = self.job(jid)
            return r if r["status"] in states else None
        return wait_for(ended, timeout, f"job {jid} in {states}")


class SecurityTest(ServerCase):
    def check_headers(self, headers):
        self.assertIn("default-src 'self'", headers.get("content-security-policy", ""))
        self.assertEqual(headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(headers.get("cross-origin-resource-policy"), "same-origin")

    def test_wrong_host(self):
        for path in ("/", "/api/health"):
            for host in ("evil.example", f"evil.example:{self.srv.port}", "127.0.0.1:1"):
                status, headers, _ = self.srv.request("GET", path, host=host)
                self.assertEqual(status, 403, (path, host))
                self.check_headers(headers)

    def test_foreign_origin_and_site(self):
        for headers in ({"Origin": "https://evil.example"}, {"Origin": "null"}, {"Sec-Fetch-Site": "cross-site"}):
            status, h, _ = self.srv.request("POST", "/api/upload?name=a.mp4", b"x", headers)
            self.assertEqual(status, 403, headers)
            self.check_headers(h)
        status, _, _ = self.srv.request("GET", "/api/health", headers={"Sec-Fetch-Site": "cross-site"})
        self.assertEqual(status, 403)
        self.assertEqual(self.uploads(), [])

    def test_own_origin_and_host_ok(self):
        for host in (f"127.0.0.1:{self.srv.port}", f"localhost:{self.srv.port}"):
            status, headers, _ = self.srv.request("GET", "/api/health", host=host,
                                                  headers={"Origin": f"http://{host}", "Sec-Fetch-Site": "same-origin"})
            self.assertEqual(status, 200)
            self.check_headers(headers)
        status, _, _ = self.srv.request("POST", "/api/jobs/nessuno/cancel",
                                        headers={"Origin": f"http://127.0.0.1:{self.srv.port}"})
        self.assertEqual(status, 404)   # passa il filtro, il job non esiste

    def test_static_headers_and_types(self):
        status, headers, _ = self.srv.request("GET", "/")
        self.assertEqual(status, 200)
        self.check_headers(headers)
        status, headers, _ = self.srv.request("GET", "/js/main.js")
        self.assertEqual(status, 200)
        self.assertTrue(headers["content-type"].startswith("text/javascript"), headers["content-type"])

    def test_no_docs(self):
        for path in ("/docs", "/redoc", "/openapi.json"):
            self.assertEqual(self.srv.request("GET", path)[0], 404, path)

    def test_path_traversal(self):
        for path in ("/..%2f..%2fserver/app.py", "/%2e%2e/server/app.py", "/../server/app.py",
                     "/js/%2e%2e/%2e%2e/server/app.py", "/..%5c..%5cserver%5capp.py"):
            status, _, body = self.srv.request("GET", path)
            self.assertFalse(status == 200 and b"Server locale ReelFX" in body, path)
            self.assertNotEqual(status, 200, path)


class UploadTest(ServerCase):
    def assert_clean_error(self, status, r, code=400):
        self.assertEqual(status, code, r)
        msg = r["detail"]
        for bad in (str(self.tmp), "/tmp", "ffprobe", "-protocol", "Traceback"):
            self.assertNotIn(bad, msg)
        return msg

    def test_valid_video_replaces_previous(self):
        status, r = self.upload()
        self.assertEqual(status, 200, r)
        self.assertRegex(r["id"], r"^[0-9a-f]{12}$")
        self.assertAlmostEqual(r["fps"], 29.97003, places=5)
        self.assertAlmostEqual(r["duration"], 2.0, delta=0.15)
        self.assertEqual((r["width"], r["height"], r["hasAudio"]), (64, 48, True))
        second = self.uploaded()
        self.assertEqual(self.uploads(), [second])

    def test_not_a_video(self):
        wav = self.tmp / "solo.wav"
        make_wav(wav, 0.2)
        for data in (b"questo non e' un video\n" * 50, wav.read_bytes()):
            msg = self.assert_clean_error(*self.upload(data))
            self.assertIn("File video non valido", msg)
            self.assertEqual(self.uploads(), [])

    def test_empty_body(self):
        self.assert_clean_error(*self.upload(b""))
        self.assertEqual(self.uploads(), [])

    def partial(self, length: int):
        """Dichiara `length` byte, ne manda pochi e chiude la connessione."""
        s = socket.create_connection(("127.0.0.1", self.srv.port), timeout=5)
        s.sendall((f"POST /api/upload?name=a.mp4 HTTP/1.1\r\nHost: 127.0.0.1:{self.srv.port}\r\n"
                   f"Content-Length: {length}\r\n\r\n").encode() + b"x" * 1000)
        try:
            wait_for(lambda: self.uploads(), 3, "cartella del caricamento creata")
        finally:
            s.close()
        wait_for(lambda: not self.uploads(), 3, "residui in uploads dopo la chiusura")

    def test_interrupted_upload(self):
        self.partial(10_000_000)

    def test_over_4gb_interrupted(self):
        self.partial(5 * 1024 ** 3)

    def test_hostile_names(self):
        for name in ("../../x.mp4", "perché 🔥 .MP4", "..\\..\\y.mp4", "/etc/passwd", "senza"):
            status, r = self.upload(name=name)
            self.assertEqual(status, 200, (name, r))
            d = self.srv.work / "uploads" / r["id"]
            self.assertEqual(self.uploads(), [r["id"]])
            self.assertEqual(sorted(p.stem for p in d.iterdir()), ["name", "source"], name)
            self.assertEqual((d / "name.txt").read_text(encoding="utf-8"), name)
        self.assertFalse((self.srv.work / "x.mp4").exists() or (self.tmp / "x.mp4").exists())


class ExternalAudioTest(ServerCase):
    def post_audio(self, uid, data, name):
        return self.srv.json("POST", f"/api/upload/{uid}/audio?name={name}", body=data)

    def test_audio_lifecycle(self):
        uid = self.uploaded()
        d = self.srv.work / "uploads" / uid
        wav = self.tmp / "canzone.wav"
        ffmpeg("-f", "lavfi", "-i", "anoisesrc=d=1.5:seed=3", "-c:a", "pcm_s16le", wav)
        status, r = self.post_audio(uid, wav.read_bytes(), "canzone.wav")
        self.assertEqual(status, 200, r)
        self.assertTrue(r["ok"])
        self.assertAlmostEqual(r["duration"], 1.5, delta=0.05)
        self.assertEqual((r["offset"], r["found"]), (0.0, False))   # non è l'audio di questo video: parte insieme

        fake = b"#EXTM3U\n#EXTINF:1,\nfile:///etc/hosts\n"
        status, r = self.post_audio(uid, fake, "lista.mp3")
        self.assertEqual(status, 400, r)
        self.assertNotIn(str(self.tmp), r["detail"])
        self.assertEqual(sorted(p.name for p in d.glob("*") if p.name.startswith(("extaudio", "new_"))),
                         ["extaudio.wav"])
        self.assertEqual((d / "extaudio.wav").read_bytes(), wav.read_bytes())

        status, r = self.srv.json("DELETE", f"/api/upload/{uid}/audio")
        self.assertEqual((status, r), (200, {"ok": True}))
        self.assertEqual(list(d.glob("extaudio.*")), [])

    def test_unknown_id(self):
        for uid in ("0" * 12, "zzz"):
            self.assertEqual(self.post_audio(uid, b"x", "a.wav")[0], 404)
            self.assertEqual(self.srv.json("DELETE", f"/api/upload/{uid}/audio")[0], 404)
            self.assertEqual(self.srv.json("POST", "/api/transcribe", {"id": uid})[0], 404)


class TranscribeTest(ServerCase):
    def start(self, uid, **kw) -> str:
        status, r = self.srv.json("POST", "/api/transcribe", {"id": uid, **kw})
        self.assertEqual(status, 200, r)
        return r["job"]

    def transcribe(self, uid) -> dict:
        r = self.wait_job(self.start(uid))
        self.assertEqual(r["status"], "done", r)
        self.assertTrue(r["result"]["words"])
        self.assertNotIn("warning", r["result"])
        return r["result"]

    def seconds(self, result) -> float:
        """Durata analizzata: il finto Whisper la divide in parti uguali tra le parole della frase più "durataNN"
        (che può cadere dopo la fine del video, dove le parole non arrivano)."""
        a, b = (w["start"] for w in result["words"][:2])
        return (b - a) * (len(fake_ai.FRASE.split()) + 1)

    def set_audio(self, uid, seconds):
        wav = self.tmp / f"a{seconds}.wav"
        make_wav(wav, seconds)
        status, r = self.srv.json("POST", f"/api/upload/{uid}/audio?name=a.wav", body=wav.read_bytes())
        self.assertEqual(status, 200, r)

    def test_transcribe_cache_and_audio_changes(self):
        uid = self.uploaded()
        first = self.transcribe(uid)
        self.assertAlmostEqual(self.seconds(first), 2.0, delta=0.1)
        cached = sorted((self.srv.work / "cache").glob(f"{uid}_*.json"))
        self.assertEqual(len(cached), 1)
        t0 = time.monotonic()
        self.assertEqual(self.transcribe(uid), first)   # identico anche nei tempi: viene dalla cache
        self.assertLess(time.monotonic() - t0, 1.0)

        self.set_audio(uid, 1.5)
        self.assertAlmostEqual(self.seconds(self.transcribe(uid)), 1.5, delta=0.05)
        self.set_audio(uid, 1.2)
        self.assertAlmostEqual(self.seconds(self.transcribe(uid)), 1.2, delta=0.05)
        self.assertEqual(self.srv.json("DELETE", f"/api/upload/{uid}/audio")[0], 200)
        self.assertEqual(self.transcribe(uid)["text"], first["text"])

        self.set_audio(uid, 10)
        self.assertTrue(2.0 <= self.seconds(self.transcribe(uid)) <= 3.1)

    def slow_pid(self) -> int:
        f = Path(str(self.srv.slow) + ".pid")
        wait_for(f.exists, 10, "PID del programma lento")
        return int(f.read_text())

    def cancel(self, jid):
        self.assertEqual(self.srv.json("POST", f"/api/jobs/{jid}/cancel")[0], 200)

    def test_cancel(self):
        uid = self.uploaded()
        pidfile = Path(str(self.srv.slow) + ".pid")
        pidfile.unlink(missing_ok=True)
        self.srv.slow.touch()
        self.addCleanup(self.srv.slow.unlink, missing_ok=True)
        running = self.start(uid)
        queued = self.start(uid)
        self.addCleanup(self.cancel, running)
        pid = self.slow_pid()
        self.assertEqual(self.job(running)["status"], "running")
        self.assertEqual(self.job(queued)["status"], "queued")
        self.cancel(queued)
        self.assertEqual(self.job(queued)["status"], "cancelled")
        self.cancel(running)
        self.assertEqual(self.wait_job(running, timeout=3)["status"], "cancelled")
        wait_for(lambda: not alive(pid), 3, "programma ancora vivo dopo Annulla")
        time.sleep(0.4)   # se il job in coda partisse scriverebbe un nuovo PID
        self.assertEqual(int(pidfile.read_text()), pid)
        self.assertEqual(self.job(queued)["status"], "cancelled")

        self.srv.slow.unlink()
        self.transcribe(uid)   # il worker è ancora vivo

    def test_song_offset(self):
        """La canzone separata parte a offset secondi del video: le parole escono nel tempo del video."""
        uid = self.uploaded()
        wav = self.tmp / "brano.wav"
        make_wav(wav, 5)
        self.assertEqual(self.srv.json("POST", f"/api/upload/{uid}/audio?name=a.wav", body=wav.read_bytes())[0], 200)
        first = {}
        for offset in (0, 0.5):
            status, r = self.srv.json("POST", "/api/transcribe", {"id": uid, "offset": offset})
            self.assertEqual(status, 200, r)
            r = self.wait_job(r["job"])
            self.assertEqual(r["status"], "done", r)
            first[offset] = r["result"]["words"][0]["start"]
        self.assertAlmostEqual(first[0.5] - first[0], 0.5, delta=0.002)
        for path, data in (("/api/transcribe", {"id": uid, "offset": float("nan")}),
                           ("/api/export/start", {"id": uid, "width": 64, "height": 48, "fps": 10, "duration": 1,
                                                  "audioOffset": float("inf")})):
            status, r = self.srv.json("POST", path, data)
            self.assertTrue(400 <= status < 500, (path, status, r))

    def test_unknown_job(self):
        self.assertEqual(self.srv.json("GET", "/api/jobs/nessuno")[0], 404)
        self.assertEqual(self.srv.json("POST", "/api/jobs/nessuno/cancel")[0], 404)
        self.assertEqual(self.srv.json("GET", "/api/export/nessuno/file")[0], 404)


class ExportFlowTest(ServerCase):
    W, H, FPS, DUR, N = 64, 48, 10, 1.0, 10

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        png = cls.tmp / "f.png"
        png_rgba(png, cls.W, cls.H, lambda x: (255, 255, 255, 255) if x < 20 else (0, 0, 0, 0))
        cls.png = png.read_bytes()

    def params(self, uid, **kw):
        return {"id": uid, "width": self.W, "height": self.H, "fps": self.FPS, "duration": self.DUR, **kw}

    def start(self, uid, **kw) -> str:
        status, r = self.srv.json("POST", "/api/export/start", self.params(uid, **kw))
        self.assertEqual(status, 200, r)
        return r["job"]

    def send(self, jid, names):
        b = uuid.uuid4().hex
        body = b"".join(f'--{b}\r\nContent-Disposition: form-data; name="files"; filename="{n}"\r\n'
                        f"Content-Type: image/png\r\n\r\n".encode() + self.png + b"\r\n" for n in names)
        return self.srv.json("POST", f"/api/export/{jid}/frames", body=body + f"--{b}--\r\n".encode(),
                             headers={"Content-Type": f"multipart/form-data; boundary={b}"})

    def export(self, uid, indexes=None, **kw) -> tuple:
        jid = self.start(uid, **kw)
        idx = list(range(self.N)) if indexes is None else indexes
        total = 0
        for i in range(0, len(idx), 4):   # a lotti
            batch = [f"f_{k}.png" for k in idx[i:i + 4]]
            status, r = self.send(jid, batch)
            total += len(batch)
            self.assertEqual((status, r), (200, {"received": len(batch), "total": total}))
        status, r = self.srv.json("POST", f"/api/export/{jid}/finish?frames={self.N}")
        self.assertEqual(status, 200, r)
        return jid, self.wait_job(jid)

    def test_full_export_twice(self):
        status, r = self.upload(name="Il mio video.mp4")
        self.assertEqual(status, 200, r)
        uid = r["id"]
        out = self.srv.home / ("Videos" if WIN else "Movies") / "ReelFX"
        jid, r = self.export(uid)
        self.assertEqual(r["status"], "done", r)
        res = r["result"]
        self.assertEqual(res["path"], f"Il mio video_reel_{self.W}x{self.H}.mp4")
        self.assertEqual(res["folder"], "Video\\ReelFX" if WIN else "~/Movies/ReelFX")
        self.assertIsNone(res["warning"])
        first = out / res["path"]
        self.assertTrue(first.is_file())
        status, headers, body = self.srv.request("GET", res["file"])
        self.assertEqual(status, 200)
        self.assertEqual(headers["content-type"], "video/mp4")
        self.assertEqual(headers.get("accept-ranges"), "bytes")
        self.assertEqual(body, first.read_bytes())
        self.assertFalse((self.srv.work / "export" / jid).exists())

        data = first.read_bytes()
        _, r = self.export(uid)
        self.assertEqual(r["status"], "done", r)
        self.assertEqual(r["result"]["path"], f"Il mio video_reel_{self.W}x{self.H}_2.mp4")
        self.assertEqual(first.read_bytes(), data)
        self.assertTrue((out / r["result"]["path"]).is_file())

    def test_save_as_keeps_only_a_temporary_copy(self):
        """Destinazione scelta dall'utente: niente in Movies/ReelFX, la copia si scarica e poi si elimina."""
        out = self.srv.home / ("Videos" if WIN else "Movies") / "ReelFX"
        before = sorted(out.glob("*")) if out.exists() else []
        jid, r = self.export(self.uploaded(), saveAs=True)
        self.assertEqual(r["status"], "done", r)
        self.assertIsNone(r["result"]["warning"])
        copy = self.srv.work / "export" / r["result"]["path"]
        self.assertTrue(copy.is_file())
        self.assertEqual(sorted(out.glob("*")) if out.exists() else [], before)
        status, _, body = self.srv.request("GET", r["result"]["file"])
        self.assertEqual((status, body), (200, copy.read_bytes()))
        self.assertEqual(self.srv.json("DELETE", r["result"]["file"])[0], 200)
        self.assertFalse(copy.exists())
        self.assertEqual(self.srv.json("GET", r["result"]["file"])[0], 404)

    def test_user_video_is_never_deleted(self):
        _, r = self.export(self.uploaded())
        self.assertEqual(self.srv.json("DELETE", r["result"]["file"])[0], 400)
        out = self.srv.home / ("Videos" if WIN else "Movies") / "ReelFX"
        self.assertTrue((out / r["result"]["path"]).is_file())

    def test_missing_frame(self):
        jid, r = self.export(self.uploaded(), [0, 1, 2, 3, 5, 6, 7, 8, 9])
        self.assertEqual(r["status"], "error", r)
        self.assertIn("frame", r["error"])
        self.assertFalse((self.srv.work / "export" / jid).exists())

    def test_bad_parameters(self):
        uid = self.uploaded()
        for kw in ({"width": 63}, {"height": 47}, {"fps": 0}, {"duration": 0}, {"width": 8192},
                   {"videoOpacity": 101}, {"start": -1}):
            status, r = self.srv.json("POST", "/api/export/start", self.params(uid, **kw))
            self.assertEqual(status, 400, (kw, r))
        for key in ("duration", "fps"):
            for bad in (float("nan"), float("inf")):   # json.dumps scrive NaN / Infinity
                status, r = self.srv.json("POST", "/api/export/start", self.params(uid, **{key: bad}))
                self.assertTrue(400 <= status < 500, (key, bad, status, r))

    def test_nan_in_invalid_request(self):
        """Anche una richiesta incompleta con NaN è un errore del chiamante (4xx), non del server."""
        status, _ = self.srv.json("POST", "/api/export/start", {"duration": float("nan")})
        self.assertTrue(400 <= status < 500, status)

    def test_bad_frame_name(self):
        jid = self.start(self.uploaded())
        for name in ("x.png", "f_1.jpg", "f_.png", "../../f_1.png.sh"):
            self.assertEqual(self.send(jid, [name])[0], 400, name)
        self.srv.json("POST", f"/api/jobs/{jid}/cancel")

    def test_cancel_while_receiving(self):
        jid = self.start(self.uploaded())
        self.assertEqual(self.send(jid, ["f_0.png"])[0], 200)
        folder = self.srv.work / "export" / jid
        self.assertTrue(folder.exists())
        self.assertEqual(self.srv.json("POST", f"/api/jobs/{jid}/cancel")[0], 200)
        self.assertEqual(self.job(jid)["status"], "cancelled")
        self.assertFalse(folder.exists())
        self.assertEqual(self.send(jid, ["f_1.png"])[0], 404)
        self.assertEqual(self.srv.json("POST", f"/api/export/{jid}/finish?frames=1")[0], 404)


@unittest.skipUnless(HAVE, "servono ffmpeg, fastapi e uvicorn")
class ProcessTest(unittest.TestCase):
    """Avvio e chiusura: ogni prova ha il proprio server."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="reelfx-test-proc-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.srv = Server(self.tmp)
        self.addCleanup(self.srv.stop)

    def upload(self) -> str:
        video = self.tmp / "v.mp4"
        make_video(video, seconds=1)
        status, r = self.srv.json("POST", "/api/upload?name=v.mp4", body=video.read_bytes())
        self.assertEqual(status, 200, r)
        return r["id"]

    def test_clean_start_and_second_instance(self):
        stale = [self.srv.work / "uploads/abc/source.mp4", self.srv.work / "export/job/frames/f_0.png",
                 self.srv.work / "cache/abc_it.json", self.srv.work / "export/vecchio.mp4"]
        for p in stale:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(b"x")
        self.srv.start()
        for d in ("uploads", "export", "cache"):
            self.assertEqual(list((self.srv.work / d).iterdir()), [], d)
        uid = self.upload()
        second = self.srv.popen(self.tmp / "second.out")
        try:
            self.assertEqual(second.wait(10), 1)
        finally:
            if second.poll() is None:
                second.kill()
                second.wait()
        self.assertTrue((self.srv.work / "uploads" / uid / "source.mp4").exists())
        self.assertIn("occupata", (self.tmp / "second.out").read_text(errors="replace"))

    @unittest.skipIf(WIN, "su Windows la chiusura passa dal launcher: ReelFX.ps1")
    def test_terminate_kills_running_tool(self):
        self.srv.start()
        uid = self.upload()
        self.srv.slow.touch()
        self.assertEqual(self.srv.json("POST", "/api/transcribe", {"id": uid})[0], 200)
        pidfile = Path(str(self.srv.slow) + ".pid")
        wait_for(pidfile.exists, 10, "PID del programma lento")
        pid = int(pidfile.read_text())
        self.addCleanup(lambda: alive(pid) and os.kill(pid, signal.SIGKILL))
        self.srv.proc.terminate()
        self.srv.proc.wait(8)
        wait_for(lambda: not alive(pid), 3, "programma orfano dopo la chiusura del server")

    @unittest.skipUnless(WIN, "su Windows il launcher si indica con il suo PID")
    def test_watch_parent_windows(self):
        parent = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"], stdin=subprocess.DEVNULL)
        self.addCleanup(lambda: (parent.kill(), parent.wait()))
        self.srv.env["REELFX_WATCH_PARENT"] = str(parent.pid)
        self.srv.start()
        time.sleep(1)
        self.assertIsNone(self.srv.proc.poll(), "si è spento con il launcher ancora aperto")
        parent.kill()
        self.srv.proc.wait(10)

    @unittest.skipIf(WIN, "vedi test_watch_parent_windows")
    def test_watch_parent(self):
        pidfile = self.tmp / "server.pid"
        self.srv.env["REELFX_WATCH_PARENT"] = "1"
        script = (f"{shlex.quote(sys.executable)} {shlex.quote(str(APP))} >{shlex.quote(str(self.srv.out))} 2>&1 & "
                  f"echo $! > {shlex.quote(str(pidfile))}; sleep 60")
        parent = subprocess.Popen(["sh", "-c", script], env=self.srv.env, start_new_session=True,
                                  stdin=subprocess.DEVNULL)

        def cleanup():
            try:
                os.killpg(parent.pid, signal.SIGKILL)   # solo il gruppo avviato qui
            except ProcessLookupError:
                pass
            parent.wait()
        self.addCleanup(cleanup)
        self.srv.wait_ready()
        pid = int(pidfile.read_text())
        parent.kill()
        parent.wait()
        wait_for(lambda: not alive(pid), 7, "server ancora acceso senza il processo padre")


if __name__ == "__main__":
    unittest.main()
