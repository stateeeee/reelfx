"""Pipeline Auto: ffmpeg -> Demucs (voce) -> mlx-whisper (parole con timestamp).
Demucs e Whisper girano in sottoprocessi separati per liberare la RAM (8 GB)."""
import json
import os
import re
import subprocess
import time
from pathlib import Path
from typing import Callable, Optional

from common import CACHE, FFMPEG, PY, UPLOADS, WHISPER_REPO

HERE = Path(__file__).resolve().parent
PCT = re.compile(r"(\d{1,3})%\|")

MPS_BROKEN = False
ProgressCb = Callable[[str, float], None]


def source_path(upload_id: str) -> Optional[Path]:
    d = UPLOADS / upload_id
    for p in d.glob("source.*"):
        return p
    return None


def ext_audio_path(upload_id: str) -> Optional[Path]:
    """Traccia audio esterna (la canzone) associata al video, se presente."""
    for p in (UPLOADS / upload_id).glob("extaudio.*"):
        return p
    return None


def _run(cmd, env=None, on_pct: Optional[Callable[[float], None]] = None) -> tuple[int, str]:
    """Esegue cmd, legge stderr (barre tqdm separate da \\r) e riporta la percentuale."""
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, env=env)
    tail = ""
    buf = b""
    assert proc.stderr is not None
    while True:
        ch = proc.stderr.read(1)
        if not ch:
            break
        if ch in (b"\r", b"\n"):
            line = buf.decode("utf-8", "replace")
            buf = b""
            if line.strip():
                tail = (tail + "\n" + line)[-3000:]
                m = PCT.search(line)
                if m and on_pct:
                    on_pct(min(100, int(m.group(1))) / 100.0)
        else:
            buf += ch
    proc.wait()
    return proc.returncode, tail


def extract_wav(src: Path, dst: Path) -> None:
    r = subprocess.run([FFMPEG, "-y", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", str(src), "-vn", "-ac", "2", "-ar", "44100",
                        "-c:a", "pcm_s16le", str(dst)], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("ffmpeg (estrazione audio) fallito: " + r.stderr[-500:])


def separate_vocals(wav: Path, outdir: Path, on_pct: Callable[[float], None]) -> tuple[Optional[Path], str, str]:
    """Ritorna (vocals.wav | None, device usato, nota d'errore)."""
    global MPS_BROKEN
    errors = []
    for device in (("cpu",) if MPS_BROKEN else ("mps", "cpu")):
        env = dict(os.environ, PYTORCH_ENABLE_MPS_FALLBACK="1")
        cmd = [PY, "-m", "demucs.separate", "-n", "htdemucs", "--two-stems=vocals", "-d", device,
               "-o", str(outdir), "--filename", "{stem}.{ext}", str(wav)]
        rc, tail = _run(cmd, env=env, on_pct=on_pct)
        voc = outdir / "htdemucs" / "vocals.wav"
        if rc == 0 and voc.exists():
            return voc, device, ""
        if device == "mps":
            MPS_BROKEN = True  # htdemucs su MPS (torch 2.5.1): conv1d >65536 canali non supportata
        errors.append(f"{device}: {tail.strip().splitlines()[-1] if tail.strip() else 'rc=' + str(rc)}")
    return None, "", " | ".join(errors)


def whisper(audio: Path, language: str, out_json: Path, on_pct: Callable[[float], None]) -> dict:
    best = [0.0]

    def mono(p):  # le barre di download/trascrizione si sovrappongono: progresso monotono
        best[0] = max(best[0], p)
        on_pct(best[0])
    cmd = [PY, str(HERE / "whisper_worker.py"), str(audio), str(out_json), language, WHISPER_REPO]
    rc, tail = _run(cmd, on_pct=mono)
    if rc != 0 or not out_json.exists():
        raise RuntimeError("Whisper fallito: " + tail[-600:])
    return json.loads(out_json.read_text(encoding="utf-8"))


def transcribe(upload_id: str, language: str, progress: ProgressCb) -> dict:
    cache_f = CACHE / f"{upload_id}_{language}.json"
    if cache_f.exists():
        progress("cache", 1.0)
        return json.loads(cache_f.read_text(encoding="utf-8"))

    src = source_path(upload_id)
    if src is None:
        raise RuntimeError("File non trovato: ricarica il video")
    d = UPLOADS / upload_id
    timings = {}

    t0 = time.time()
    progress("Estrazione audio", 0.0)
    wav = d / "audio.wav"
    if not wav.exists():
        extract_wav(ext_audio_path(upload_id) or src, wav)
    timings["audio_s"] = round(time.time() - t0, 1)
    progress("Estrazione audio", 0.04)

    # Demucs (riusa le voci già separate se presenti)
    t0 = time.time()
    voc = d / "demucs" / "htdemucs" / "vocals.wav"
    demucs_note = None
    device = None
    if not voc.exists():
        progress("Separazione voce (Demucs)", 0.04)
        best = [0.0]

        def dem(p):  # download dei pesi + separazione: barre sovrapposte, progresso monotono
            best[0] = max(best[0], p)
            progress("Separazione voce (Demucs)", 0.04 + 0.56 * best[0])
        voc, device, err = separate_vocals(wav, d / "demucs", dem)
        if voc is None:
            demucs_note = "Demucs non riuscito, trascritto l'audio originale (" + err + ")"
    else:
        device = "cache"
    timings["demucs_s"] = round(time.time() - t0, 1)
    progress("Trascrizione (Whisper)", 0.6)

    t0 = time.time()
    audio_in = voc if voc is not None else wav
    out_json = d / f"whisper_{language}.json"
    res = whisper(audio_in, language, out_json,
                  lambda p: progress("Trascrizione (Whisper)", 0.6 + 0.4 * p))
    timings["whisper_s"] = round(time.time() - t0, 1)

    result = {
        "words": res["words"],
        "text": res["text"],
        "language": res.get("language") or language,
        "vocalsSeparated": voc is not None,
        "demucsDevice": device,
        "timings": timings,
    }
    if demucs_note:
        result["warning"] = demucs_note
    cache_f.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    progress("Fatto", 1.0)
    return result
