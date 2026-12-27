"""Aggiornamento automatico di Reel Syntech (solo libreria standard, Mac e Windows).

Uso:  python update.py                      controlla GitHub e, se c'è una versione nuova, la installa
      python update.py --install-zip FILE   copia i file dell'app da uno ZIP già scaricato (lo fanno gli installer)
      python update.py --mark               segna come installate le librerie di requirements (installer, dopo pip)
Codici d'uscita: 0 = niente da fare o offline (mai bloccante), 10 = aggiornato, 1 = --install-zip non riuscito.

Viene lanciato dall'app a ogni avvio, quindi un errore qui può rendere l'app inutilizzabile. Regole:
- la versione nuova si prepara per intero in .work/update/stage e si controlla (sintassi Python, librerie, avvio del
  server) PRIMA di toccare i file in uso: se qualcosa non va resta quella installata;
- la sostituzione è ripetibile: se si interrompe (corrente, chiusura) il prossimo avvio la completa, anche offline;
  se fallisce si torna ai file di prima;
- si cancellano solo file installati da qui (elenco in .work/files.json) e non modificati: mai quelli dell'utente;
- .venv e .work (modelli, progetti, log) non si toccano; una copia di sviluppo (git) non viene mai aggiornata."""
import ast
import errno
import hashlib
import json
import os
import shutil
import socket
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

REPO = os.environ.get("REELFX_REPO", "stateeeee/reelfx")
BRANCH = os.environ.get("REELFX_BRANCH", "main")
ROOT = Path(os.environ.get("REELFX_DIR") or Path(__file__).resolve().parent.parent)
WORK = ROOT / ".work"
KEEP = {".venv", ".work", ".git"}
IS_WIN = sys.platform == "win32"
REQ = "requirements-win.txt" if IS_WIN else "requirements-lock.txt"
VERSION_FILE = WORK / "version.txt"     # commit installato
MANIFEST = WORK / "files.json"          # {"files": {percorso: sha256}} = file messi da noi
REQ_FILE = WORK / "req.sha"             # sha256 di requirements installato con successo da pip
UPDATE = WORK / "update"                # area di lavoro (stesso disco: le sostituzioni sono rinomine atomiche)
STAGE, BACKUP, READY = UPDATE / "stage", UPDATE / "backup", UPDATE / "ready.json"
UA = {"User-Agent": "reelfx-updater"}
PORT = int(os.environ.get("REELFX_PORT", "8765"))
MAX_ZIP = 300 * 1024 ** 2
PIP_TIMEOUT = 30 * 60


def say(msg: str) -> None:
    print(time.strftime("%Y-%m-%d %H:%M:%S ") + msg, flush=True)


# ---------------------------------------------------------------- piccoli attrezzi
def venv_python() -> Path:
    return ROOT / ".venv" / ("Scripts/python.exe" if IS_WIN else "bin/python")


def digest(p: Path) -> str:
    try:
        return hashlib.sha256(p.read_bytes()).hexdigest()
    except OSError:
        return ""


def read_text(p: Path) -> str:
    try:
        return p.read_text(encoding="utf-8").strip()
    except (OSError, ValueError):
        return ""


def write_synced(p: Path, data: bytes) -> None:
    with open(p, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def write_atomic(p: Path, text: str) -> None:
    tmp = p.with_name(p.name + ".tmp")
    write_synced(tmp, text.encode("utf-8"))
    os.replace(tmp, p)


def replace(src: Path, dst: Path) -> None:
    """os.replace che insiste qualche secondo (Windows: file aperto da un altro programma) e funziona anche tra dischi."""
    for i in range(12):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if not IS_WIN or i == 11:
                raise
            time.sleep(0.3)
        except OSError as e:
            if e.errno != errno.EXDEV:
                raise
            part = dst.with_name(dst.name + ".upd")
            shutil.copy2(src, part)
            os.replace(part, dst)
            src.unlink()
            return


def is_git_checkout() -> bool:
    # una .git senza HEAD è un resto lasciato dal vecchio aggiornamento, non una copia di sviluppo
    return (ROOT / ".git").is_file() or (ROOT / ".git" / "HEAD").is_file()


def app_open() -> bool:
    try:
        with socket.create_connection(("127.0.0.1", PORT), timeout=0.5):
            return True
    except OSError:
        return False


def notice(text: str) -> None:
    """Avviso di macOS: mentre si aggiorna l'app non ha ancora una finestra."""
    if sys.platform == "darwin":
        try:
            subprocess.run(["osascript", "-e", f'display notification "{text}" with title "Reel Syntech"'],
                           timeout=5, capture_output=True)
        except (OSError, subprocess.SubprocessError):
            pass


class Lock:
    """Un solo aggiornamento alla volta (doppio clic sull'icona). Il blocco cade da solo se il processo muore."""

    def __init__(self, wait: float):
        self.wait, self.f = wait, None

    def _try(self) -> bool:
        try:
            if IS_WIN:
                import msvcrt
                self.f.seek(0)
                msvcrt.locking(self.f.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except OSError:
            return False

    def __enter__(self) -> bool:
        self.f = open(WORK / "update.lock", "a+b")
        end = time.monotonic() + self.wait
        while not self._try():
            if time.monotonic() > end:
                return False
            time.sleep(0.3)
        return True

    def __exit__(self, *_):
        self.f.close()


# ---------------------------------------------------------------- rete
def open_url(req, timeout: float):
    """urlopen; se il certificato del sito non torna riprova con l'elenco di certifi (già tra le librerie dell'app):
    nel magazzino di Windows può esserci un certificato intermedio scaduto, che Python preferisce a quello buono."""
    try:
        return urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.URLError as e:
        if not isinstance(e.reason, ssl.SSLCertVerificationError):
            raise
        try:
            import certifi
        except ImportError:
            raise e
        return urllib.request.urlopen(req, timeout=timeout, context=ssl.create_default_context(cafile=certifi.where()))


def fetch(url: str, total: float, limit: int, headers: dict | None = None) -> bytes:
    """Scarica con un tempo massimo COMPLESSIVO (il timeout di urllib vale per ogni singola lettura)."""
    end = time.monotonic() + total
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    out = bytearray()
    with open_url(req, min(15, total)) as r:
        read = getattr(r, "read1", r.read)
        while chunk := read(256 * 1024):
            out += chunk
            if len(out) > limit:
                raise ValueError("risposta troppo grande")
            if time.monotonic() > end:
                raise TimeoutError(f"rete troppo lenta (oltre {int(total)} s)")
    return bytes(out)


def is_sha(s: str) -> bool:
    return len(s) == 40 and all(c in "0123456789abcdef" for c in s)


def latest_sha() -> str:
    url = os.environ.get("REELFX_SHA_URL") or f"https://api.github.com/repos/{REPO}/commits/{BRANCH}"
    sha = fetch(url, 6, 4096, {"Accept": "application/vnd.github.sha"}).decode("utf-8", "replace").strip()
    if not is_sha(sha):
        raise ValueError(f"risposta inattesa: {sha[:60]!r}")
    return sha


# ---------------------------------------------------------------- preparazione e controlli
def safe_rel(name: str) -> str | None:
    """Percorso relativo dentro l'app, o None se va ignorato. Errore se tenta di uscire dalla cartella."""
    if not name or name.endswith("/"):
        return None
    parts = PurePosixPath(name).parts
    if name.startswith("/") or "\\" in name or ":" in name or ".." in parts:
        raise ValueError(f"percorso non valido nello ZIP: {name[:80]!r}")
    return None if parts[0] in KEEP else "/".join(parts)


def stage_zip(zip_path: Path, sha: str = "") -> tuple[str, dict]:
    """Estrae e controlla lo ZIP in STAGE. Ritorna (commit, {percorso: sha256})."""
    shutil.rmtree(STAGE, ignore_errors=True)
    files = {}
    with zipfile.ZipFile(zip_path) as z:
        note = z.comment.decode("ascii", "replace").strip()   # GitHub ci scrive il commit
        if sha and is_sha(note) and note != sha:
            raise ValueError("lo ZIP scaricato è di un'altra versione")
        infos = z.infolist()
        need = 3 * sum(i.file_size for i in infos) + 30 * 1024 ** 2
        if shutil.disk_usage(WORK).free < need:
            raise OSError(errno.ENOSPC, f"spazio su disco insufficiente (servono {need // 1024 ** 2} MB)")
        top = infos[0].filename.split("/")[0] + "/" if infos else ""
        for info in infos:
            if not info.filename.startswith(top):
                raise ValueError("struttura dello ZIP inattesa")
            rel = safe_rel(info.filename[len(top):])
            if rel is None:
                continue
            data = z.read(info)   # verifica anche il CRC
            if rel.endswith(".py"):
                ast.parse(data, rel)
            elif rel.endswith(".json"):
                json.loads(data)
            dst = STAGE / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            write_synced(dst, data)
            dst.chmod(((info.external_attr >> 16) & 0o777) or 0o644)
            files[rel] = hashlib.sha256(data).hexdigest()
    for must in ("server/app.py", "server/update.py", "web/index.html", REQ):
        if must not in files:
            raise ValueError(f"lo ZIP scaricato non contiene l'app (manca {must})")
    return sha or (note if is_sha(note) else ""), files


def pip_install(req: Path) -> bool:
    REQ_FILE.unlink(missing_ok=True)   # da qui le librerie sono "sconosciute" finché pip non finisce bene
    try:
        rc = subprocess.run([str(venv_python()), "-m", "pip", "install", "--no-cache-dir", "--disable-pip-version-check",
                             "--no-input", "--retries", "2", "-q", "-r", str(req)],
                            stdin=subprocess.DEVNULL, timeout=PIP_TIMEOUT).returncode
    except (OSError, subprocess.SubprocessError) as e:
        say(f"pip: {e}")
        rc = 1
    if rc == 0:
        write_atomic(REQ_FILE, digest(req))
    return rc == 0


def ensure_libs(req: Path) -> bool:
    """Librerie allineate a requirements? L'impronta si scrive solo dopo un pip riuscito: se si interrompe, si riprova."""
    if digest(req) == read_text(REQ_FILE):
        return True
    say("Controllo le librerie Python (la prima volta può richiedere qualche minuto)…")
    return pip_install(req)


def smoke_test() -> str:
    """Prova la versione preparata con il Python dell'app: aggiornatore e server devono caricarsi. '' = tutto bene."""
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", PYTHONUTF8="1")
    env.pop("REELFX_DIR", None)
    for args in (["update.py", "--selftest"], ["-c", "import app"]):
        try:
            r = subprocess.run([str(venv_python()), *args], cwd=STAGE / "server", env=env, timeout=120,
                               stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8", errors="replace")
        except (OSError, subprocess.SubprocessError) as e:
            return str(e)
        if r.returncode != 0:
            return (r.stderr or r.stdout).strip()[-400:] or f"codice {r.returncode}"
    return ""


# ---------------------------------------------------------------- sostituzione dei file
def installed_files() -> dict:
    try:
        d = json.loads(MANIFEST.read_text(encoding="utf-8"))["files"]
        return {k: v for k, v in d.items() if safe_rel(k) == k}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return {}


def prune_dirs(p: Path) -> None:
    while p != ROOT and ROOT in p.parents:
        try:
            p.rmdir()   # riesce solo se è vuota
        except OSError:
            return
        p = p.parent


def commit(sha: str, files: dict, rollback: bool = True) -> None:
    """Mette in uso i file di STAGE. Ripetibile dopo un'interruzione; se fallisce ripristina i file di prima."""
    undo = []   # (file, copia di prima | None)

    def save(dst: Path, rel: str) -> None:
        bak = None
        if dst.is_file():
            bak = BACKUP / rel
            bak.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(dst, bak)
        undo.append((dst, bak))

    try:
        for rel, h in installed_files().items():   # file non più presenti nella versione nuova
            p = ROOT / rel
            if rel not in files and p.is_file() and not p.is_symlink() and digest(p) == h:
                save(p, rel)
                p.unlink()
                prune_dirs(p.parent)
        for rel, h in files.items():
            src, dst = STAGE / rel, ROOT / rel
            if not src.is_file():   # già sostituito prima di un'interruzione
                continue
            if digest(dst) != h:
                dst.parent.mkdir(parents=True, exist_ok=True)
                save(dst, rel)
            replace(src, dst)
    except OSError:
        if not rollback:   # ripresa: i file già passati alla versione nuova restano, si riprova al prossimo avvio
            raise
        for dst, bak in reversed(undo):
            try:
                if bak is None:
                    dst.unlink(missing_ok=True)
                    prune_dirs(dst.parent)
                else:
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    replace(bak, dst)
            except OSError as e:
                say(f"Ripristino di {dst.name} non riuscito: {e}")
        shutil.rmtree(UPDATE, ignore_errors=True)
        raise
    write_atomic(MANIFEST, json.dumps({"sha": sha, "files": files}, ensure_ascii=False))
    write_atomic(VERSION_FILE, sha)
    shutil.rmtree(UPDATE, ignore_errors=True)


def activate(sha: str, files: dict) -> None:
    write_atomic(READY, json.dumps({"sha": sha, "files": files}, ensure_ascii=False))   # da qui un'interruzione si completa
    commit(sha, files)


def resume() -> bool:
    """Completa una sostituzione interrotta a metà (corrente, chiusura forzata)."""
    if not READY.is_file():
        return False
    try:
        d = json.loads(READY.read_text(encoding="utf-8"))
        sha, files = str(d["sha"]), {k: v for k, v in d["files"].items() if safe_rel(k) == k}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        shutil.rmtree(UPDATE, ignore_errors=True)
        return False
    say("Completo l'aggiornamento interrotto…")
    try:
        commit(sha, files, rollback=False)
    except OSError as e:
        say(f"Non riuscito ({e}): riprovo al prossimo avvio.")
        return False
    return True


# ---------------------------------------------------------------- comandi
def download(sha: str) -> Path:
    """ZIP della versione sha (riusato se il tentativo precedente si è fermato dopo averlo scaricato)."""
    UPDATE.mkdir(parents=True, exist_ok=True)
    zip_path = UPDATE / f"{sha}.zip"
    if not zip_path.is_file():
        for old in UPDATE.glob("*.zip"):
            old.unlink(missing_ok=True)
        base = os.environ.get("REELFX_ZIP_BASE") or f"https://codeload.github.com/{REPO}/zip/"
        part = zip_path.with_suffix(".part")
        write_synced(part, fetch(base + sha, 180, MAX_ZIP))
        os.replace(part, zip_path)
    return zip_path


def install_version(sha: str) -> None:
    zip_path = download(sha)
    try:
        sha, files = stage_zip(zip_path, sha)
    except Exception:
        zip_path.unlink(missing_ok=True)   # rovinato o sbagliato: la prossima volta si riscarica
        raise
    try:
        if not ensure_libs(STAGE / REQ):
            raise RuntimeError("librerie Python non installate")
        err = smoke_test()
        if err and pip_install(STAGE / REQ):   # ambiente Python incompleto? un tentativo di riparazione
            err = smoke_test()
        if err:
            raise RuntimeError("la versione nuova non si avvia: " + err)
        if app_open():   # aperta nel frattempo da un secondo avvio
            raise RuntimeError("Reel Syntech è aperto")
    except Exception:
        ensure_libs(ROOT / REQ)   # resta la versione installata: anche le librerie tornano le sue
        raise
    activate(sha, files)


def update() -> int:
    if is_git_checkout():
        say("Copia di sviluppo (git): aggiornamento automatico disattivato.")
        return 0
    WORK.mkdir(parents=True, exist_ok=True)
    with Lock(wait=120) as mine:
        if not mine or app_open():
            say("Reel Syntech è già aperto: aggiornerò al prossimo avvio.")
            return 0
        done = 10 if resume() else 0
        if READY.is_file():
            return 0
        try:
            sha = latest_sha()
        except Exception as e:   # offline, rate limit, ecc.: l'app parte comunque
            say(f"Controllo aggiornamenti non riuscito ({e.__class__.__name__}: {e}); continuo con la versione installata.")
            return done
        cur = read_text(VERSION_FILE)
        if cur == sha:
            if not ensure_libs(ROOT / REQ):
                say("Librerie Python non complete: riprovo al prossimo avvio.")
            say(f"Reel Syntech è aggiornato ({sha[:7]}).")
            return done
        say(f"Nuova versione {sha[:7]} (installata: {cur[:7] or 'sconosciuta'}): scarico…")
        notice("Scarico l'aggiornamento: l'app si apre tra poco.")
        try:
            install_version(sha)
        except Exception as e:
            shutil.rmtree(STAGE, ignore_errors=True)
            say(f"Aggiornamento non riuscito ({e.__class__.__name__}: {e}); continuo con la versione installata.")
            return done
        say("Aggiornamento completato.")
        return 10


def install_zip(path: Path) -> int:
    if is_git_checkout():
        say(f"{ROOT} è una copia di sviluppo (git): aggiornala con git, oppure scegli un'altra cartella con REELFX_DIR.")
        return 1
    WORK.mkdir(parents=True, exist_ok=True)
    with Lock(wait=120) as mine:
        if not mine:
            say("È in corso un altro aggiornamento: riprova tra poco.")
            return 1
        try:
            shutil.rmtree(UPDATE, ignore_errors=True)
            UPDATE.mkdir(parents=True)
            activate(*stage_zip(path))
        except Exception as e:
            shutil.rmtree(UPDATE, ignore_errors=True)
            say(f"Copia dei file non riuscita ({e.__class__.__name__}: {e}).")
            return 1
    say(f"File dell'app copiati in {ROOT}.")
    return 0


def main(argv: list[str]) -> int:
    for s in (sys.stdout, sys.stderr):
        if hasattr(s, "reconfigure"):
            s.reconfigure(errors="replace")   # console di Windows senza alcuni caratteri
    if "--selftest" in argv:
        return 0
    if "--install-zip" in argv:
        return install_zip(Path(argv[argv.index("--install-zip") + 1]).resolve())
    if "--mark" in argv:
        WORK.mkdir(parents=True, exist_ok=True)
        write_atomic(REQ_FILE, digest(ROOT / REQ))
        return 0
    return update()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
