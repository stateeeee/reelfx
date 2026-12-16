"""Trascrizione in un sottoprocesso (libera la RAM a fine lavoro).
Uso: whisper_worker.py <audio> <out.json> <lingua|auto> <repo> [opzioni.json]

opzioni.json (facoltativo): {"prompt": str, "pad": secondi di silenzio aggiunti in testa all'audio
(sottratti ai timestamp), "hallucination_silence_threshold": float}.
Il JSON di uscita contiene i segmenti con le metriche di Whisper (servono al filtro anti-allucinazioni
in transcript.py) e le parole con probabilità."""
import json
import sys


def main():
    audio, out, lang, repo = sys.argv[1:5]
    opts = {}
    if len(sys.argv) > 5:
        with open(sys.argv[5], encoding="utf-8") as f:
            opts = json.load(f)
    pad = float(opts.get("pad") or 0.0)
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
            txt = (w.get("word") or "").strip()
            if not txt:
                continue
            words.append({"word": txt, "start": round(max(0.0, float(w["start"]) - pad), 3),
                          "end": round(max(0.0, float(w["end"]) - pad), 3),
                          "prob": round(float(w.get("probability", 0.0)), 3)})
        segments.append({"text": (seg.get("text") or "").strip(),
                         "start": round(max(0.0, float(seg.get("start", 0.0)) - pad), 3),
                         "end": round(max(0.0, float(seg.get("end", 0.0)) - pad), 3),
                         "avg_logprob": float(seg.get("avg_logprob", 0.0)),
                         "no_speech_prob": float(seg.get("no_speech_prob", 0.0)),
                         "compression_ratio": float(seg.get("compression_ratio", 0.0)),
                         "words": words})
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"segments": segments,
                   "words": [w for s in segments for w in s["words"]],
                   "text": (res.get("text") or "").strip(),
                   "language": res.get("language") or lang}, f, ensure_ascii=False)


if __name__ == "__main__":
    main()
