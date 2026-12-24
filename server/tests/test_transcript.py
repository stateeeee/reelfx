"""Test unitari di server/transcript.py (solo libreria standard).

Esecuzione: cd server && python3 -m unittest discover -s tests -v
"""
import os
import sys
import unittest

SERVER_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, SERVER_DIR)

import transcript  # noqa: E402
from transcript import PROMPT_MAX_CHARS, GENRE_HINT, BASE_VOCAB, build_prompt, clean, score, fill_gaps, norm, voice_spans  # noqa: E402


def w(word, start, end, prob=0.9):
    return {"word": word, "start": start, "end": end, "prob": prob}


def seg(text, words=None, no_speech_prob=0.0, avg_logprob=-0.2):
    return {"text": text, "words": words or [], "no_speech_prob": no_speech_prob, "avg_logprob": avg_logprob}


def prompt_words(prompt):
    """Parole del vocabolario del prompt (solo la testa, prima del punto finale)."""
    head = prompt.split(".")[0]
    head = head.split(":", 1)[1] if ":" in head else head
    return [x.strip() for x in head.split(",") if x.strip()]


class TestBuildPrompt(unittest.TestCase):

    def test_senza_lyrics_contiene_intestazione_genere(self):
        p = build_prompt("it")
        self.assertIn(GENRE_HINT["it"], p)

    def test_senza_lyrics_vocabolario_utente_prima_del_base(self):
        p = build_prompt("it", vocab=("zanzara", "bagarre"))
        self.assertLess(p.index("zanzara"), p.index("frate"))
        self.assertLess(p.index("bagarre"), p.index("frate"))
        self.assertLess(p.index("zanzara"), p.index("bagarre"))

    def test_niente_duplicati_case_e_accenti(self):
        p = build_prompt("it", vocab=("Café", "cafe", "CAFÉ", "Frate", "frate"))
        words = prompt_words(p)
        norms = [norm(x) for x in words]
        self.assertEqual(len(norms), len(set(norms)), f"duplicati nel prompt: {words}")
        self.assertEqual(sum(1 for x in norms if x == "cafe"), 1)
        self.assertEqual(sum(1 for x in norms if x == "frate"), 1)
        # Vince la prima grafia (dell'utente)
        self.assertIn("Café", words)
        self.assertNotIn("cafe", words)

    def test_con_lyrics_testo_utente_in_fondo(self):
        lyrics = "questa e la mia strofa numero uno"
        p = build_prompt("it", lyrics=lyrics, vocab=("zanzara",))
        self.assertTrue(p.endswith(lyrics), p)

    def test_lunghezza_massima_con_vocabolario_enorme(self):
        vocab = [f"parolaunica{i}" for i in range(5000)]
        p = build_prompt("it", vocab=vocab)
        self.assertLessEqual(len(p), PROMPT_MAX_CHARS)

    def test_lunghezza_massima_con_lyrics_lunghissimi(self):
        lyrics = ("ciao sono una strofa molto lunga " * 200)
        p = build_prompt("it", lyrics=lyrics, vocab=[f"parola{i}" for i in range(500)])
        self.assertLessEqual(len(p), PROMPT_MAX_CHARS)

    def test_lunghezza_massima_con_vocabolario_e_lyrics_enormi(self):
        lyrics = "x" * 3000
        p = build_prompt("en", lyrics=lyrics, vocab=[f"voce{i}" for i in range(3000)])
        self.assertLessEqual(len(p), PROMPT_MAX_CHARS)

    def test_lyrics_presenti_con_vocabolario_enorme(self):
        lyrics = "strofa uno con parole diverse"
        p = build_prompt("it", lyrics=lyrics, vocab=[f"parolaunica{i}" for i in range(5000)])
        self.assertIn(lyrics, p)
        self.assertTrue(p.endswith(lyrics), p[-80:])


class TestClean(unittest.TestCase):

    def test_rimuove_frasi_fantasma(self):
        res = {"segments": [
            seg("Sottotitoli creati dalla comunità Amara.org", [w("Sottotitoli", 0, 1)]),
            seg("Grazie per la visione", [w("Grazie", 2, 3)]),
        ]}
        kept, removed = clean(res)
        self.assertEqual(kept, [])
        self.assertEqual(len(removed), 2)
        self.assertTrue(all("fantasma" in r for r in removed))

    def test_rimuove_segmento_silenzio(self):
        res = {"segments": [seg("rumore", [w("rumore", 0, 1)], no_speech_prob=0.9, avg_logprob=-1.5)]}
        kept, removed = clean(res)
        self.assertEqual(kept, [])
        self.assertTrue(any("silenzio" in r for r in removed))

    def test_tiene_segmento_normale(self):
        res = {"segments": [seg("questa e una strofa", [w("questa", 0, 0.5), w("strofa", 0.6, 1.2)])]}
        kept, removed = clean(res)
        self.assertEqual([x["word"] for x in kept], ["questa", "strofa"])
        self.assertEqual(removed, [])

    def test_parole_oltre_durata_rimosse_e_end_tagliato(self):
        res = {"segments": [seg("ciao fuori bordo", [
            w("ciao", 0.0, 1.0),
            w("bordo", 9.5, 10.6),   # inizia prima della durata: resta, end tagliato a 10.0
            w("fuori", 10.5, 11.0),  # inizia oltre duration + 0.2: rimossa
        ])]}
        kept, _ = clean(res, duration=10.0)
        words = {x["word"]: x for x in kept}
        self.assertNotIn("fuori", words)
        self.assertIn("ciao", words)
        self.assertEqual(words["bordo"]["end"], 10.0)

    def test_rimuove_eco_del_prompt(self):
        res = {"segments": [seg("frate fra bro", [w("frate", 0, 0.3), w("fra", 0.3, 0.5), w("bro", 0.5, 0.8)])]}
        kept, removed = clean(res, vocab_text=transcript.vocab_line())
        self.assertEqual(kept, [])
        self.assertTrue(any("eco" in r for r in removed))

    def test_non_rimuove_lyrics_utente_con_vocabolario_enorme(self):
        # regressione: i lyrics dell'utente non devono mai essere scartati come eco del prompt
        lyrics = "questa strofa parla di cuore"
        vocab = [f"parolaunica{i}" for i in range(5000)]
        res = {"segments": [seg(lyrics, [w("questa", 0, 0.4), w("strofa", 0.4, 0.8)])]}
        kept, removed = clean(res, vocab_text=transcript.vocab_line(vocab))
        self.assertEqual([x["word"] for x in kept], ["questa", "strofa"], removed)

    def test_non_rimuove_frasi_dell_intestazione_del_genere(self):
        res = {"segments": [seg("di una canzone", [w("di", 0, 0.2), w("una", 0.2, 0.4), w("canzone", 0.4, 0.9)])]}
        kept, removed = clean(res, vocab_text=transcript.vocab_line())
        self.assertEqual(len(kept), 3, removed)

    def test_collassa_loop_di_otto_ripetizioni_veloci(self):
        words = [w("eh", i * 0.05, i * 0.05 + 0.05) for i in range(8)]
        kept, removed = clean({"segments": [seg("eh eh eh eh eh eh eh eh", words)]})
        self.assertEqual(len(kept), 2)
        self.assertTrue(any("loop" in r for r in removed))

    def test_non_collassa_otto_ripetizioni_normali(self):
        words = [w("eh", i * 0.3, i * 0.3 + 0.3) for i in range(8)]
        kept, removed = clean({"segments": [seg("eh eh eh eh eh eh eh eh", words)]})
        self.assertEqual(len(kept), 8)
        self.assertEqual(removed, [])

    def test_formato_vecchio_solo_parole(self):
        res = {"words": [w("ciao", 0, 0.5), w("mondo", 0.6, 1.0)]}
        kept, removed = clean(res)
        self.assertEqual([x["word"] for x in kept], ["ciao", "mondo"])
        self.assertEqual(removed, [])


class TestScore(unittest.TestCase):

    def test_somma_prob_ignora_punteggiatura(self):
        words = [w("ciao", 0, 1, 0.9), w(",", 1, 1.1, 0.8), w("!", 1.1, 1.2, 0.5), w("yo", 1.2, 1.5, 0.5)]
        self.assertAlmostEqual(score(words), 1.4)

    def test_lista_vuota(self):
        self.assertEqual(score([]), 0)


class TestFillGaps(unittest.TestCase):

    def setUp(self):
        self.primary = [w("a", 0, 1), w("b", 3.5, 4)]  # buco 1.0 -> 3.5 (2.5 s)

    def test_aggiunge_parola_sicura_nel_buco(self):
        sec = [w("adlib", 1.5, 1.9, 0.9)]
        out = fill_gaps(self.primary, sec)
        self.assertEqual([x["word"] for x in out], ["a", "adlib", "b"])

    def test_non_aggiunge_parole_con_prob_bassa(self):
        sec = [w("bassa", 1.5, 1.9, 0.3)]
        out = fill_gaps(self.primary, sec)
        self.assertEqual([x["word"] for x in out], ["a", "b"])

    def test_non_aggiunge_parole_che_si_sovrappongono(self):
        sec = [w("sovrap1", 0.5, 1.2, 0.95), w("sovrap2", 3.3, 3.8, 0.95)]
        out = fill_gaps(self.primary, sec)
        self.assertEqual([x["word"] for x in out], ["a", "b"])

    def test_primario_vuoto_restituisce_secondario(self):
        sec = [w("x", 0, 1, 0.1), w("y", 2, 3, 0.9)]
        out = fill_gaps([], sec)
        self.assertEqual([x["word"] for x in out], ["x", "y"])


def sil(*pairs):
    """Log di silencedetect: coppie (inizio, fine); fine None = silenzio fino alla fine senza silence_end."""
    out = ["Input #0, wav, from 'vocals.w16k.wav':"]
    for a, b in pairs:
        out.append(f"[silencedetect @ 0x55d5] silence_start: {a}")
        if b is not None:
            out.append(f"[silencedetect @ 0x55d5] silence_end: {b} | silence_duration: 1")
    return "\n".join(out)


class TestVoiceSpans(unittest.TestCase):
    def test_complemento_dei_silenzi(self):
        self.assertEqual(voice_spans(sil((2, 3), (5, 6)), 10), [[0.0, 2.0], [3.0, 5.0], [6.0, 10.0]])

    def test_silenzio_iniziale_e_start_leggermente_negativo(self):
        for start in ("0", "-0.00133333", "-2.26757e-05"):
            self.assertEqual(voice_spans(sil((start, 2.5)), 6), [[2.5, 6.0]], start)

    def test_start_senza_end(self):
        self.assertEqual(voice_spans(sil((4, None)), 10), [[0.0, 4.0]])

    def test_tutto_silenzio(self):
        self.assertEqual(voice_spans(sil((0, 10)), 10), [])
        self.assertEqual(voice_spans(sil((-0.001, None)), 10), [])

    def test_nessun_silenzio(self):
        self.assertEqual(voice_spans("", 7.12345), [[0.0, 7.123]])

    def test_oltre_la_durata(self):
        self.assertEqual(voice_spans(sil((9, 10)), 6), [[0.0, 6.0]])

    def test_arrotonda_e_scarta_i_brevi(self):
        self.assertEqual(voice_spans(sil((1.00049, 2), (2.1, 3.00051)), 5), [[0.0, 1.0], [3.001, 5.0]])


if __name__ == "__main__":
    unittest.main()
