"""Funzioni pure per migliorare la trascrizione di Whisper (testabili senza mlx).

- build_prompt: suggerimento iniziale per Whisper (genere, vocabolario dell'utente, testo scritto dall'utente);
- clean: filtro anti-allucinazioni (frasi fantasma note, segmenti di silenzio, eco del prompt, loop, parole fuori durata);
- score: confidenza complessiva di una trascrizione (per scegliere tra voce separata e mix);
- fill_gaps: integra nella trascrizione scelta le parole sicure dell'altra che cadono in un suo buco;
- voice_spans: intervalli con voce ricavati dal log di ffmpeg silencedetect."""
import re
import unicodedata

# Frasi che Whisper inventa sui silenzi/beat (dai sottotitoli dei video con cui è stato addestrato).
PHANTOMS = (
    "sottotitoli creati dalla comunita amara org", "sottotitoli a cura di", "sottotitoli e revisione",
    "a cura di qtss", "qtss", "amara org", "grazie per la visione", "grazie per l attenzione",
    "grazie a tutti per la visione", "iscriviti al canale", "iscrivetevi al canale",
    "ci vediamo al prossimo video", "thanks for watching", "thank you for watching", "subtitles by",
    "please subscribe", "like and subscribe", "transcription by", "sous titrage", "untertitel",
)

# Vocabolario di base del genere: orienta Whisper su grafia e slang (corto per non forzare parole inesistenti).
GENRE_HINT = {
    "it": "Testo di una canzone trap/rap italiana, con slang e parole inglesi:",
    "en": "Lyrics of a trap/rap song:",
    "auto": "Trap/rap song lyrics:",
}
BASE_VOCAB = ("frate", "fra", "bro", "zio", "flow", "drip", "cash", "money", "gang", "street",
              "baby", "skrrt", "yeah", "ehi", "ok")
PROMPT_MAX_CHARS = 700   # ~200 token: Whisper usa al massimo 223 token di prompt
SILENCE = re.compile(r"silence_(start|end):\s*(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)")


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", s)).strip()


def vocab_line(vocab=()) -> str:
    """Vocabolario per il prompt: parole dell'utente prima di quelle base, senza duplicati (maiuscole/accenti)."""
    seen, words = set(), []
    for w in list(vocab or ()) + list(BASE_VOCAB):
        w = re.sub(r"\s+", " ", str(w)).strip()[:40]
        if w and norm(w) and norm(w) not in seen:
            seen.add(norm(w))
            words.append(w)
    return ", ".join(words)


def build_prompt(language: str, lyrics: str = "", vocab=()) -> str:
    """Prompt iniziale: genere + vocabolario (utente prima del base) + testo dell'utente (modalità Start).
    Il testo dell'utente è la guida più forte: va in coda (Whisper tiene gli ultimi token se è troppo lungo)."""
    head = GENRE_HINT.get(language, GENRE_HINT["auto"]) + " " + vocab_line(vocab) + "."
    lyrics = re.sub(r"\s+", " ", str(lyrics or "")).strip()
    if not lyrics:
        return head[:PROMPT_MAX_CHARS]
    keep = min(len(lyrics), 500)   # il testo dell'utente ha la precedenza sul vocabolario
    head = head[:max(0, PROMPT_MAX_CHARS - 1 - keep)]
    return (head + " " + lyrics[:PROMPT_MAX_CHARS - len(head) - 1]).strip()


def _has_word(w) -> bool:
    return bool(re.search(r"\w", str(w.get("word", ""))))


def _is_phantom(text: str) -> bool:
    t = norm(text)
    return bool(t) and any(p in t for p in PHANTOMS)


def _is_prompt_echo(text: str, vocab_text: str) -> bool:
    """Segmento che ripete in fila 3+ parole del vocabolario del prompt (Whisper che "legge" il prompt).
    Si confronta solo con il vocabolario, mai con il testo dell'utente, che è giusto ritrovare."""
    t = norm(text).split()
    voc = norm(vocab_text).split()
    if len(t) < 3 or not voc:
        return False
    n = len(t)
    return any(voc[i:i + n] == t for i in range(len(voc) - n + 1))


def _collapse_loops(words: list, max_rep: int = 3) -> list:
    """Loop tipici delle allucinazioni: stesso n-gramma ripetuto molte volte di fila con parole schiacciate
    (< 0.12 s l'una). Le ripetizioni vere (ritornelli, "skrrt skrrt") hanno durate normali e restano."""
    out = list(words)
    for n in (1, 2, 3, 4):
        i = 0
        while i + n * (max_rep + 1) <= len(out):
            gram = [norm(w["word"]) for w in out[i:i + n]]
            j = i + n
            while j + n <= len(out) and [norm(w["word"]) for w in out[j:j + n]] == gram:
                j += n
            reps = (j - i) // n
            if reps > max_rep:
                run = out[i:j]
                avg = sum(max(0.0, w["end"] - w["start"]) for w in run) / len(run)
                if avg < 0.12:
                    out[i + n * 2:j] = []   # tiene le prime due ripetizioni
            i += 1
    return out


def clean(res: dict, duration: float = 0.0, vocab_text: str = "") -> tuple[list, list]:
    """Ritorna (parole pulite, motivi delle rimozioni). res = uscita di whisper_worker (segments o solo words);
    vocab_text = vocab_line(...) usato nel prompt."""
    segments = res.get("segments")
    if segments is None:   # vecchio formato: solo parole
        segments = [{"text": " ".join(str(w.get("word", "")) for w in res.get("words", [])),
                     "words": res.get("words", [])}]
    removed, words = [], []
    for s in segments:
        text = s.get("text") or " ".join(str(w.get("word", "")) for w in s.get("words", []))
        if _is_phantom(text):
            removed.append(f"frase fantasma: {text[:60]}")
            continue
        if s.get("no_speech_prob", 0.0) > 0.6 and s.get("avg_logprob", 0.0) < -1.0:
            removed.append(f"silenzio: {text[:60]}")
            continue
        if _is_prompt_echo(text, vocab_text):
            removed.append(f"eco del prompt: {text[:60]}")
            continue
        words.extend(dict(w) for w in s.get("words", []))
    kept = []
    for w in words:
        if duration and w["start"] >= duration + 0.2:
            continue
        if duration:
            w["end"] = min(w["end"], duration)
        if w["end"] <= w["start"] and w.get("prob", 1.0) < 0.3:
            continue
        if w.get("prob", 1.0) < 0.05 and _has_word(w):
            continue
        kept.append(w)
    before = len(kept)
    kept = _collapse_loops(kept)
    if len(kept) < before:
        removed.append(f"loop: {before - len(kept)} parole")
    return kept, removed


def score(words: list) -> float:
    """Somma delle probabilità delle parole vere: premia trascrizioni complete E sicure."""
    return sum(float(w.get("prob", 0.5)) for w in words if _has_word(w))


def fill_gaps(primary: list, secondary: list, min_prob: float = 0.6, min_gap: float = 0.8) -> list:
    """Aggiunge a primary le parole di secondary con prob >= min_prob che cadono interamente in un buco
    di primary lungo almeno min_gap secondi (es. adlib persi nella voce separata ma chiari nel mix)."""
    if not primary:
        return list(secondary)
    prim = sorted(primary, key=lambda w: w["start"])
    gaps = [(-1e9, prim[0]["start"])] + [(a["end"], b["start"]) for a, b in zip(prim, prim[1:])] + [(prim[-1]["end"], 1e9)]
    gaps = [(a, b) for a, b in gaps if b - a >= min_gap]
    extra = [w for w in secondary if _has_word(w) and w.get("prob", 0) >= min_prob
             and any(a + 0.05 <= w["start"] and w["end"] <= b - 0.05 for a, b in gaps)]
    return sorted(prim + [dict(w) for w in extra], key=lambda w: w["start"])


def voice_spans(log: str, total: float, min_len: float = 0.15) -> list:
    """Intervalli [inizio, fine] con voce = complemento dei silenzi riportati da silencedetect.
    Un silence_start senza silence_end è silenzio fino alla fine; gli intervalli più corti di min_len si scartano."""
    silences, start = [], None
    for kind, value in SILENCE.findall(log or ""):
        t = float(value)
        if kind == "start":
            start = t
        elif start is not None:
            silences.append((start, t))
            start = None
    if start is not None:
        silences.append((start, total))
    spans, cursor = [], 0.0
    for a, b in silences + [(total, total)]:
        end = min(a, total)
        if end - cursor >= min_len:
            spans.append([round(cursor, 3), round(end, 3)])
        cursor = max(cursor, b)
    return spans
