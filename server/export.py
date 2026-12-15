"""Export MP4: video sorgente (cover) + overlay PNG (alpha) + audio originale."""
import re
import shutil
import subprocess
from pathlib import Path

from common import EXPORTS, FFMPEG, OUT_DIR
from pipeline import ext_audio_path, source_path

FRAME_RE = re.compile(r"^f_(\d+)\.png$")


def safe_name(s: str) -> str:
    s = re.sub(r"[^\w\-. ]+", "_", s, flags=re.UNICODE).strip(" ._")
    return s or "video"


def frames_dir(job: str) -> Path:
    return EXPORTS / job / "frames"


def run_export(job: str, params: dict, orig_name: str, progress) -> Path:
    try:
        return _run_export(job, params, orig_name, progress)
    finally:
        shutil.rmtree(EXPORTS / job, ignore_errors=True)   # frame temporanei, anche in caso di errore


def _run_export(job: str, params: dict, orig_name: str, progress) -> Path:
    W, H = int(params["width"]), int(params["height"])
    fps = float(params["fps"])
    dur = float(params["duration"])
    src = source_path(params["id"])
    if src is None:
        raise RuntimeError("Video sorgente non trovato")
    fdir = frames_dir(job)
    files = []
    for p in fdir.glob("f_*.png"):
        m = FRAME_RE.match(p.name)
        if m:
            files.append((int(m.group(1)), p))
    if not files:
        raise RuntimeError("Nessun frame overlay ricevuto")
    files.sort()
    # rinumera in sequenza continua (robusto a indici che partono da 0/1 o con buchi)
    seq = EXPORTS / job / "seq"
    seq.mkdir(exist_ok=True)
    last = None
    n = 0
    for _, p in files:
        link = seq / f"o_{n:06d}.png"
        link.symlink_to(p)
        n += 1
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    base = f"{safe_name(Path(orig_name).stem)}_reel_{W}x{H}"
    out = OUT_DIR / f"{base}.mp4"
    k = 2
    while out.exists():
        out = OUT_DIR / f"{base}_{k}.mp4"
        k += 1

    ext_audio = ext_audio_path(params["id"])   # canzone esterna: sostituisce l'audio del video
    fps_s = f"{fps:.6f}"
    fc = (f"[0:v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
          f"fps={fps_s},format=yuv420p[bg];"
          f"[1:v]format=rgba[ov];"
          f"[bg][ov]overlay=0:0:format=auto:eof_action=pass:repeatlast=0,format=yuv420p[v]")
    cmd = [FFMPEG, "-y", "-v", "error", "-nostats", "-progress", "pipe:1",
           "-protocol_whitelist", "file,pipe", "-i", str(src),
           "-framerate", fps_s, "-i", str(seq / "o_%06d.png")]
    if ext_audio is not None:
        cmd += ["-i", str(ext_audio)]
    cmd += ["-filter_complex", fc,
           "-map", "[v]", "-map", "2:a:0" if ext_audio is not None else "0:a:0?",
           "-t", f"{dur:.4f}",
           "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-b:a", "320k",
           "-movflags", "+faststart", str(out)]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    total = max(1.0, dur * fps)
    assert proc.stdout is not None
    for line in proc.stdout:
        if line.startswith("frame="):
            try:
                progress("Codifica MP4", min(0.99, int(line.split("=")[1]) / total))
            except ValueError:
                pass
    err = proc.stderr.read() if proc.stderr else ""
    proc.wait()
    # pulizia frame temporanei
    shutil.rmtree(EXPORTS / job, ignore_errors=True)
    if proc.returncode != 0 or not out.exists():
        out.unlink(missing_ok=True)
        raise RuntimeError("ffmpeg fallito: " + err[-800:])
    progress("Fatto", 1.0)
    return out
