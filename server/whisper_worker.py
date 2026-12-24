"""Trascrizione in un sottoprocesso (libera la RAM a fine lavoro).
Uso: whisper_worker.py <audio> <out.json> <lingua|auto> <repo> [opzioni.json]

opzioni.json (facoltativo): {"prompt": str, "pad": secondi di silenzio aggiunti in testa all'audio
(sottratti ai timestamp), "hallucination_silence_threshold": float}.
Il JSON di uscita contiene i segmenti con le metriche di Whisper (servono al filtro anti-allucinazioni
in transcript.py) e le parole con probabilità."""
import json
import os
import sys


def _write(out, res):
    """Scrive il risultato: il file compare solo quando è completo (per la pipeline vuol dire "fatto")."""
    tmp = out + ".part"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False)
    os.replace(tmp, out)


def _joins(raw, words):
    """True se la parola continua la precedente (Whisper separa le parole con uno spazio iniziale)."""
    return bool(words) and not raw[:1].isspace()


def main():
    audio, out, lang, repo = sys.argv[1:5]
    opts = {}
    if len(sys.argv) > 5:
        with open(sys.argv[5], encoding="utf-8") as f:
            opts = json.load(f)
    pad = float(opts.get("pad") or 0.0)
    if sys.platform == "win32":
        return main_win(audio, out, lang, repo, opts, pad)
    import mlx_whisper
    kw = dict(path_or_hf_repo=repo, word_timestamps=True, verbose=False,
              condition_on_previous_text=False)
    if lang and lang != "auto":
        kw["language"] = lang
    if opts.get("prompt"):
        kw["initial_prompt"] = opts["prompt"]
    if opts.get("hallucination_silence_threshold"):
        kw["hallucination_silence_threshold"] = float(opts["hallucination_silence_threshold"])
    res = mlx_whisper.transcribe(audio, **kw)
    segments = []
    for seg in res.get("segments", []):
        words = []
        for w in seg.get("words", []) or []:
            raw = w.get("word") or ""
            txt = raw.strip()
            if not txt:
                continue
            words.append({"word": txt, "join": _joins(raw, words), "start": round(max(0.0, float(w["start"]) - pad), 3),
                          "end": round(max(0.0, float(w["end"]) - pad), 3),
                          "prob": round(float(w.get("probability", 0.0)), 3)})
        segments.append({"text": (seg.get("text") or "").strip(),
                         "start": round(max(0.0, float(seg.get("start", 0.0)) - pad), 3),
                         "end": round(max(0.0, float(seg.get("end", 0.0)) - pad), 3),
                         "avg_logprob": float(seg.get("avg_logprob", 0.0)),
                         "no_speech_prob": float(seg.get("no_speech_prob", 0.0)),
                         "compression_ratio": float(seg.get("compression_ratio", 0.0)),
                         "words": words})
    _write(out, {"segments": segments,
                 "words": [w for s in segments for w in s["words"]],
                 "text": (res.get("text") or "").strip(),
                 "language": res.get("language") or lang})


def load_audio(path):
    """Campioni mono 16 kHz letti con ffmpeg. Non si passa il percorso a faster-whisper: lo aprirebbe con PyAV, e una
    versione di PyAV incompatibile (dalla 19: "unexpected keyword argument 'metadata_errors'") fa fallire ogni analisi."""
    import shutil
    import subprocess
    import numpy as np
    r = subprocess.run([shutil.which("ffmpeg") or "ffmpeg", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", str(path),
                        "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], capture_output=True, stdin=subprocess.DEVNULL)
    if r.returncode != 0 or not r.stdout:
        raise RuntimeError("audio non leggibile (ffmpeg): " + r.stderr.decode("utf-8", "replace").strip()[-300:])
    return np.frombuffer(r.stdout, dtype="<i2").astype(np.float32) / 32768.0


def main_win(audio, out, lang, repo, opts, pad):
    """Windows: faster-whisper (CTranslate2). Stesso JSON di uscita della versione mlx."""
    from faster_whisper import WhisperModel
    samples = load_audio(audio)
    try:
        import ctranslate2
        gpu = ctranslate2.get_cuda_device_count() > 0
    except Exception:
        gpu = False
    kw = dict(word_timestamps=True, condition_on_previous_text=False)
    if lang and lang != "auto":
        kw["language"] = lang
    if opts.get("prompt"):
        kw["initial_prompt"] = opts["prompt"]
    if opts.get("hallucination_silence_threshold"):
        kw["hallucination_silence_threshold"] = float(opts["hallucination_silence_threshold"])

    def run(device, ctype):
        model = WhisperModel(repo, device=device, compute_type=ctype)
        gen, info = model.transcribe(samples, **kw)
        total = max(float(getattr(info, "duration", 0) or 0), 1.0)
        segs = []
        for seg in gen:   # il generatore trascrive man mano: da qui la percentuale
            segs.append(seg)
            sys.stderr.write(f"{min(99, int(100 * float(seg.end) / total))}%|\r")
            sys.stderr.flush()
        return segs, info

    try:
        segs, info = run("cuda", "float16") if gpu else run("cpu", "int8")
    except Exception:
        if not gpu:
            raise
        segs, info = run("cpu", "int8")   # GPU senza librerie CUDA: ripiega sulla CPU
    segments = []
    for seg in segs:
        words = []
        for w in seg.words or []:
            raw = w.word or ""
            txt = raw.strip()
            if not txt:
                continue
            words.append({"word": txt, "join": _joins(raw, words), "start": round(max(0.0, float(w.start) - pad), 3),
                          "end": round(max(0.0, float(w.end) - pad), 3),
                          "prob": round(float(w.probability), 3)})
        segments.append({"text": (seg.text or "").strip(),
                         "start": round(max(0.0, float(seg.start) - pad), 3),
                         "end": round(max(0.0, float(seg.end) - pad), 3),
                         "avg_logprob": float(seg.avg_logprob),
                         "no_speech_prob": float(seg.no_speech_prob),
                         "compression_ratio": float(seg.compression_ratio),
                         "words": words})
    _write(out, {"segments": segments,
                 "words": [w for s in segments for w in s["words"]],
                 "text": " ".join(s["text"] for s in segments).strip(),
                 "language": getattr(info, "language", None) or lang})
    os._exit(0)   # senza smontare CTranslate2/CUDA, che su Windows a volte non finisce più


if __name__ == "__main__":
    main()
