"""Export MP4: video sorgente (cover) + overlay PNG (alpha) + audio originale, alla massima qualità compatibile.

H.264 High 4:2:0 a CRF molto basso (visivamente lossless) con preset lento: il vero H.264 lossless (qp 0) usa il
profilo High 4:4:4 Predictive, che QuickTime, Instagram e i telefoni non riproducono. Scalatura lanczos, overlay
composto in RGB (niente sbavature di colore sul testo) e una sola conversione finale in YUV BT.709. L'audio AAC
viene copiato senza ricodifica; gli altri formati, e la canzone separata da spostare, diventano AAC 320 kb/s.
"""
import math
import os
import re
import shutil
import subprocess
import threading
import time
import unicodedata
from pathlib import Path

import common
from common import EXPORTS, FFMPEG, OUT_DIR, ffprobe, log, probe_audio, ratio, video_stream
from pipeline import ext_audio_path, offset_filter, source_path

FRAME_RE = re.compile(r"f_([0-9]{1,7})\.png")
VIDEO_CRF = "4"            # 0 = lossless matematico (non riproducibile ovunque); 4 = indistinguibile dalla sorgente
VIDEO_PRESET = "slow"
SCALE_FLAGS = "lanczos+accurate_rnd+full_chroma_int"
FADE = 0.01                # secondi: passaggio tra audio del video e canzone (di netto si sentirebbe uno scatto)
STALL = 600                # secondi senza alcun avanzamento dopo i quali ffmpeg si considera bloccato


def safe_name(s: str) -> str:
    """Nome di file valido su Mac e Windows, accenti compresi (max 150 byte: il limite dei dischi è 255 con il resto)."""
    s = re.sub(r"[^\w\-. ]+", "_", unicodedata.normalize("NFC", s), flags=re.UNICODE)
    s = s.encode("utf-8")[:150].decode("utf-8", "ignore").strip(" ._")
    return s or "video"


def audio_stream(path: Path) -> dict:
    """Prima traccia audio del file ({} se manca o se ffprobe fallisce)."""
    try:
        return next((s for s in ffprobe(path).get("streams", []) if s.get("codec_type") == "audio"), {})
    except (OSError, ValueError, RuntimeError):
        return {}


def audio_codec(path: Path) -> str | None:
    """Codec della prima traccia audio (es. "aac"), None se manca."""
    return audio_stream(path).get("codec_name")


# ---------------------------------------------------------------- colori della sorgente
def _hdr_to_sdr(transfer: str, rgb: tuple) -> tuple:
    """Un colore HDR (HLG o PQ, BT.2020, 0..1) come si vede su uno schermo normale, uguale all'anteprima: la curva è
    quella di Chrome (SMPTE ST 2094-50, "reference white": bianco a 203 nit, picco 1000), poi BT.709."""
    if transfer == "smpte2084":   # PQ -> nit
        def lin(v):
            p = max(0.0, v) ** (1 / 78.84375)
            return 10000 * (max(p - 0.8359375, 0) / (18.8515625 - 18.6875 * p)) ** (1 / 0.1593017578125)
        nits = [lin(v) for v in rgb]
    else:   # HLG -> luce di scena -> nit (OOTF con gamma 1.2, picco 1000)
        def lin(v):
            return v * v / 3 if v <= 0.5 else (math.exp((v - 0.55991073) / 0.17883277) + 0.28466892) / 12
        r, g, b = (lin(max(0.0, v)) for v in rgb)
        ys = max(1e-6, 0.2627 * r + 0.678 * g + 0.0593 * b)
        nits = [1000 * ys ** 0.2 * c for c in (r, g, b)]
    x = [n / 203 for n in nits]
    m = max(max(x), 1e-6)
    if m <= 1:   # fino al bianco: metà luce
        y = 0.5 * m
    else:        # alte luci: curva di Bézier dal bianco (1, 0.5) al picco (1000/203, 1), poi bianco pieno
        t = min(1.0, (math.sqrt(1.3 ** 2 + 4 * 2.6261 * (m - 1)) - 1.3) / (2 * 2.6261))
        y = 0.5 + 0.65 * t - 0.15 * t * t
    r, g, b = (c * y / m for c in x)
    out = (1.660491 * r - 0.587641 * g - 0.072850 * b,
           -0.124550 * r + 1.132900 * g - 0.008349 * b,
           -0.018151 * r - 0.100579 * g + 1.118730 * b)
    # curva sRGB: browser, telefoni e Instagram mostrano così i valori di un video BT.709
    return tuple(12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055 for c in (min(1.0, max(0.0, c)) for c in out))


def write_hdr_lut(path: Path, transfer: str, n: int = 33) -> None:
    """LUT 3D per ffmpeg (lut3d è sempre incluso, mentre zscale manca in molte versioni). Il rosso varia più veloce."""
    st = [i / (n - 1) for i in range(n)]
    rows = (" ".join(f"{c:.6f}" for c in _hdr_to_sdr(transfer, (r, g, b))) for b in st for g in st for r in st)
    path.write_text(f"LUT_3D_SIZE {n}\n" + "\n".join(rows) + "\n", encoding="ascii")


def source_filters(v: dict, folder: Path) -> tuple[str, str]:
    """(filtri da anteporre, opzione di scale) per le sorgenti fuori standard; ("", "") per un normale video SDR.
    - pixel non quadrati: prima si allargano, altrimenti il video verrebbe schiacciato;
    - HDR del telefono (HLG/PQ): convertito in SDR, altrimenti i colori verrebbero slavati;
    - HD senza indicazione della matrice colore: BT.709, come fa il browser nell'anteprima (ffmpeg userebbe BT.601)."""
    pre, opt = "", ""
    if abs(ratio(v.get("sample_aspect_ratio"), 1.0) - 1) > 0.001:
        pre += f"scale=trunc(iw*sar/2)*2:ih:flags={SCALE_FLAGS},setsar=1,"
    if v.get("color_transfer") in ("arib-std-b67", "smpte2084"):
        write_hdr_lut(folder / "hdr.cube", v["color_transfer"])
        pre += (f"scale=in_color_matrix=bt2020:flags={SCALE_FLAGS},format=gbrp10le,lut3d=file=hdr.cube:interp=tetrahedral,"
                "sidedata=mode=delete,")   # via i metadati HDR: il risultato è SDR
    elif v.get("color_space") in (None, "", "unknown") and int(v.get("height") or 0) >= 720 and v.get("codec_name") != "vp9":
        opt = ":in_color_matrix=bt709"
    return pre, opt


def build_filter(W: int, H: int, fps: float, video_opacity: float = 100.0, pre: str = "", scale_opt: str = "") -> str:
    """Filtergraph: video "cover" W×H (lanczos) → opacità sul nero → overlay RGBA in RGB → YUV 4:2:0 BT.709."""
    fps_s = f"{fps:.6f}"
    a = max(0.0, min(1.0, float(video_opacity) / 100.0))
    bg = (f"[0:V:0]{pre}scale={W}:{H}:force_original_aspect_ratio=increase:flags={SCALE_FLAGS}{scale_opt},crop={W}:{H},"
          f"setsar=1,fps={fps_s},format=gbrp")
    if a < 1.0:
        bg += f",colorchannelmixer=rr={a:.4f}:gg={a:.4f}:bb={a:.4f}"   # video su fondo nero con opacità a
    return (bg + "[bg];"
            "[1:v]format=rgba[ov];"
            "[bg][ov]overlay=0:0:format=gbrp:eof_action=pass:repeatlast=0,"
            f"scale=out_color_matrix=bt709:out_range=tv:flags={SCALE_FLAGS},"
            # ffmpeg 8 scrive nell'MP4 i dati colore dei fotogrammi, non le opzioni: una sorgente HDR resterebbe "HDR"
            "setparams=color_primaries=bt709:color_trc=bt709,format=yuv420p[v]")


def song_filter(src: Path, song: Path, offset: float, keep: bool, dur: float) -> str:
    """Filtri per la traccia separata (ingresso 2), che parte a offset secondi del video; "" = va presa così com'è.
    keep = dove la canzone non c'è (sigla, coda) resta l'audio del video, come nell'anteprima."""
    shift = offset_filter(offset)
    own = audio_stream(src) if keep else {}
    end = offset + (probe_audio(song)["duration"] or math.inf)
    if end <= 0:   # canzone già finita: resta l'audio del video, o il silenzio
        return "[0:a:0]aresample=48000:async=1:first_pts=0[a]" if own else "anullsrc=r=48000:cl=stereo[a]"
    if not own or (offset <= 0 and end >= dur):   # non c'è altro da sentire
        return f"[2:a:0]{shift}[a]" if shift else ""

    def stereo(s: dict) -> str:   # il mono va sui due canali a volume pieno, come nel browser (aformat lo abbassa di 3 dB)
        return "pan=stereo|c0=c0|c1=c0" if s.get("channels") == 1 else "aformat=channel_layouts=stereo"
    gain = f"clip(({max(0.0, offset):.4f}-t)/{FADE},0,1)" + (f"+clip((t-{end:.4f})/{FADE},0,1)" if end < math.inf else "")
    return (f"[0:a:0]aresample=48000:async=1:first_pts=0,{stereo(own)},asetnsamples=64,volume='{gain}':eval=frame[own];"
            f"[2:a:0]{shift or 'anull'},aresample=48000,{stereo(audio_stream(song))}[song];"
            "[own][song]amix=normalize=0[a]")


def encode_args(copy_audio: bool) -> list[str]:
    v = ["-c:v", "libx264", "-preset", VIDEO_PRESET, "-crf", VIDEO_CRF, "-profile:v", "high", "-pix_fmt", "yuv420p",
         "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv"]
    a = ["-c:a", "copy"] if copy_audio else ["-c:a", "aac", "-b:a", "320k"]
    return v + a + ["-movflags", "+faststart"]


# ---------------------------------------------------------------- export
def frames_dir(job: str) -> Path:
    return EXPORTS / job / "frames"


def run_export(job: str, params: dict, orig_name: str, progress, expected: int | None = None) -> dict:
    """Ritorna {path, folder: cartella mostrata all'utente, warning}."""
    try:
        return _run_export(job, params, orig_name, progress, expected)
    finally:
        shutil.rmtree(EXPORTS / job, ignore_errors=True)   # frame temporanei, anche in caso di errore


def _first_frame(fdir: Path, expected: int | None) -> int:
    """Numero del primo frame. I frame devono esserci tutti: un buco sposterebbe i sottotitoli rispetto al video."""
    idx = sorted(int(m.group(1)) for p in fdir.glob("f_*.png") if (m := FRAME_RE.fullmatch(p.name)))
    if not idx:
        raise RuntimeError("Nessun frame dei sottotitoli ricevuto")
    if idx[-1] - idx[0] + 1 != len(idx) or (expected is not None and expected != len(idx)):
        raise RuntimeError("Alcuni frame dei sottotitoli non sono arrivati: riprova l'export")
    return idx[0]


def _encode(cmd: list, folder: Path, total: float, progress) -> None:
    """Esegue ffmpeg in folder seguendo l'avanzamento; lo ferma se resta bloccato."""
    beat = [0, None]   # [secondi senza avanzamento, ultima posizione]; contati uno a uno: il computer in stop non vale
    errlog = folder / "ffmpeg.log"    # su file: un errore molto lungo riempirebbe una pipe e bloccherebbe tutto
    with open(errlog, "wb") as err:
        proc = common.spawn(cmd, cwd=folder, stdout=subprocess.PIPE, stderr=err)
        stuck = threading.Event()

        def watch():
            while proc.poll() is None:
                if beat[0] > STALL:
                    stuck.set()
                    proc.kill()
                    return
                time.sleep(1)
                beat[0] += 1
        threading.Thread(target=watch, daemon=True).start()
        try:
            for line in proc.stdout:
                key, _, val = line.decode("ascii", "replace").strip().partition("=")
                if key == "total_size" and val != beat[1]:
                    beat[:] = [0, val]
                elif key == "frame" and val.isdigit():
                    progress("Codifica MP4", min(0.99, int(val) / total))
            proc.wait()
        finally:
            proc.stdout.close()
            common.finish(proc)
    if stuck.is_set():
        raise RuntimeError("ffmpeg si è bloccato: riprova l'export")
    if proc.returncode != 0:
        msg = errlog.read_text(encoding="utf-8", errors="replace").strip()
        log(f"ffmpeg (export) rc={proc.returncode}\n{msg[-3000:]}")
        if "No space left" in msg:
            raise RuntimeError("Spazio su disco esaurito: libera qualche GB e riprova.")
        raise RuntimeError("codifica non riuscita (ffmpeg): " + (msg.splitlines() or ["errore sconosciuto"])[-1][-300:])


def _free(folder: Path, name: str) -> Path:
    """Primo nome libero nella cartella: nome.mp4, nome_2.mp4, …"""
    out, k = folder / f"{name}.mp4", 2
    while out.exists():
        out, k = folder / f"{name}_{k}.mp4", k + 1
    return out


def _publish(tmp: Path, name: str) -> tuple[Path, str, str | None]:
    """Sposta l'MP4 finito nella cartella dei video, senza sovrascrivere quelli già esportati. Se la cartella non è
    scrivibile il lavoro non si perde: resta scaricabile dall'app. Ritorna (percorso, cartella mostrata, avviso)."""
    try:
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        out = _free(OUT_DIR, name)
        try:
            os.replace(tmp, out)
        except OSError:   # cartella su un altro disco: copia completa, poi rinomina
            part = out.with_name(out.name + ".part")
            try:
                shutil.copyfile(tmp, part)
                os.replace(part, out)
            finally:
                part.unlink(missing_ok=True)
        return out, common.OUT_LABEL, None
    except OSError as e:
        log(f"Impossibile salvare in {OUT_DIR}: {e}")
        out = _free(EXPORTS, name)
        os.replace(tmp, out)
        return out, "", f"Non riesco a salvare in {common.OUT_LABEL} ({common.explain(e)}): scarica il video con il pulsante qui sotto."


def _run_export(job: str, params: dict, orig_name: str, progress, expected: int | None) -> dict:
    W, H = int(params["width"]), int(params["height"])
    fps, dur = float(params["fps"]), float(params["duration"])
    begin = float(params.get("start") or 0)   # solo una parte del video: tutto il resto si misura da qui
    src = source_path(params["id"])
    if src is None:
        raise RuntimeError("Video non trovato: ricaricalo")
    folder = EXPORTS / job
    first = _first_frame(frames_dir(job), expected)
    song = ext_audio_path(params["id"])   # canzone separata: sostituisce l'audio del video
    mix = song_filter(src, song, params.get("audioOffset", 0.0) - begin, params.get("videoAudio", False), dur) if song else ""
    pre, opt = source_filters(video_stream(ffprobe(src)) or {}, folder)
    tmp = folder / "out.mp4"
    cmd = [FFMPEG, "-y", "-v", "error", "-nostats", "-progress", "pipe:1",
           *(["-ss", f"{max(0.0, begin - 0.001):.6f}"] if begin else []),   # 1 ms prima: l'arrotondamento non salta un fotogramma
           "-protocol_whitelist", "file,pipe", "-i", str(src),
           "-framerate", f"{fps:.6f}", "-start_number", str(first), "-i", os.path.join("frames", "f_%d.png")]
    if song:
        cmd += ["-protocol_whitelist", "file,pipe", "-i", str(song)]
    cmd += ["-filter_complex", ";".join(filter(None, (build_filter(W, H, fps, params.get("videoOpacity", 100), pre, opt), mix))),
            "-map", "[v]", "-map", "[a]" if mix else "2:a:0" if song else "0:a:0?", "-t", f"{dur:.4f}",
            # tagliando l'inizio l'audio non si può copiare: i pacchetti AAC non cadono sul punto esatto
            *encode_args(not mix and not begin and audio_codec(song or src) == "aac"), str(tmp)]
    _encode(cmd, folder, max(1.0, dur * fps), progress)
    if not tmp.exists():
        raise RuntimeError("codifica non riuscita (ffmpeg): file non creato")
    name = f"{safe_name(Path(orig_name).stem)}_reel_{W}x{H}"
    if params.get("saveAs"):   # lo salva il browser dove ha scelto l'utente, poi elimina questa copia
        out, label, warning = _free(EXPORTS, name), "", None
        os.replace(tmp, out)
    else:
        out, label, warning = _publish(tmp, name)
    progress("Fatto", 1.0)
    return {"path": str(out), "folder": label, "warning": warning}
