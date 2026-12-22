"""Percorsi e utilità condivise del server ReelFX."""
import errno
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORK = Path(os.environ.get("REELFX_WORK") or ROOT / ".work")
UPLOADS = WORK / "uploads"
CACHE = WORK / "cache"
EXPORTS = WORK / "export"
PORT = int(os.environ.get("REELFX_PORT", "8765"))   # REELFX_WORK, REELFX_PORT e REELFX_PY servono solo ai test
IS_WIN = sys.platform == "win32"
PY = os.environ.get("REELFX_PY") or str(ROOT / ".venv" / ("Scripts/python.exe" if IS_WIN else "bin/python"))
if IS_WIN:   # faster-whisper (CTranslate2) al posto di mlx-whisper, che gira solo su Apple Silicon
    WHISPER_REPO = "deepdml/faster-whisper-large-v3-turbo-ct2"
    WHISPER_REPO_PRECISE = "Systran/faster-whisper-large-v3"
    OUT_DIR = Path.home() / "Videos" / "ReelFX"
else:
    WHISPER_REPO = "mlx-community/whisper-large-v3-turbo"
    WHISPER_REPO_PRECISE = "mlx-community/whisper-large-v3-mlx"   # modalità Precisa (~3 GB, più lento)
    OUT_DIR = Path.home() / "Movies" / "ReelFX"
OUT_LABEL = "Video\\ReelFX" if IS_WIN else "~/Movies/ReelFX"   # come la cartella viene mostrata all'utente


def app_version() -> str:
    """Versione installata (commit di GitHub scritto dall'aggiornamento automatico), abbreviata."""
    try:
        return (WORK / "version.txt").read_text().strip()[:7] or "?"
    except OSError:
        return "?"

for _d in (UPLOADS, CACHE, EXPORTS):
    _d.mkdir(parents=True, exist_ok=True)
LOG = WORK / "reelfx.log"


def log(msg: str) -> None:
    """Diagnostica: append in .work/reelfx.log (troncato oltre 2 MB) e sul terminale."""
    line = time.strftime("%Y-%m-%d %H:%M:%S ") + msg.rstrip() + "\n"
    try:
        print(line, end="", flush=True)
    except (OSError, ValueError):   # terminale chiuso o senza alcuni caratteri
        pass
    try:
        if LOG.exists() and LOG.stat().st_size > 2 * 1024 ** 2:
            LOG.write_text(LOG.read_text(encoding="utf-8", errors="replace")[-512 * 1024:], encoding="utf-8")
        with open(LOG, "a", encoding="utf-8", errors="replace") as f:
            f.write(line)
    except OSError:
        pass


def explain(e: BaseException) -> str:
    """Messaggio d'errore per l'utente."""
    if isinstance(e, OSError) and e.errno in (errno.ENOSPC, getattr(errno, "EDQUOT", errno.ENOSPC)):
        return "Spazio su disco esaurito: libera qualche GB e riprova."
    return str(e) or e.__class__.__name__


# ---------------------------------------------------------------- programmi esterni
def find_bin(name: str) -> str:
    if IS_WIN:   # ffmpeg scaricato dall'installer in .work/ffmpeg, poi PATH
        for cand in sorted((WORK / "ffmpeg").glob(f"**/{name}.exe")):
            return str(cand)
        return shutil.which(name) or name
    for cand in (f"/opt/homebrew/bin/{name}", f"/usr/local/bin/{name}"):
        if os.path.exists(cand):
            return cand
    return shutil.which(name) or name


FFMPEG = find_bin("ffmpeg")
FFPROBE = find_bin("ffprobe")
if os.path.dirname(FFMPEG):   # Demucs cerca ffmpeg nel PATH (su Windows sta in .work/ffmpeg)
    os.environ["PATH"] = os.path.dirname(FFMPEG) + os.pathsep + os.environ.get("PATH", "")


class Cancelled(BaseException):
    """Lavoro annullato (BaseException: gli "except Exception" della pipeline non devono trattenerla)."""


CANCEL = threading.Event()   # acceso = il lavoro in corso va interrotto
_children: set[subprocess.Popen] = set()
_children_lock = threading.Lock()
_closing = False


def spawn(cmd: list, **kw) -> subprocess.Popen:
    """Avvia un programma dei lavori (ffmpeg, Demucs, Whisper): Annulla e la chiusura dell'app lo fermano."""
    with _children_lock:
        if _closing or CANCEL.is_set():
            raise Cancelled()
        p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, **kw)
        _children.add(p)
        return p


def finish(p: subprocess.Popen) -> None:
    """Fine di un programma avviato con spawn (se è ancora vivo lo ferma). Lancia Cancelled se il lavoro è annullato."""
    if p.poll() is None:
        p.kill()
        p.wait()
    with _children_lock:
        _children.discard(p)
    if CANCEL.is_set():
        raise Cancelled()


def kill_children() -> None:
    with _children_lock:
        for p in _children:
            try:
                p.kill()
            except OSError:
                pass


def shutdown() -> None:
    """Chiusura del server: ferma i programmi in corso e non ne avvia altri."""
    global _closing
    _closing = True
    kill_children()


def run_tool(cmd: list, timeout: float) -> tuple[int, str]:
    """Esegue un comando breve di un lavoro e ritorna (codice d'uscita, fine del suo output di errore)."""
    p = spawn(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    note = ""
    try:
        try:
            err = p.communicate(timeout=timeout)[1]
        except subprocess.TimeoutExpired:
            p.kill()
            err, note = p.communicate()[1], f"\ntimeout dopo {int(timeout)} s"
    finally:
        finish(p)
    return p.returncode, err.decode("utf-8", "replace")[-3000:] + note


# ---------------------------------------------------------------- metadati dei file
class NoAudio(ValueError):
    pass


# solo veri contenitori (niente playlist HLS/concat/sdp, che rimandano ad altri file)
VIDEO_FORMATS = {"mov", "mp4", "m4a", "3gp", "matroska", "webm", "avi", "mpegts", "flv"}
AUDIO_FORMATS = VIDEO_FORMATS | {"mp3", "wav", "w64", "flac", "ogg", "aac", "aiff", "caf", "asf", "amr"}


def ffprobe(path: Path) -> dict:
    """Tracce e formato di un file. ValueError con un messaggio leggibile se il file non va."""
    try:
        r = subprocess.run([FFPROBE, "-v", "error", "-protocol_whitelist", "file,pipe", "-print_format", "json",
                            "-show_streams", "-show_format", str(path)],
                           capture_output=True, stdin=subprocess.DEVNULL, timeout=60)
    except FileNotFoundError:
        raise RuntimeError("manca ffmpeg: riesegui l'installazione")
    except subprocess.TimeoutExpired:
        raise ValueError("il file non si riesce a leggere")
    if r.returncode != 0:
        raise ValueError("file danneggiato o formato non riconosciuto")
    return json.loads(r.stdout.decode("utf-8", "replace") or "{}")


def _formats(info: dict) -> set:
    return set((info.get("format", {}).get("format_name") or "").split(","))


def ratio(s, default: float = 0.0) -> float:
    """"30000/1001" o "4:3" -> numero; default se manca o non è valido."""
    try:
        num, _, den = str(s or "").replace(":", "/").partition("/")
        v = float(num) / float(den or 1)
        return v if 0 < v < float("inf") else default
    except (ValueError, ZeroDivisionError):
        return default


def video_stream(info: dict) -> dict | None:
    """La traccia video vera (le copertine incorporate sono tracce video "attached_pic")."""
    return next((s for s in info.get("streams", []) if s.get("codec_type") == "video"
                 and not (s.get("disposition") or {}).get("attached_pic")), None)


def probe(path: Path) -> dict:
    """Metadati del video: durata, fps e dimensioni come si vedono (rotazione e pixel non quadrati compresi)."""
    info = ffprobe(path)
    v = video_stream(info)
    if v is None:
        raise ValueError("nessuna traccia video nel file")
    if not _formats(info) & VIDEO_FORMATS:
        raise ValueError("formato non supportato")
    fps = ratio(v.get("avg_frame_rate")) or ratio(v.get("r_frame_rate")) or 30.0
    dur = float(info.get("format", {}).get("duration") or v.get("duration") or 0)
    w, h = round(int(v["width"]) * ratio(v.get("sample_aspect_ratio"), 1.0)), int(v["height"])
    rot = next((int(float(sd["rotation"])) for sd in v.get("side_data_list") or [] if "rotation" in sd), 0)
    if abs(rot) in (90, 270):   # video verticali da telefono
        w, h = h, w
    return {"duration": dur, "fps": round(fps, 6), "width": w, "height": h,
            "hasAudio": any(s.get("codec_type") == "audio" for s in info.get("streams", []))}


def probe_audio(path: Path) -> dict:
    """Verifica che il file abbia una traccia audio; ritorna {"duration": secondi}."""
    info = ffprobe(path)
    a = next((s for s in info.get("streams", []) if s.get("codec_type") == "audio"), None)
    if a is None:
        raise NoAudio("nessuna traccia audio nel file")
    if not _formats(info) & AUDIO_FORMATS:
        raise ValueError("formato non supportato")
    return {"duration": float(info.get("format", {}).get("duration") or a.get("duration") or 0)}
