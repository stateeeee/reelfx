"""Pipeline Auto: ffmpeg -> Demucs (voce) -> mlx-whisper su Mac / faster-whisper su Windows (parole con timestamp).
Demucs e Whisper girano in sottoprocessi separati per liberare la RAM (8 GB).

Robustezza ("Ai Analysis" deve funzionare sempre):
- i file derivati (wav, voce separata, json) stanno in una cartella per ogni file audio (audio_dir): cambiando la
  traccia non si riusano mai quelli della precedente; si scrivono su file temporanei e poi si rinominano;
- la canzone intera caricata come traccia separata si analizza solo per la durata del video;
- Demucs gira direttamente su CPU (htdemucs su MPS con torch 2.5.1 fallisce sempre); se fallisce o va in
  timeout si trascrive l'audio originale;
- Whisper usa il modello in cache senza rete (HF_HUB_OFFLINE) e, se serve, riprova con la rete;
  se sulla voce separata fallisce o trova pochissime parole riprova sul mix originale;
- i risultati vuoti non vanno in cache (un nuovo tentativo riparte da capo).

Precisione: prompt iniziale (genere + vocabolario + testo dell'utente), audio preparato per Whisper
(mono 16 kHz, passa-alto, loudnorm, silenzio ai bordi), filtro anti-allucinazioni (transcript.py),
Whisper su voce separata E mix con scelta per confidenza e riempimento dei buchi; modalità "precise"
con whisper-large-v3 completo e htdemucs_ft.

Oltre alle parole il risultato ha "voice": gli intervalli in cui c'è voce (silencedetect sulla voce separata), per
piazzare i sottotitoli dove si canta anche quando Whisper non riconosce le parole."""
import json
import os
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Callable, Optional

import hashlib

import transcript as tx
from common import (CACHE, FFMPEG, PY, UPLOADS, WHISPER_REPO, WHISPER_REPO_PRECISE, NoAudio, finish, log, probe,
                    probe_audio, run_tool, spawn)

HERE = Path(__file__).resolve().parent
PCT = re.compile(r"(\d{1,3})%\|")

ProgressCb = Callable[[str, float], None]
MIN_WORDS = 3   # sotto questa soglia la trascrizione della sola voce si considera fallita
PAD = 0.5       # secondi di silenzio aggiunti ai bordi: le clip tagliate a metà parola confondono Whisper
PIPELINE_VERSION = 4   # cambia la chiave della cache quando cambia la logica
QUALITY = {   # "fast" = default; "precise" = modelli più grandi (più lenti, ~3 GB in più da scaricare)
    "fast": {"whisper": WHISPER_REPO, "demucs": "htdemucs", "demucs_x": 12},
    "precise": {"whisper": WHISPER_REPO_PRECISE, "demucs": "htdemucs_ft", "demucs_x": 48},
}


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


def audio_dir(audio: Path) -> Path:
    """Cartella dei dati derivati da questo file audio (nome, dimensione e data: se la traccia cambia, cambia)."""
    st = audio.stat()
    return audio.parent / ("a_" + hashlib.sha1(f"{audio.name}|{st.st_size}|{st.st_mtime_ns}".encode()).hexdigest()[:10])


def _run(cmd, env=None, on_pct: Optional[Callable[[float], None]] = None,
         timeout: Optional[float] = None) -> tuple[int, str]:
    """Esegue cmd, legge stderr (barre tqdm separate da \\r) e riporta la percentuale.
    Con timeout il processo viene terminato ('timeout dopo N s' in coda al log)."""
    proc = spawn(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, env=env)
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
        proc.stderr.close()
        finish(proc)
    if killed.is_set():
        tail += f"\ntimeout dopo {int(timeout or 0)} s"
    return proc.returncode, tail


def _last_line(tail: str) -> str:
    lines = [ln for ln in tail.strip().splitlines() if ln.strip()]
    return lines[-1].strip() if lines else ""


def extract_wav(src: Path, dst: Path, seconds: float = 0) -> None:
    """Audio di src in WAV, allineato al tempo 0 del video (se la traccia parte dopo, prima c'è silenzio: altrimenti i
    sottotitoli sarebbero in anticipo). seconds > 0 = solo l'inizio."""
    try:
        probe_audio(src)
    except NoAudio:
        raise RuntimeError("Il video non ha una traccia audio: carica la canzone in \"Carica Audio\" e riprova.")
    except Exception:
        pass   # ffprobe in difficoltà: decide ffmpeg qui sotto
    tmp = dst.with_name(dst.stem + ".part.wav")
    rc, err = run_tool([FFMPEG, "-y", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", str(src), "-vn",
                        "-af", "aresample=async=1:first_pts=0", "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le",
                        *(["-t", f"{seconds:.3f}"] if seconds > 0 else []), str(tmp)], timeout=600)
    if rc != 0 or not tmp.exists() or tmp.stat().st_size < 1000:
        tmp.unlink(missing_ok=True)
        raise RuntimeError("Estrazione dell'audio non riuscita (ffmpeg): " + (err.strip()[-300:] or f"rc={rc}"))
    tmp.replace(dst)


def _audio_seconds(p: Path) -> float:
    try:
        return float(probe_audio(p)["duration"]) or 60.0
    except Exception:
        return 60.0


def separate_vocals(wav: Path, outdir: Path, on_pct: Callable[[float], None],
                    model: str = "htdemucs", x: float = 12) -> tuple[Optional[Path], str, str]:
    """Ritorna (vocals.wav | None, device usato, nota d'errore). Solo CPU: htdemucs su MPS (torch 2.5.1)
    fallisce sempre (conv1d > 65536 canali) e il tentativo costa tempo e RAM."""
    voc = outdir / model / "vocals.wav"
    voc.unlink(missing_ok=True)
    part = outdir / "part"   # si sposta solo il risultato completo: una separazione interrotta non si riusa mai
    secs = _audio_seconds(wav)
    cmd = [PY, "-m", "demucs.separate", "-n", model, "--two-stems=vocals", "-d", "cpu",
           "-o", str(part), "--filename", "{stem}.{ext}", str(wav)]
    # M1 su CPU: ~2-4x la durata; margine ampio (e download dei pesi al primo uso)
    # (htdemucs_ft = 4 modelli: ~4x)
    try:
        rc, tail = _run(cmd, on_pct=on_pct, timeout=max(600 if x <= 12 else 1800, secs * x))
        done = part / model / "vocals.wav"
        if rc == 0 and done.exists() and done.stat().st_size > 1000:
            voc.parent.mkdir(parents=True, exist_ok=True)
            done.replace(voc)
            return voc, "cpu", ""
    finally:
        shutil.rmtree(part, ignore_errors=True)
    log(f"Demucs fallito ({wav}): rc={rc}\n{tail[-1500:]}")
    return None, "", _last_line(tail) or f"rc={rc}"


def whisper_cached(repo: str = WHISPER_REPO) -> bool:
    """True se il modello Whisper (config + pesi) è già nella cache di Hugging Face."""
    try:
        from huggingface_hub import try_to_load_from_cache
    except Exception:
        return False

    def has(name):
        try:
            return isinstance(try_to_load_from_cache(repo, name), str)
        except Exception:
            return False
    return has("config.json") and (has("model.bin") or has("weights.safetensors") or has("weights.npz"))


def demucs_cached() -> bool:
    """True se i pesi htdemucs sono sul Mac: demucs 4.1 li scarica da Hugging Face (adefossez/HTDemucs),
    le versioni precedenti in ~/.cache/torch/hub/checkpoints."""
    home = Path.home()
    hf = home / ".cache" / "huggingface" / "hub" / "models--adefossez--HTDemucs" / "snapshots"
    try:
        return any(hf.glob("*/955717e8*")) or any((home / ".cache" / "torch" / "hub" / "checkpoints").glob("955717e8-*.th"))
    except OSError:
        return False


def whisper(audio: Path, language: str, out_json: Path, on_pct: Callable[[float], None],
            repo: str = WHISPER_REPO, opts: Optional[dict] = None) -> dict:
    """Trascrive in un sottoprocesso. Con il modello già scaricato gira offline (niente attese o errori di rete);
    se offline fallisce (modello incompleto) riprova scaricandolo."""
    best = [0.0]

    def mono(p):  # le barre di download/trascrizione si sovrappongono: progresso monotono
        best[0] = max(best[0], p)
        on_pct(best[0])
    secs = _audio_seconds(audio)
    cmd = [PY, str(HERE / "whisper_worker.py"), str(audio), str(out_json), language, repo]
    if opts:
        opts_f = out_json.with_suffix(".opts.json")
        opts_f.write_text(json.dumps(opts, ensure_ascii=False), encoding="utf-8")
        cmd.append(str(opts_f))
    attempts = (True, False) if whisper_cached(repo) else (False,)
    errors = []
    for offline in attempts:
        out_json.unlink(missing_ok=True)
        env = dict(os.environ, TOKENIZERS_PARALLELISM="false")
        if offline:
            env["HF_HUB_OFFLINE"] = "1"
        # il primo uso scarica ~1.6 GB (~3 GB in modalità Precisa): timeout ampio quando serve la rete
        rc, tail = _run(cmd, env=env, on_pct=mono, timeout=max(900, secs * 8) if offline else max(3600, secs * 8))
        if rc == 0 and out_json.exists():
            return json.loads(out_json.read_text(encoding="utf-8"))
        log(f"Whisper fallito ({audio}, offline={offline}): rc={rc}\n{tail[-1500:]}")
        errors.append(_last_line(tail) or f"rc={rc}")
    msg = errors[-1]
    if not attempts[0] and re.search(r"connect|resolve|network|offline|timed? ?out|SSL|HTTP", msg, re.I):
        msg = ("modello Whisper non scaricato e nessuna connessione: collegati a internet una volta "
               "(o riesegui l'installazione). Dettaglio: " + msg)
    raise RuntimeError("Trascrizione (Whisper) non riuscita: " + msg)


def _good(words: list) -> int:
    return sum(1 for w in words if re.search(r"\w", str(w.get("word", ""))))


def prepare_for_whisper(src: Path, dst: Path, pad: float = PAD) -> Path:
    """Audio pensato per Whisper: mono 16 kHz, passa-alto (via rombo/808), volume normalizzato (adlib e
    strofe sussurrate non si perdono) e `pad` secondi di silenzio in testa e in coda. Se ffmpeg fallisce
    si usa l'audio originale (pad 0: il chiamante lo verifica con .exists())."""
    if dst.exists() and dst.stat().st_size > 1000:
        return dst
    ms = int(pad * 1000)
    af = f"highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=11,adelay={ms}:all=1,apad=pad_dur={pad}"
    tmp = dst.with_name(dst.stem + ".part.wav")
    rc, err = run_tool([FFMPEG, "-y", "-v", "error", "-i", str(src), "-af", af, "-ac", "1", "-ar", "16000",
                        "-c:a", "pcm_s16le", str(tmp)], timeout=600)
    if rc != 0 or not tmp.exists() or tmp.stat().st_size < 1000:
        tmp.unlink(missing_ok=True)
        log(f"Preparazione audio per Whisper non riuscita ({src}): {err.strip()[-300:]}")
        raise RuntimeError("preparazione audio non riuscita")
    tmp.replace(dst)
    return dst


def _whisper_clean(audio: Path, language: str, out_json: Path, on_pct, repo: str, prompt: str,
                   duration: float, vocab_text: str) -> tuple[dict, list, list]:
    """Whisper su audio preparato (con fallback sull'audio grezzo) + filtro anti-allucinazioni.
    Ritorna (risultato grezzo, parole pulite, rimozioni)."""
    opts = {"prompt": prompt, "hallucination_silence_threshold": 2.0}
    try:
        prepared = prepare_for_whisper(audio, audio.with_name(audio.stem + ".w16k.wav"))
        opts["pad"] = PAD
    except RuntimeError:
        prepared = audio
    res = whisper(prepared, language, out_json, on_pct, repo=repo, opts=opts)
    words, removed = tx.clean(res, duration, vocab_text)
    if removed:
        log(f"Filtro allucinazioni ({audio.name}): " + " | ".join(removed))
    return res, words, removed


def voice_activity(voc: Path, duration: float) -> list:
    """Intervalli (secondi del video) in cui la voce separata non è in silenzio. Si analizza la voce così com'è, non
    l'audio preparato per Whisper: loudnorm porta i residui del beat al volume della voce e l'intro sembrerebbe cantata.
    Un errore dà [] e non ferma la trascrizione."""
    try:
        # non run_tool: tiene solo gli ultimi 3000 caratteri e con molte pause si perderebbero le prime
        # (le righe di silencedetect escono a livello info: niente -v error)
        p = spawn([FFMPEG, "-hide_banner", "-nostats", "-protocol_whitelist", "file,pipe", "-i", str(voc),
                   "-af", "silencedetect=noise=-35dB:d=0.5", "-f", "null", "-"],
                  stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        try:
            err = p.communicate(timeout=600)[1].decode("utf-8", "replace")
        finally:
            finish(p)
        if p.returncode != 0:
            raise RuntimeError(err.strip()[-300:] or f"rc={p.returncode}")
        return tx.voice_spans(err, duration)
    except Exception as e:  # noqa
        log(f"Rilevamento della voce non riuscito ({voc}): {e}")
        return []


def transcribe(upload_id: str, language: str, progress: ProgressCb, lyrics: str = "",
               vocab: Optional[list] = None, quality: str = "fast") -> dict:
    """lyrics = testo da suggerire a Whisper (l'interfaccia non lo manda: SPEC §9); vocab = parole/nomi ricorrenti
    dell'utente; quality = "fast" | "precise". "voice" = intervalli con voce ([] senza voce separata)."""
    q = QUALITY.get(quality, QUALITY["fast"])
    src = source_path(upload_id)
    if src is None:
        raise RuntimeError("Video non trovato: ricaricalo")
    ext = ext_audio_path(upload_id)
    audio = ext or src
    d = audio_dir(audio)
    prompt = tx.build_prompt(language, lyrics, vocab or [])
    vocab_text = tx.vocab_line(vocab or [])
    key = hashlib.sha1(json.dumps([PIPELINE_VERSION, quality, prompt, d.name], ensure_ascii=False).encode()).hexdigest()[:10]
    cache_f = CACHE / f"{upload_id}_{language}_{key}.json"
    if cache_f.exists():
        try:
            data = json.loads(cache_f.read_text(encoding="utf-8"))
            progress("cache", 1.0)
            return data
        except Exception:
            cache_f.unlink(missing_ok=True)

    d.mkdir(parents=True, exist_ok=True)
    timings = {}
    warnings = []

    t0 = time.time()
    progress("Estrazione audio", 0.0)
    wav = d / "audio.wav"
    if not wav.exists():
        # la canzone separata parte con il video: oltre la fine del video non serve (e costerebbe minuti di analisi)
        secs = probe(src)["duration"] if ext else 0
        extract_wav(audio, wav, secs + 1 if secs > 0 else 0)
    duration = _audio_seconds(wav)
    timings["audio_s"] = round(time.time() - t0, 1)
    progress("Estrazione audio", 0.04)

    # Demucs (riusa le voci già separate se presenti)
    t0 = time.time()
    voc: Optional[Path] = d / "demucs" / q["demucs"] / "vocals.wav"
    device = None
    if voc.exists() and voc.stat().st_size > 1000:
        device = "cache"
    else:
        stage = "Separazione voce (Demucs" + (" precisa)" if quality == "precise" else ")")
        progress(stage, 0.04)
        best = [0.0]

        def dem(p):  # download dei pesi + separazione: barre sovrapposte, progresso monotono
            best[0] = max(best[0], p)
            progress(stage, 0.04 + 0.46 * best[0])
        voc, device, err = separate_vocals(wav, d / "demucs", dem, q["demucs"], q["demucs_x"])
        if voc is None:
            warnings.append("Separazione della voce non riuscita, trascritto l'audio originale (" + err + ")")
    timings["demucs_s"] = round(time.time() - t0, 1)

    # Whisper sulla voce separata E sul mix: si tiene la trascrizione più sicura e si riempiono i suoi buchi
    # con le parole sicure dell'altra (adlib coperti dal beat o tagliati da Demucs).
    t0 = time.time()
    tag = f"{language}_{quality}_{key}"
    voc_words = mix_words = None
    errors = []
    if voc is not None:
        progress("Trascrizione voce (Whisper)", 0.5)
        try:
            _, voc_words, _ = _whisper_clean(voc, language, d / f"whisper_{tag}.json",
                                             lambda p: progress("Trascrizione voce (Whisper)", 0.5 + 0.25 * p),
                                             q["whisper"], prompt, duration, vocab_text)
        except Exception as e:  # noqa
            log(f"Whisper sulla voce fallito: {e}")
            errors.append(str(e))
    base = 0.75 if voc is not None else 0.5
    stage = "Trascrizione mix (Whisper)" if voc is not None else "Trascrizione (Whisper)"
    progress(stage, base)
    try:
        _, mix_words, _ = _whisper_clean(wav, language, d / f"whisper_{tag}_mix.json",
                                         lambda p: progress(stage, base + (0.99 - base) * p),
                                         q["whisper"], prompt, duration, vocab_text)
    except Exception as e:  # noqa
        log(f"Whisper sul mix fallito: {e}")
        errors.append(str(e))
    if voc_words is None and mix_words is None:
        raise RuntimeError(errors[-1] if errors else "Trascrizione (Whisper) non riuscita")
    timings["whisper_s"] = round(time.time() - t0, 1)

    sv, sm = tx.score(voc_words or []), tx.score(mix_words or [])
    # a parità la voce separata vince (timestamp più precisi senza il beat)
    use_vocals = voc_words is not None and _good(voc_words) >= MIN_WORDS and sv * 1.15 >= sm
    primary, secondary = (voc_words, mix_words) if use_vocals else (mix_words, voc_words)
    words = tx.fill_gaps(primary or [], secondary or [])
    added = len(words) - len(primary or [])

    result = {
        "words": words,
        "voice": voice_activity(voc, duration) if voc is not None else [],
        "text": " ".join(w["word"] for w in words),
        "language": language,
        "vocalsSeparated": use_vocals,
        "demucsDevice": device,
        "quality": quality,
        "scores": {"vocals": round(sv, 2), "mix": round(sm, 2), "added": added},
        "timings": timings,
    }
    if warnings:
        result["warning"] = " · ".join(warnings)
    if _good(result["words"]) > 0:   # niente cache per i risultati vuoti: il prossimo tentativo riparte
        cache_f.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    progress("Fatto", 1.0)
    return result
