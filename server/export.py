"""Export MP4: video sorgente (cover) + overlay PNG (alpha) + audio originale, alla massima qualità compatibile.

H.264 High 4:2:0 a CRF molto basso (visivamente lossless) con preset lento: il vero H.264 lossless (qp 0) usa il
profilo High 4:4:4 Predictive, che QuickTime, Instagram e i telefoni non riproducono. Scalatura lanczos, overlay
composto in RGB (niente sbavature di colore sul testo) e una sola conversione finale in YUV BT.709. L'audio AAC
viene copiato senza ricodifica; gli altri formati diventano AAC 320 kb/s.
"""
import json
import re
import os
import shutil
import subprocess
from pathlib import Path

from common import EXPORTS, FFMPEG, FFPROBE, OUT_DIR
from pipeline import ext_audio_path, source_path

FRAME_RE = re.compile(r"^f_(\d+)\.png$")


def safe_name(s: str) -> str:
    s = re.sub(r"[^\w\-. ]+", "_", s, flags=re.UNICODE).strip(" ._")
    return s or "video"


VIDEO_CRF = "4"            # 0 = lossless matematico (non riproducibile ovunque); 4 = indistinguibile dalla sorgente
VIDEO_PRESET = "slow"
SCALE_FLAGS = "lanczos+accurate_rnd+full_chroma_int"


def audio_codec(path: Path) -> str | None:
    """Codec della prima traccia audio (es. "aac"), None se assente o se ffprobe fallisce."""
    try:
        out = subprocess.run([FFPROBE, "-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "a:0",
                              "-show_entries", "stream=codec_name", "-print_format", "json", str(path)],
                             capture_output=True, text=True, timeout=30).stdout
        s = json.loads(out or "{}").get("streams") or []
        return s[0].get("codec_name") if s else None
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def build_filter(W: int, H: int, fps: float, video_opacity: float = 100.0) -> str:
    """Filtergraph: video "cover" W×H (lanczos) → opacità sul nero → overlay RGBA in RGB → YUV 4:2:0 BT.709."""
    fps_s = f"{fps:.6f}"
    a = max(0.0, min(1.0, float(video_opacity) / 100.0))
    bg = (f"[0:v]scale={W}:{H}:force_original_aspect_ratio=increase:flags={SCALE_FLAGS},crop={W}:{H},"
          f"setsar=1,fps={fps_s},format=gbrp")
    if a < 1.0:
        bg += f",colorchannelmixer=rr={a:.4f}:gg={a:.4f}:bb={a:.4f}"   # video su fondo nero con opacità a
    return (bg + "[bg];"
            "[1:v]format=rgba[ov];"
            "[bg][ov]overlay=0:0:format=gbrp:eof_action=pass:repeatlast=0,"
            f"scale=out_color_matrix=bt709:out_range=tv:flags={SCALE_FLAGS},format=yuv420p[v]")


def encode_args(copy_audio: bool) -> list[str]:
    v = ["-c:v", "libx264", "-preset", VIDEO_PRESET, "-crf", VIDEO_CRF, "-profile:v", "high", "-pix_fmt", "yuv420p",
         "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv"]
    a = ["-c:a", "copy"] if copy_audio else ["-c:a", "aac", "-b:a", "320k"]
    return v + a + ["-movflags", "+faststart"]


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
        try:
            link.symlink_to(p)
        except OSError:   # Windows senza privilegi per i symlink: hard link, altrimenti copia
            try:
                os.link(p, link)
            except OSError:
                shutil.copyfile(p, link)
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
    fc = build_filter(W, H, fps, params.get("videoOpacity", 100))
    copy_audio = audio_codec(ext_audio if ext_audio is not None else src) == "aac"
    cmd = [FFMPEG, "-y", "-v", "error", "-nostats", "-progress", "pipe:1",
           "-protocol_whitelist", "file,pipe", "-i", str(src),
           "-framerate", fps_s, "-i", str(seq / "o_%06d.png")]
    if ext_audio is not None:
        cmd += ["-i", str(ext_audio)]
    cmd += ["-filter_complex", fc,
           "-map", "[v]", "-map", "2:a:0" if ext_audio is not None else "0:a:0?",
           "-t", f"{dur:.4f}",
           *encode_args(copy_audio), str(out)]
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
