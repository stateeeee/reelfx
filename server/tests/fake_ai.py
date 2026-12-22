"""Finto interprete Python per Demucs e Whisper (test del server e test nel browser).

Si usa come REELFX_PY tramite uno script: #!/bin/sh  exec <python> fake_ai.py "$@"
Se esiste il file indicato da FAKE_AI_SLOW scrive il proprio PID in <file>.pid e resta fermo 60 s.
"""
import json
import os
import shutil
import sys
import time
import wave
from pathlib import Path

FRASE = "sto contando i soldi non mi fermo più questa notte è nostra"


def _lento():
    flag = os.environ.get("FAKE_AI_SLOW")
    if flag and os.path.exists(flag):
        tmp = flag + ".pid.tmp"
        Path(tmp).write_text(str(os.getpid()))
        os.replace(tmp, flag + ".pid")   # chi legge non trova mai un file a metà
        time.sleep(60)


def demucs(args):
    model, out, audio = args[args.index("-n") + 1], Path(args[args.index("-o") + 1]), Path(args[-1])
    _lento()
    for pct in (0, 50, 100):
        sys.stderr.write(f"{pct}%|#####     |\r")
        sys.stderr.flush()
    (out / model).mkdir(parents=True, exist_ok=True)
    shutil.copyfile(audio, out / model / "vocals.wav")


def whisper(args):
    audio, out, lingua = args[0], args[1], args[2]
    opts = json.loads(Path(args[4]).read_text(encoding="utf-8")) if len(args) > 4 else {}
    _lento()
    with wave.open(audio, "rb") as w:
        durata = w.getnframes() / w.getframerate()
    utile = max(0.1, durata - 2 * float(opts.get("pad") or 0))
    testi = FRASE.split() + [f"durata{round(utile * 10)}"]
    passo = utile / len(testi)
    words = [{"word": t, "join": False, "start": round(i * passo, 3), "end": round((i + 0.9) * passo, 3), "prob": 0.9}
             for i, t in enumerate(testi)]
    seg = {"text": " ".join(testi), "start": 0.0, "end": round(utile, 3), "avg_logprob": -0.2,
           "no_speech_prob": 0.01, "compression_ratio": 1.2, "words": words}
    Path(out).write_text(json.dumps({"segments": [seg], "words": words, "text": seg["text"],
                                     "language": "it" if lingua == "auto" else lingua}, ensure_ascii=False),
                         encoding="utf-8")


def main():
    args = sys.argv[1:]
    if args[:2] == ["-m", "demucs.separate"] and "-n" in args and "-o" in args:
        demucs(args[2:])
    elif len(args) >= 5 and Path(args[0]).name == "whisper_worker.py":
        whisper(args[1:])
    else:
        print("fake_ai: uso non previsto: " + " ".join(args), file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main()
