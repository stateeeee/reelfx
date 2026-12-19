"""Aggiornamento automatico di Reel Syntech (solo libreria standard, Mac e Windows).

Uso:  python update.py           controlla GitHub e, se c'è una versione nuova, la installa
      python update.py --mark    segna come installata l'ultima versione (lo fa l'installer)
Codici d'uscita: 0 = niente da fare o offline (mai bloccante), 10 = aggiornato.
Viene lanciato dall'app a ogni avvio: tiene .venv e .work (modelli, progetti, log), sostituisce il resto
e, se requirements cambiano, aggiorna le librerie Python."""
import hashlib
import io
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

REPO = os.environ.get("REELFX_REPO", "stateeeee/reelfx")
BRANCH = os.environ.get("REELFX_BRANCH", "main")
ROOT = Path(os.environ.get("REELFX_DIR") or Path(__file__).resolve().parent.parent)
WORK = ROOT / ".work"
KEEP = {".venv", ".work"}
IS_WIN = sys.platform == "win32"
REQ = "requirements-win.txt" if IS_WIN else "requirements-lock.txt"
VERSION_FILE = WORK / "version.txt"
UA = {"User-Agent": "reelfx-updater"}


def say(msg: str) -> None:
    print(time.strftime("%Y-%m-%d %H:%M:%S ") + msg, flush=True)


def get(url: str, timeout: float, headers: dict | None = None) -> bytes:
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def latest_sha() -> str:
    url = os.environ.get("REELFX_SHA_URL") or f"https://api.github.com/repos/{REPO}/commits/{BRANCH}"
    sha = get(url, 5, {"Accept": "application/vnd.github.sha"}).decode().strip()
    if len(sha) != 40 or any(c not in "0123456789abcdef" for c in sha):
        raise ValueError(f"risposta inattesa: {sha[:60]!r}")
    return sha


def installed_sha() -> str:
    try:
        return VERSION_FILE.read_text().strip()
    except OSError:
        return ""


def digest(p: Path) -> str:
    try:
        return hashlib.sha256(p.read_bytes()).hexdigest()
    except OSError:
        return ""


def apply(zbytes: bytes) -> None:
    with tempfile.TemporaryDirectory(prefix="reelfx-upd-") as tmp:
        tmp = Path(tmp)
        with zipfile.ZipFile(io.BytesIO(zbytes)) as z:
            names = z.namelist()
            top = names[0].split("/")[0] + "/"
            if not any(n == top + "server/app.py" for n in names):
                raise ValueError("lo ZIP scaricato non contiene l'app")
            new = {}
            for info in z.infolist():
                rel = info.filename[len(top):]
                if not rel or info.is_dir() or rel.split("/")[0] in KEEP or ".." in rel.split("/"):
                    continue
                dst = tmp / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                dst.write_bytes(z.read(info))
                mode = (info.external_attr >> 16) & 0o777
                dst.chmod(mode if mode else 0o644)
                new[rel] = dst
        # file nuovi/cambiati: copia accanto e sostituzione atomica (un programma in esecuzione non si rompe)
        for rel, src in new.items():
            dst = ROOT / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            part = dst.with_name(dst.name + ".upd")
            shutil.copyfile(src, part)
            part.chmod(src.stat().st_mode)
            os.replace(part, dst)
        # file spariti dalla nuova versione
        wanted = set(new)
        for p in list(ROOT.rglob("*")):
            if p.is_file() and not p.is_symlink():
                rel = p.relative_to(ROOT).as_posix()
                if rel.split("/")[0] in KEEP or rel in wanted or "__pycache__" in rel or rel.endswith(".upd"):
                    continue
                try:
                    p.unlink()
                except OSError:
                    pass


def main() -> int:
    mark = "--mark" in sys.argv
    WORK.mkdir(parents=True, exist_ok=True)
    try:
        sha = latest_sha()
    except Exception as e:   # offline, rate limit, ecc.: l'app parte comunque
        say(f"Controllo aggiornamenti non riuscito ({e.__class__.__name__}: {e}); continuo con la versione installata.")
        return 0
    if mark:
        VERSION_FILE.write_text(sha)
        say(f"Versione segnata: {sha[:7]}")
        return 0
    cur = installed_sha()
    if cur == sha:
        say(f"Reel Syntech è aggiornato ({sha[:7]}).")
        return 0
    base = os.environ.get("REELFX_ZIP_BASE") or f"https://codeload.github.com/{REPO}/zip/"
    say(f"Nuova versione {sha[:7]} (installata: {cur[:7] or 'sconosciuta'}): scarico…")
    try:
        data = get(base + sha, 180)
        before = digest(ROOT / REQ)
        apply(data)
        VERSION_FILE.write_text(sha)
    except Exception as e:
        say(f"Aggiornamento non riuscito ({e.__class__.__name__}: {e}); continuo con la versione installata.")
        return 0
    if digest(ROOT / REQ) != before:
        py = ROOT / ".venv" / ("Scripts/python.exe" if IS_WIN else "bin/python")
        say("Librerie cambiate: aggiorno l'ambiente Python (qualche minuto)…")
        try:
            rc = subprocess.run([str(py), "-m", "pip", "install", "--no-cache-dir", "--disable-pip-version-check", "-q",
                                 "-r", str(ROOT / REQ)]).returncode
        except OSError:
            rc = 1
        if rc != 0:
            say("pip non è riuscito: riprova al prossimo avvio.")
            VERSION_FILE.write_text("")   # forza un nuovo tentativo
    say("Aggiornamento completato.")
    return 10


if __name__ == "__main__":
    sys.exit(main())
