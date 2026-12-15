"""Pipeline Auto: ffmpeg -> Demucs (voce) -> mlx-whisper (parole con timestamp).
Demucs e Whisper girano in sottoprocessi separati per liberare la RAM (8 GB).

Robustezza ("Ai Analysis" deve funzionare sempre):
- l'audio estratto si scrive su file temporaneo e poi si rinomina (niente wav corrotti riusati dalla cache);
- Demucs gira direttamente su CPU (htdemucs su MPS con torch 2.5.1 fallisce sempre); se fallisce o va in
  timeout si trascrive l'audio originale;
- Whisper usa il modello in cache senza rete (HF_HUB_OFFLINE) e, se serve, riprova con la rete;
  se sulla voce separata fallisce o trova pochissime parole riprova sul mix originale;
- i risultati vuoti non vanno in cache (un nuovo tentativo riparte da capo)."""
import json
import os
import re
import subprocess
import threading
import time
from pathlib import Path
from typing import Callable, Optional

from common import CACHE, FFMPEG, PY, UPLOADS, WHISPER_REPO, log, probe_audio

HERE = Path(__file__).resolve().parent
PCT = re.compile(r"(\d{1,3})%\|")

ProgressCb = Callable[[str, float], None]
MIN_WORDS = 3   # sotto questa soglia la trascrizione della sola voce si considera fallita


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


def _run(cmd, env=None, on_pct: Optional[Callable[[float], None]] = None,
         timeout: Optional[float] = None) -> tuple[int, str]:
    """Esegue cmd, legge stderr (barre tqdm separate da \\r) e riporta la percentuale.
    Con timeout il processo viene terminato ('timeout dopo N s' in coda al log)."""
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, env=env)
    killed = threading.Event()

    def _kill():
        killed.set()
        proc.kill()
    timer = threading.Timer(timeout, _kill) if timeout else None
    if timer:
        timer.daemon = True
        timer.start()
    tail = ""
    buf = b""
    assert proc.stderr is not None
    try:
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
    finally:
        if timer:
            timer.cancel()
    if killed.is_set():
        tail += f"\ntimeout dopo {int(timeout or 0)} s"
    return proc.returncode, tail


def _last_line(tail: str) -> str:
    lines = [ln for ln in tail.strip().splitlines() if ln.strip()]
    return lines[-1].strip() if lines else ""


def extract_wav(src: Path, dst: Path) -> None:
    try:
        probe_audio(src)
    except ValueError:
        raise RuntimeError("Il video non ha una traccia audio: carica la canzone in \"Carica Audio\" e riprova.")
    except Exception:
        pass   # ffprobe in difficoltà: decide ffmpeg qui sotto
    tmp = dst.with_name(dst.stem + ".part.wav")
    r = subprocess.run([FFMPEG, "-y", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", str(src), "-vn", "-ac", "2",
                        "-ar", "44100", "-c:a", "pcm_s16le", str(tmp)], capture_output=True, text=True)
    if r.returncode != 0 or not tmp.exists() or tmp.stat().st_size < 1000:
        tmp.unlink(missing_ok=True)
        raise RuntimeError("Estrazione dell'audio non riuscita (ffmpeg): " + (r.stderr.strip()[-300:] or f"rc={r.returncode}"))
    tmp.replace(dst)


def _audio_seconds(p: Path) -> float:
    try:
        return float(probe_audio(p)["duration"]) or 60.0
    except Exception:
        return 60.0


def separate_vocals(wav: Path, outdir: Path, on_pct: Callable[[float], None]) -> tuple[Optional[Path], str, str]:
    """Ritorna (vocals.wav | None, device usato, nota d'errore). Solo CPU: htdemucs su MPS (torch 2.5.1)
    fallisce sempre (conv1d > 65536 canali) e il tentativo costa tempo e RAM."""
    voc = outdir / "htdemucs" / "vocals.wav"
    voc.unlink(missing_ok=True)
    secs = _audio_seconds(wav)
    cmd = [PY, "-m", "demucs.separate", "-n", "htdemucs", "--two-stems=vocals", "-d", "cpu",
           "-o", str(outdir), "--filename", "{stem}.{ext}", str(wav)]
    # M1 su CPU: ~2-4x la durata; margine ampio (e download dei pesi al primo uso)
    rc, tail = _run(cmd, on_pct=on_pct, timeout=max(600, secs * 12))
    if rc == 0 and voc.exists() and voc.stat().st_size > 1000:
        return voc, "cpu", ""
    voc.unlink(missing_ok=True)
    log(f"Demucs fallito ({wav}): rc={rc}\n{tail[-1500:]}")
    return None, "", _last_line(tail) or f"rc={rc}"


def whisper_cached() -> bool:
    """True se il modello Whisper (config + pesi) è già nella cache di Hugging Face."""
    try:
        from huggingface_hub import try_to_load_from_cache
    except Exception:
        return False

    def has(name):
        try:
            return isinstance(try_to_load_from_cache(WHISPER_REPO, name), str)
        except Exception:
            return False
    return has("config.json") and (has("weights.safetensors") or has("weights.npz"))


def demucs_cached() -> bool:
    """True se i pesi htdemucs sono sul Mac: demucs 4.1 li scarica da Hugging Face (adefossez/HTDemucs),
    le versioni precedenti in ~/.cache/torch/hub/checkpoints."""
    home = Path.home()
    hf = home / ".cache" / "huggingface" / "hub" / "models--adefossez--HTDemucs" / "snapshots"
    try:
        return any(hf.glob("*/955717e8*")) or any((home / ".cache" / "torch" / "hub" / "checkpoints").glob("955717e8-*.th"))
    except OSError:
        return False


def whisper(audio: Path, language: str, out_json: Path, on_pct: Callable[[float], None]) -> dict:
    """Trascrive in un sottoprocesso. Con il modello già scaricato gira offline (niente attese o errori di rete);
    se offline fallisce (modello incompleto) riprova scaricandolo."""
    best = [0.0]

    def mono(p):  # le barre di download/trascrizione si sovrappongono: progresso monotono
        best[0] = max(best[0], p)
        on_pct(best[0])
    secs = _audio_seconds(audio)
    cmd = [PY, str(HERE / "whisper_worker.py"), str(audio), str(out_json), language, WHISPER_REPO]
    attempts = (True, False) if whisper_cached() else (False,)
    errors = []
    for offline in attempts:
        out_json.unlink(missing_ok=True)
        env = dict(os.environ, TOKENIZERS_PARALLELISM="false")
        if offline:
            env["HF_HUB_OFFLINE"] = "1"
        # il primo uso scarica ~1.6 GB: timeout ampio quando serve la rete
        rc, tail = _run(cmd, env=env, on_pct=mono, timeout=max(900, secs * 8) if offline else max(3600, secs * 8))
        if rc == 0 and out_json.exists():
            return json.loads(out_json.read_text(encoding="utf-8"))
        log(f"Whisper fallito ({audio}, offline={offline}): rc={rc}\n{tail[-1500:]}")
        errors.append(_last_line(tail) or f"rc={rc}")
    msg = errors[-1]
    if not attempts[0] and re.search(r"connect|resolve|network|offline|timed? ?out|SSL|HTTP", msg, re.I):
        msg = ("modello Whisper non scaricato e nessuna connessione: collegati a internet una volta "
               "(o riesegui \"Installa ReelFX.command\"). Dettaglio: " + msg)
    raise RuntimeError("Trascrizione (Whisper) non riuscita: " + msg)


def _good(words: list) -> int:
    return sum(1 for w in words if re.search(r"\w", str(w.get("word", ""))))


def transcribe(upload_id: str, language: str, progress: ProgressCb) -> dict:
    cache_f = CACHE / f"{upload_id}_{language}.json"
    if cache_f.exists():
        try:
            data = json.loads(cache_f.read_text(encoding="utf-8"))
            progress("cache", 1.0)
            return data
        except Exception:
            cache_f.unlink(missing_ok=True)

    src = source_path(upload_id)
    if src is None:
        raise RuntimeError("Video non trovato sul server: ricaricalo")
    d = UPLOADS / upload_id
    timings = {}
    warnings = []

    t0 = time.time()
    progress("Estrazione audio", 0.0)
    wav = d / "audio.wav"
    if not wav.exists():
        extract_wav(ext_audio_path(upload_id) or src, wav)
    timings["audio_s"] = round(time.time() - t0, 1)
    progress("Estrazione audio", 0.04)

    # Demucs (riusa le voci già separate se presenti)
    t0 = time.time()
    voc: Optional[Path] = d / "demucs" / "htdemucs" / "vocals.wav"
    device = None
    if voc.exists() and voc.stat().st_size > 1000:
        device = "cache"
    else:
        progress("Separazione voce (Demucs)", 0.04)
        best = [0.0]

        def dem(p):  # download dei pesi + separazione: barre sovrapposte, progresso monotono
            best[0] = max(best[0], p)
            progress("Separazione voce (Demucs)", 0.04 + 0.51 * best[0])
        voc, device, err = separate_vocals(wav, d / "demucs", dem)
        if voc is None:
            warnings.append("Separazione della voce non riuscita, trascritto l'audio originale (" + err + ")")
    timings["demucs_s"] = round(time.time() - t0, 1)

    t0 = time.time()
    res = None
    used_vocals = False
    if voc is not None:
        progress("Trascrizione (Whisper)", 0.55)
        try:
            res = whisper(voc, language, d / f"whisper_{language}.json",
                          lambda p: progress("Trascrizione (Whisper)", 0.55 + 0.3 * p))
            used_vocals = True
        except Exception as e:  # noqa
            log(f"Whisper sulla voce fallito: {e}")
    if res is None or _good(res.get("words", [])) < MIN_WORDS:
        # fallback: mix originale (la voce separata a volte è vuota o troppo effettata)
        base = 0.85 if voc is not None else 0.55
        stage = "Trascrizione (Whisper) sull'audio originale"
        progress(stage, base)
        try:
            res2 = whisper(wav, language, d / f"whisper_{language}_mix.json",
                           lambda p: progress(stage, base + (0.99 - base) * p))
            if res is None or _good(res2.get("words", [])) > _good(res.get("words", [])):
                res, used_vocals = res2, False
        except Exception:
            if res is None:
                raise
    timings["whisper_s"] = round(time.time() - t0, 1)

    result = {
        "words": res.get("words", []),
        "text": res.get("text", ""),
        "language": res.get("language") or language,
        "vocalsSeparated": used_vocals,
        "demucsDevice": device,
        "timings": timings,
    }
    if warnings:
        result["warning"] = " · ".join(warnings)
    if _good(result["words"]) > 0:   # niente cache per i risultati vuoti: il prossimo tentativo riparte
        cache_f.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    progress("Fatto", 1.0)
    return result
