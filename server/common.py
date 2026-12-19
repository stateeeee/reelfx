"""Percorsi e utilità condivise del server ReelFX."""
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORK = ROOT / ".work"
UPLOADS = WORK / "uploads"
CACHE = WORK / "cache"
EXPORTS = WORK / "export"
IS_WIN = sys.platform == "win32"
PY = str(ROOT / ".venv" / ("Scripts/python.exe" if IS_WIN else "bin/python"))
if IS_WIN:   # faster-whisper (CTranslate2) al posto di mlx-whisper, che gira solo su Apple Silicon
    WHISPER_REPO = "deepdml/faster-whisper-large-v3-turbo-ct2"
    WHISPER_REPO_PRECISE = "Systran/faster-whisper-large-v3"
    OUT_DIR = Path.home() / "Videos" / "ReelFX"
else:
    WHISPER_REPO = "mlx-community/whisper-large-v3-turbo"
    WHISPER_REPO_PRECISE = "mlx-community/whisper-large-v3-mlx"   # modalità Precisa (~3 GB, più lento)
    OUT_DIR = Path.home() / "Movies" / "ReelFX"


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
    print(line, end="", flush=True)
    try:
        if LOG.exists() and LOG.stat().st_size > 2 * 1024 ** 2:
            LOG.write_text(LOG.read_text(encoding="utf-8", errors="replace")[-512 * 1024:], encoding="utf-8")
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line)
    except OSError:
        pass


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


def probe(path: Path) -> dict:
    """Metadati del video via ffprobe."""
    out = subprocess.run(
        [FFPROBE, "-v", "error", "-protocol_whitelist", "file,pipe", "-print_format", "json", "-show_streams", "-show_format", str(path)],
        capture_output=True, text=True, check=True,
    ).stdout
    import json
    info = json.loads(out)
    v = next((s for s in info.get("streams", []) if s.get("codec_type") == "video"), None)
    a = next((s for s in info.get("streams", []) if s.get("codec_type") == "audio"), None)
    if v is None:
        raise ValueError("Nessuna traccia video nel file")
    # solo veri container video (niente playlist HLS/concat che rimandano ad altri file)
    fmts = set((info.get("format", {}).get("format_name") or "").split(","))
    if not fmts & {"mov", "mp4", "m4a", "3gp", "matroska", "webm", "avi", "mpegts", "flv"}:
        raise ValueError("Formato non supportato")
    num, _, den = (v.get("avg_frame_rate") or "0/1").partition("/")
    try:
        fps = float(num) / float(den or 1)
    except (ValueError, ZeroDivisionError):
        fps = 0.0
    if fps <= 0:
        num, _, den = (v.get("r_frame_rate") or "30/1").partition("/")
        fps = float(num) / float(den or 1)
    dur = float(info.get("format", {}).get("duration") or v.get("duration") or 0)
    w, h = int(v["width"]), int(v["height"])
    # rotazione (video verticali da telefono): scambia w/h
    rot = 0
    for sd in v.get("side_data_list", []) or []:
        if "rotation" in sd:
            rot = int(sd["rotation"])
    if abs(rot) in (90, 270):
        w, h = h, w
    return {"duration": dur, "fps": round(fps, 3), "width": w, "height": h, "hasAudio": a is not None}


def probe_audio(path: Path) -> dict:
    """Verifica che il file abbia una traccia audio; ritorna {"duration": secondi}."""
    import json
    out = subprocess.run(
        [FFPROBE, "-v", "error", "-protocol_whitelist", "file,pipe", "-print_format", "json", "-show_streams", "-show_format", str(path)],
        capture_output=True, text=True, check=True,
    ).stdout
    info = json.loads(out)
    a = next((s for s in info.get("streams", []) if s.get("codec_type") == "audio"), None)
    if a is None:
        raise ValueError("Nessuna traccia audio nel file")
    dur = float(info.get("format", {}).get("duration") or a.get("duration") or 0)
    return {"duration": dur}
