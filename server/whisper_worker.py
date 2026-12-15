"""Trascrizione in un sottoprocesso (libera la RAM a fine lavoro).
Uso: whisper_worker.py <audio> <out.json> <lingua|auto> <repo>"""
import json
import sys


def main():
    audio, out, lang, repo = sys.argv[1:5]
    import mlx_whisper
    kw = dict(path_or_hf_repo=repo, word_timestamps=True, verbose=False,
              condition_on_previous_text=False)
    if lang and lang != "auto":
        kw["language"] = lang
    res = mlx_whisper.transcribe(audio, **kw)
    words = []
    for seg in res.get("segments", []):
        for w in seg.get("words", []) or []:
            txt = (w.get("word") or "").strip()
            if not txt:
                continue
            words.append({"word": txt, "start": round(float(w["start"]), 3),
                          "end": round(float(w["end"]), 3),
                          "prob": round(float(w.get("probability", 0.0)), 3)})
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"words": words, "text": (res.get("text") or "").strip(),
                   "language": res.get("language") or lang}, f, ensure_ascii=False)


if __name__ == "__main__":
    main()
