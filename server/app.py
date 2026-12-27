"""Server locale ReelFX: statico (web/) + API /api/*  — porta 8765."""
import atexit
import contextlib
import importlib.util
import math
import mimetypes
import os
import queue
import re
import shutil
import socket
import sys
import threading
import time
import traceback
import uuid
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.datastructures import Headers, MutableHeaders
from starlette.requests import ClientDisconnect

import common
from common import CACHE, EXPORTS, PORT, ROOT, UPLOADS, probe, probe_audio
import export as export_mod
import pipeline

# Windows prende i tipi dal registro di sistema: se lì .js risulta "text/plain" il browser rifiuta i moduli
for _ext, _type in {".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html",
                    ".json": "application/json", ".gif": "image/gif", ".png": "image/png", ".svg": "image/svg+xml",
                    ".ttf": "font/ttf", ".otf": "font/otf", ".woff2": "font/woff2", ".wasm": "application/wasm"}.items():
    mimetypes.add_type(_type, _ext)

MB, GB = 1024 ** 2, 1024 ** 3
MAX_UPLOAD = 4 * GB
MAX_AUDIO = 1 * GB           # traccia audio esterna
SPARE = 200 * MB             # spazio da lasciare libero sul disco dopo un caricamento
EXPORT_FREE = 500 * MB       # spazio minimo per iniziare un export (frame + MP4)
ALLOWED_HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
ALLOWED_ORIGINS = {f"http://{h}" for h in ALLOWED_HOSTS}
HEADERS = {
    "Content-Security-Policy": "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; "
                               "style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' blob:; "
                               "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
}


class LocalOnly:
    """Risponde solo all'app: blocca DNS rebinding (Host) e richieste di altri siti aperti nel browser
    (Origin/Sec-Fetch-Site), e aggiunge le intestazioni di sicurezza a ogni risposta."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def send_secure(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update(HEADERS)
            await send(message)

        h = Headers(scope=scope)
        origin, site = h.get("origin"), h.get("sec-fetch-site")
        app = self.app
        if h.get("host") not in ALLOWED_HOSTS:
            app = JSONResponse({"detail": "host non consentito"}, status_code=403)
        elif scope["method"] not in ("GET", "HEAD") or scope["path"].startswith("/api/"):
            if (origin is not None and origin not in ALLOWED_ORIGINS) or site not in (None, "same-origin", "none"):
                app = JSONResponse({"detail": "origine non consentita"}, status_code=403)
        await app(scope, receive, send_secure)


@contextlib.asynccontextmanager
async def _lifespan(_app):
    yield
    common.shutdown()   # niente ffmpeg/Demucs/Whisper orfani quando l'app si chiude


app = FastAPI(title="ReelFX", lifespan=_lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(LocalOnly)
atexit.register(common.shutdown)


@app.exception_handler(OSError)
async def _os_error(_request: Request, e: OSError):
    common.log("Errore di sistema:\n" + "".join(traceback.format_exception(e)))
    msg = common.explain(e)
    return JSONResponse({"detail": msg}, status_code=507 if msg.startswith("Spazio su disco") else 500)


@app.exception_handler(RequestValidationError)
async def _bad_request(_request: Request, _e: RequestValidationError):
    return JSONResponse({"detail": "Richiesta non valida"}, status_code=422)


# ---------------------------------------------------------------- job manager
JOBS: dict[str, dict] = {}
JOBS_LOCK = threading.Lock()
QUEUE: "queue.Queue[tuple[str, callable]]" = queue.Queue()
RECEIVING: set[str] = set()   # caricamenti in arrivo


def _new_job(kind: str, upload: str, **extra) -> str:
    jid = uuid.uuid4().hex[:12]
    with JOBS_LOCK:
        JOBS[jid] = {"kind": kind, "upload": upload, "status": "queued", "stage": "In coda", "progress": 0.0,
                     "result": None, "error": None, "created": time.time(), **extra}
    return jid


def _update(jid: str, **kw):
    with JOBS_LOCK:
        JOBS[jid].update(kw)


def _worker():
    while True:
        jid, fn = QUEUE.get()
        with JOBS_LOCK:
            if JOBS[jid]["status"] != "queued":   # annullato mentre era in coda
                continue
            common.CANCEL.clear()
            JOBS[jid].update(status="running", stage="Avvio", progress=0.0)

        def progress(stage, p, _jid=jid):
            if common.CANCEL.is_set():
                raise common.Cancelled()
            _update(_jid, stage=stage, progress=round(float(p), 4))

        try:
            end = {"result": fn(progress), "status": "done", "progress": 1.0, "stage": "Fatto"}
        except common.Cancelled:
            end = {"status": "cancelled", "stage": "Annullato"}
        except BaseException as e:  # noqa  (anche SystemExit/KeyboardInterrupt: il worker non deve morire)
            common.log(f"Job {jid} fallito:\n{traceback.format_exc()}")
            end = {"status": "error", "error": common.explain(e)}
        _update(jid, **end)


threading.Thread(target=_worker, daemon=True, name="reelfx-worker").start()


# ---------------------------------------------------------------- disco: file temporanei e spazio libero
def _free_uploads():
    """Prima di un caricamento toglie quelli precedenti (sono copie: l'originale resta dell'utente) e gli export mai
    completati. Se una finestra ne usa ancora uno, lo ricarica da sola ("Video non trovato")."""
    _drop_abandoned_exports()
    with JOBS_LOCK:
        keep = RECEIVING | {j["upload"] for j in JOBS.values() if j["status"] in ("queued", "running")}
    for d in UPLOADS.iterdir():
        if d.name not in keep:
            shutil.rmtree(d, ignore_errors=True)
            for f in CACHE.glob(f"{d.name}_*.json"):
                f.unlink(missing_ok=True)


def _drop_abandoned_exports(idle: float = 120):
    """Export fermi a metà (scheda chiusa mentre inviava i frame): libera i frame già ricevuti."""
    now = time.time()
    with JOBS_LOCK:
        old = [k for k, j in JOBS.items() if j.get("collecting") and now - j["touched"] > idle]
        for k in old:
            JOBS[k].update(status="cancelled", stage="Annullato", collecting=False)
    for k in old:
        shutil.rmtree(EXPORTS / k, ignore_errors=True)


def _need_space(folder: Path, size: float):
    try:
        free = shutil.disk_usage(folder).free
    except OSError:
        return
    if free < size:
        raise HTTPException(507, f"Spazio su disco insufficiente: servono circa {size / GB:.1f} GB, liberi {free / GB:.1f} GB. "
                                 "Libera spazio e riprova.")


def clean_start():
    """All'avvio non c'è niente da conservare: caricamenti, frame e trascrizioni appartengono a finestre già chiuse."""
    for base in (UPLOADS, EXPORTS, CACHE):
        for p in base.iterdir():
            try:
                shutil.rmtree(p, ignore_errors=True) if p.is_dir() else p.unlink(missing_ok=True)
            except OSError:
                pass


# ---------------------------------------------------------------- API
@app.get("/api/health")
def health():
    def has(mod):
        try:
            return importlib.util.find_spec(mod) is not None
        except Exception:
            return False
    with JOBS_LOCK:
        running = sum(1 for j in JOBS.values() if j["status"] == "running")
    return {"ok": True, "demucs": has("demucs"), "whisper": has("faster_whisper" if common.IS_WIN else "mlx_whisper"),
            "version": common.app_version(), "platform": "win" if common.IS_WIN else "mac", "outDir": common.OUT_LABEL,
            "whisperModel": pipeline.whisper_cached(), "demucsModel": pipeline.demucs_cached(),
            "preciseModel": pipeline.whisper_cached(common.WHISPER_REPO_PRECISE),
            "busy": QUEUE.qsize() + running,
            "ffmpeg": Path(common.FFMPEG).exists() or bool(shutil.which("ffmpeg"))}


async def _receive(request: Request, dst: Path, limit: int):
    """Scrive in dst il file inviato come corpo della richiesta (niente multipart: su disco finisce una copia sola)."""
    try:
        declared = int(request.headers.get("content-length") or 0)
    except ValueError:
        declared = 0
    problem = HTTPException(413, f"File troppo grande (max {limit // GB} GB)") if declared > limit else None
    if problem is None:
        try:
            _need_space(dst.parent, declared + SPARE)
        except HTTPException as e:
            problem = e
    size = 0
    try:
        with open(dst, "wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if problem is None and size > limit:
                    problem = HTTPException(413, f"File troppo grande (max {limit // GB} GB)")
                if problem is None:
                    f.write(chunk)
                elif size > 2 * MAX_UPLOAD:
                    break   # si legge comunque il resto (senza salvarlo), altrimenti il browser non mostra il motivo
    except ClientDisconnect:
        raise HTTPException(400, "Caricamento interrotto")
    if problem:
        raise problem
    if not size:
        raise HTTPException(400, "Il file è vuoto")


def _ext(name: str, default: str) -> str:
    return re.sub(r"[^.a-z0-9]", "", Path(name).suffix.lower())[:8] or default


@app.post("/api/upload")
async def upload(request: Request, name: str = "video.mp4"):
    """Corpo della richiesta = il file video; ?name= nome originale."""
    uid = uuid.uuid4().hex[:12]
    d = UPLOADS / uid
    with JOBS_LOCK:
        RECEIVING.add(uid)
    try:
        await run_in_threadpool(_free_uploads)
        d.mkdir(parents=True)
        dst = d / f"source{_ext(name, '.mp4')}"
        await _receive(request, dst, MAX_UPLOAD)
        try:
            info = await run_in_threadpool(probe, dst)
        except Exception as e:
            raise HTTPException(400, f"File video non valido: {common.explain(e)}")
        (d / "name.txt").write_text(name, encoding="utf-8", errors="replace")
        return {"id": uid, **info}
    except BaseException:
        shutil.rmtree(d, ignore_errors=True)
        raise
    finally:
        with JOBS_LOCK:
            RECEIVING.discard(uid)


def _check_upload_id(uid: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{12}", uid) or pipeline.source_path(uid) is None:
        raise HTTPException(404, "Video non trovato: ricaricalo")
    return UPLOADS / uid


def _drop_ext_audio(uid: str, d: Path):
    """Elimina la traccia esterna. I dati derivati stanno in una cartella per file audio (pipeline.audio_dir):
    quelli della traccia tolta non vengono più usati, e se nessuno ci sta lavorando si eliminano subito."""
    for p in d.glob("extaudio.*"):
        p.unlink(missing_ok=True)
    with JOBS_LOCK:
        busy = any(j["upload"] == uid and j["status"] == "running" for j in JOBS.values())
    if not busy:
        for p in d.glob("a_*"):
            shutil.rmtree(p, ignore_errors=True)


@app.post("/api/upload/{uid}/audio")
async def upload_audio(uid: str, request: Request, name: str = "audio.mp3"):
    """Corpo della richiesta = la traccia audio separata; ?name= nome originale."""
    d = _check_upload_id(uid)
    ext = _ext(name, ".mp3")
    tmp = d / f"new_{uuid.uuid4().hex[:8]}{ext}"   # il precedente resta se il nuovo non è valido
    try:
        await _receive(request, tmp, MAX_AUDIO)
        try:
            info = await run_in_threadpool(probe_audio, tmp)
        except Exception as e:
            raise HTTPException(400, f"File audio non valido: {common.explain(e)}")
        _drop_ext_audio(uid, d)
        os.replace(tmp, d / f"extaudio{ext}")
        offset, found = await run_in_threadpool(pipeline.song_offset, uid)   # a che secondo del video parte la canzone
        return {"ok": True, "duration": info["duration"], "offset": offset, "found": found}
    finally:
        tmp.unlink(missing_ok=True)


@app.delete("/api/upload/{uid}/audio")
def delete_audio(uid: str):
    d = _check_upload_id(uid)
    _drop_ext_audio(uid, d)
    return {"ok": True}


class TranscribeReq(BaseModel):
    id: str
    language: str = "it"
    lyrics: str = ""            # testo scritto dall'utente (modalità Start): guida Whisper
    vocab: list[str] = []       # parole/nomi ricorrenti dell'utente (dizionario + correzioni imparate)
    quality: str = "fast"       # fast | precise
    offset: float = 0.0         # secondi del video a cui parte la traccia separata (negativo = canzone già iniziata)


@app.post("/api/transcribe")
def transcribe(req: TranscribeReq):
    _check_upload_id(req.id)
    lang = req.language if req.language in ("it", "en", "auto") else "it"
    quality = req.quality if req.quality in pipeline.QUALITY else "fast"
    lyrics = str(req.lyrics or "")[:4000]
    vocab = [str(v)[:40] for v in (req.vocab or [])[:200] if str(v).strip()]
    if not math.isfinite(req.offset):
        raise HTTPException(400, "Inizio della canzone non valido")
    jid = _new_job("transcribe", req.id)
    QUEUE.put((jid, lambda progress: pipeline.transcribe(req.id, lang, progress, lyrics, vocab, quality, req.offset)))
    return {"job": jid}


@app.get("/api/jobs/{job}")
def job_status(job: str):
    with JOBS_LOCK:
        j = JOBS.get(job)
        if j is None:
            raise HTTPException(404, "Job sconosciuto")
        out = {k: j[k] for k in ("status", "stage", "progress")}
        if j["status"] == "done":
            r = j["result"]
            out["result"] = r if j["kind"] == "transcribe" else {
                "file": f"/api/export/{job}/file", "path": Path(r["path"]).name, "folder": r["folder"], "warning": r["warning"]}
        if j["status"] == "error":
            out["error"] = j["error"]
        return out


@app.post("/api/jobs/{job}/cancel")
def job_cancel(job: str):
    """Annulla un lavoro in coda, in corso (ferma ffmpeg/Demucs/Whisper) o un export che sta ancora ricevendo i frame."""
    with JOBS_LOCK:
        j = JOBS.get(job)
        if j is None:
            raise HTTPException(404, "Job sconosciuto")
        was = j["status"]
        if was == "running":
            common.CANCEL.set()
            common.kill_children()
        elif was == "queued":
            j.update(status="cancelled", stage="Annullato", collecting=False)
    if was == "queued" and j["kind"] == "export":
        shutil.rmtree(EXPORTS / job, ignore_errors=True)
    return {"ok": True}


class ExportReq(BaseModel):
    id: str
    width: int
    height: int
    fps: float
    start: float = 0.0          # solo una parte: secondo del video da cui parte (i frame ricevuti sono solo i suoi)
    duration: float
    videoOpacity: float = 100.0
    audioOffset: float = 0.0    # secondi del video a cui parte la traccia separata, come nell'anteprima
    saveAs: bool = False        # la destinazione l'ha scelta l'utente: il file lo scrive il browser, qui resta una copia temporanea
    videoAudio: bool = False    # dove la traccia separata non c'è (sigla, coda) resta l'audio del video


@app.post("/api/export/start")
def export_start(req: ExportReq):
    _check_upload_id(req.id)
    if not (16 <= req.width <= 4096 and 16 <= req.height <= 4096 and req.width % 2 == 0 and req.height % 2 == 0
            and 1 <= req.fps <= 120 and math.isfinite(req.duration) and req.duration > 0 and 0 <= req.videoOpacity <= 100
            and math.isfinite(req.audioOffset) and math.isfinite(req.start) and req.start >= 0):
        raise HTTPException(400, "Parametri export non validi")
    _drop_abandoned_exports()
    _need_space(EXPORTS, EXPORT_FREE)
    jid = _new_job("export", req.id, params=req.model_dump(), received=0, collecting=True, touched=time.time(),
                   stage="Ricezione frame")
    export_mod.frames_dir(jid).mkdir(parents=True, exist_ok=True)
    return {"job": jid}


def _collecting(job: str) -> dict:
    with JOBS_LOCK:
        j = JOBS.get(job)
        if j is None or j["kind"] != "export" or not j.get("collecting"):
            raise HTTPException(404, "Job export non valido")
        j["touched"] = time.time()
        return j


@app.post("/api/export/{job}/frames")
async def export_frames(job: str, request: Request):
    j = _collecting(job)
    n = 0
    fdir = export_mod.frames_dir(job)
    try:
        form = await request.form(max_files=1000, max_fields=1000)
    except ClientDisconnect:
        raise HTTPException(400, "Invio interrotto")
    try:
        for _, up in form.multi_items():
            if not getattr(up, "filename", None):
                continue
            name = Path(up.filename).name
            if not export_mod.FRAME_RE.fullmatch(name):
                raise HTTPException(400, "Nome frame non valido")
            _collecting(job)   # annullato mentre arrivavano i frame: la cartella non c'è più
            with open(fdir / name, "wb") as f:
                shutil.copyfileobj(up.file, f)
            n += 1
    finally:
        await form.close()
    with JOBS_LOCK:
        j["received"] += n
        return {"received": n, "total": j["received"]}


@app.post("/api/export/{job}/finish")
def export_finish(job: str, frames: int | None = None):
    """Tutti i frame inviati (?frames= quanti): mette in coda la codifica."""
    j = _collecting(job)
    params = j["params"]
    name = UPLOADS / params["id"] / "name.txt"
    orig = name.read_text(encoding="utf-8", errors="replace") if name.exists() else "video.mp4"
    with JOBS_LOCK:
        if not j["collecting"]:
            raise HTTPException(404, "Job export non valido")
        j.update(collecting=False, stage="In coda")
    QUEUE.put((job, lambda progress: export_mod.run_export(job, params, orig, progress, frames)))
    return {"job": job}


@app.get("/api/export/{job}/file")
def export_file(job: str):
    with JOBS_LOCK:
        j = JOBS.get(job)
    if j is None or j["kind"] != "export" or j["status"] != "done":
        raise HTTPException(404, "File non pronto")
    p = Path(j["result"]["path"])
    if not p.exists():
        raise HTTPException(404, "Il file esportato è stato spostato o eliminato")
    return FileResponse(p, media_type="video/mp4", filename=p.name)


@app.delete("/api/export/{job}/file")
def export_file_delete(job: str):
    """Toglie la copia temporanea di un export salvato dal browser (saveAs). Mai i video nella cartella dell'utente."""
    with JOBS_LOCK:
        j = JOBS.get(job)
    if j is None or j["kind"] != "export" or j["status"] != "done":
        raise HTTPException(404, "File non pronto")
    p = Path(j["result"]["path"])
    if p.parent != EXPORTS:
        raise HTTPException(400, "Il video è già nella cartella dell'utente")
    p.unlink(missing_ok=True)
    return {"ok": True}


# ---------------------------------------------------------------- statico
class NoCacheStatic(StaticFiles):
    async def get_response(self, path, scope):
        resp = await super().get_response(path, scope)
        resp.headers["Cache-Control"] = "no-cache"
        return resp


WEB = ROOT / "web"
if WEB.exists():
    app.mount("/", NoCacheStatic(directory=str(WEB), html=True), name="web")


# ---------------------------------------------------------------- avvio
def _watch_parent(server):
    """Si spegne da solo se il launcher che l'ha avviato viene chiuso di colpo: un motore rimasto acceso terrebbe
    occupata la porta e bloccherebbe gli aggiornamenti. REELFX_WATCH_PARENT = 1 su Mac; su Windows il PID del launcher
    (il python.exe della .venv avvia quello vero come processo figlio: il genitore non è il launcher)."""
    if common.IS_WIN:
        import ctypes
        k = ctypes.windll.kernel32
        k.OpenProcess.restype = ctypes.c_void_p
        k.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        h = k.OpenProcess(0x00100000, False, int(os.environ["REELFX_WATCH_PARENT"]))   # SYNCHRONIZE
        if not h:
            return
        k.WaitForSingleObject(h, 0xFFFFFFFF)
    else:
        parent = os.getppid()
        while os.getppid() == parent:
            time.sleep(2)
    server.should_exit = True


def main():
    import uvicorn
    for s in (sys.stdout, sys.stderr):
        if hasattr(s, "reconfigure"):
            s.reconfigure(errors="replace")
    # prima la porta, poi la pulizia: un secondo avvio per errore non deve toccare i file del server già acceso
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE if common.IS_WIN else socket.SO_REUSEADDR, 1)
    try:
        sock.bind(("127.0.0.1", PORT))
    except OSError:
        sys.exit(f"La porta {PORT} è occupata: ReelFX è già aperto, oppure la usa un altro programma.")
    clean_start()
    server = uvicorn.Server(uvicorn.Config(app, log_level="info", access_log=False, timeout_graceful_shutdown=3))
    if os.environ.get("REELFX_WATCH_PARENT"):
        threading.Thread(target=_watch_parent, args=(server,), daemon=True).start()
    server.run(sockets=[sock])


if __name__ == "__main__":
    main()
