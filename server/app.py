"""Server locale ReelFX: statico (web/) + API /api/*  — porta 8765."""
import importlib.util
import queue
import re
import shutil
import threading
import time
import traceback
import uuid
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Request, UploadFile, File
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import common
from common import EXPORTS, ROOT, UPLOADS, probe, probe_audio
import export as export_mod
import pipeline

app = FastAPI(title="ReelFX")

MAX_UPLOAD = 4 * 1024 ** 3   # 4 GB
MAX_AUDIO = 1024 ** 3        # 1 GB (traccia audio esterna)
ALLOWED_HOSTS = {"127.0.0.1:8765", "localhost:8765"}
ALLOWED_ORIGINS = {"http://127.0.0.1:8765", "http://localhost:8765"}


@app.middleware("http")
async def local_only(request: Request, call_next):
    """Blocca DNS rebinding (Host) e richieste da altri siti aperti nel browser (Origin/Sec-Fetch-Site)."""
    if request.headers.get("host") not in ALLOWED_HOSTS:
        return JSONResponse({"detail": "host non consentito"}, status_code=403)
    if request.method not in ("GET", "HEAD"):
        origin = request.headers.get("origin")
        site = request.headers.get("sec-fetch-site")
        if (origin is not None and origin not in ALLOWED_ORIGINS) or site not in (None, "same-origin", "none"):
            return JSONResponse({"detail": "origine non consentita"}, status_code=403)
    return await call_next(request)


def _sweep(max_age=24 * 3600):
    """Elimina file temporanei (upload, frame export, cache) più vecchi di un giorno."""
    now = time.time()
    for base in (UPLOADS, EXPORTS, common.CACHE):
        for p in base.iterdir():
            try:
                if now - p.stat().st_mtime > max_age:
                    shutil.rmtree(p, ignore_errors=True) if p.is_dir() else p.unlink(missing_ok=True)
            except OSError:
                pass


_sweep()

# ---------------------------------------------------------------- job manager
JOBS: dict[str, dict] = {}
JOBS_LOCK = threading.Lock()
QUEUE: "queue.Queue[tuple[str, callable]]" = queue.Queue()
UPLOAD_NAMES: dict[str, str] = {}


def _new_job(kind: str, **extra) -> str:
    jid = uuid.uuid4().hex[:12]
    with JOBS_LOCK:
        JOBS[jid] = {"kind": kind, "status": "queued", "stage": "In coda", "progress": 0.0,
                     "result": None, "error": None, "created": time.time(), **extra}
    return jid


def _update(jid: str, **kw):
    with JOBS_LOCK:
        JOBS[jid].update(kw)


def _worker():
    while True:
        jid, fn = QUEUE.get()
        _update(jid, status="running", stage="Avvio", progress=0.0)

        def progress(stage, p, _jid=jid):
            _update(_jid, stage=stage, progress=round(float(p), 4))

        try:
            res = fn(progress)
            _update(jid, status="done", progress=1.0, stage="Fatto", result=res)
        except BaseException as e:  # noqa  (anche SystemExit/KeyboardInterrupt: il worker non deve morire)
            common.log(f"Job {jid} fallito:\n{traceback.format_exc()}")
            _update(jid, status="error", error=str(e) or e.__class__.__name__)


threading.Thread(target=_worker, daemon=True, name="reelfx-worker").start()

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
            "version": common.app_version(),
            "whisperModel": pipeline.whisper_cached(), "demucsModel": pipeline.demucs_cached(),
            "preciseModel": pipeline.whisper_cached(common.WHISPER_REPO_PRECISE),
            "busy": QUEUE.qsize() + running,
            "ffmpeg": Path(common.FFMPEG).exists() or bool(shutil.which("ffmpeg"))}


@app.post("/api/upload")
async def upload(file: UploadFile = File(...)):
    uid = uuid.uuid4().hex[:12]
    d = UPLOADS / uid
    d.mkdir(parents=True)
    ext = Path(file.filename or "video.mp4").suffix.lower() or ".mp4"
    ext = re.sub(r"[^.\w]", "", ext)[:8] or ".mp4"
    dst = d / f"source{ext}"
    size = 0
    with open(dst, "wb") as f:
        while chunk := await file.read(1024 * 1024):
            size += len(chunk)
            if size > MAX_UPLOAD:
                break
            f.write(chunk)
    if size > MAX_UPLOAD:
        shutil.rmtree(d, ignore_errors=True)
        raise HTTPException(413, "File troppo grande (max 4 GB)")
    try:
        info = probe(dst)
    except Exception as e:
        shutil.rmtree(d, ignore_errors=True)
        raise HTTPException(400, f"File video non valido: {e}")
    UPLOAD_NAMES[uid] = file.filename or "video.mp4"
    (d / "name.txt").write_text(UPLOAD_NAMES[uid], encoding="utf-8")
    return {"id": uid, **info}


def _check_upload_id(uid: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{12}", uid) or pipeline.source_path(uid) is None:
        raise HTTPException(404, "Video non trovato: ricaricalo")
    return UPLOADS / uid


def _drop_ext_audio(uid: str, d: Path):
    """Elimina la traccia esterna e tutti i dati derivati (wav, demucs, whisper, cache trascrizione)."""
    for p in d.glob("extaudio.*"):
        p.unlink(missing_ok=True)
    (d / "audio.wav").unlink(missing_ok=True)
    shutil.rmtree(d / "demucs", ignore_errors=True)
    for p in d.glob("whisper_*.json"):
        p.unlink(missing_ok=True)
    for p in common.CACHE.glob(f"{uid}_*.json"):
        p.unlink(missing_ok=True)


@app.post("/api/upload/{uid}/audio")
async def upload_audio(uid: str, file: UploadFile = File(...)):
    d = _check_upload_id(uid)
    ext = Path(file.filename or "audio.mp3").suffix.lower() or ".mp3"
    ext = re.sub(r"[^.\w]", "", ext)[:8] or ".mp3"
    dst = d / f"extaudio_new{ext}"   # file temporaneo: il precedente resta se il nuovo è invalido
    size = 0
    with open(dst, "wb") as f:
        while chunk := await file.read(1024 * 1024):
            size += len(chunk)
            if size > MAX_AUDIO:
                break
            f.write(chunk)
    if size > MAX_AUDIO:
        dst.unlink(missing_ok=True)
        raise HTTPException(413, "File troppo grande (max 1 GB)")
    try:
        info = probe_audio(dst)
    except Exception:
        dst.unlink(missing_ok=True)
        raise HTTPException(400, "File audio non valido")
    _drop_ext_audio(uid, d)
    dst.replace(d / f"extaudio{ext}")
    return {"ok": True, "duration": info["duration"]}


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


@app.post("/api/transcribe")
def transcribe(req: TranscribeReq):
    if not re.fullmatch(r"[0-9a-f]{12}", req.id) or pipeline.source_path(req.id) is None:
        raise HTTPException(404, "Video non trovato: ricaricalo")
    lang = req.language if req.language in ("it", "en", "auto") else "it"
    quality = req.quality if req.quality in pipeline.QUALITY else "fast"
    lyrics = str(req.lyrics or "")[:4000]
    vocab = [str(v)[:40] for v in (req.vocab or [])[:200] if str(v).strip()]
    jid = _new_job("transcribe")
    QUEUE.put((jid, lambda progress: pipeline.transcribe(req.id, lang, progress, lyrics, vocab, quality)))
    return {"job": jid}


@app.get("/api/jobs/{job}")
def job_status(job: str):
    with JOBS_LOCK:
        j = JOBS.get(job)
        if j is None:
            raise HTTPException(404, "Job sconosciuto")
        out = {k: j[k] for k in ("status", "stage", "progress")}
        if j["status"] == "done":
            out["result"] = j["result"] if j["kind"] == "transcribe" else {"file": f"/api/export/{job}/file", "path": Path(j["result"]).name}
        if j["status"] == "error":
            out["error"] = j["error"]
        return out


class ExportReq(BaseModel):
    id: str
    width: int
    height: int
    fps: float
    duration: float
    videoOpacity: float = 100.0


@app.post("/api/export/start")
def export_start(req: ExportReq):
    if not re.fullmatch(r"[0-9a-f]{12}", req.id) or pipeline.source_path(req.id) is None:
        raise HTTPException(404, "Video non trovato: ricaricalo")
    if not (16 <= req.width <= 4096 and 16 <= req.height <= 4096 and 1 <= req.fps <= 120 and req.duration > 0
            and 0 <= req.videoOpacity <= 100):
        raise HTTPException(400, "Parametri export non validi")
    jid = _new_job("export", params=req.model_dump(), received=0)
    export_mod.frames_dir(jid).mkdir(parents=True, exist_ok=True)
    _update(jid, collecting=True, stage="Ricezione frame")
    return {"job": jid}


@app.post("/api/export/{job}/frames")
async def export_frames(job: str, request: Request):
    with JOBS_LOCK:
        j = JOBS.get(job)
    if j is None or j["kind"] != "export" or not j.get("collecting"):
        raise HTTPException(404, "Job export non valido")
    form = await request.form(max_files=100000, max_fields=100000)
    n = 0
    fdir = export_mod.frames_dir(job)
    for _, up in form.multi_items():
        if not hasattr(up, "filename") or not up.filename:
            continue
        name = Path(up.filename).name
        if not export_mod.FRAME_RE.match(name):
            raise HTTPException(400, f"Nome frame non valido: {name}")
        with open(fdir / name, "wb") as f:
            shutil.copyfileobj(up.file, f)
        n += 1
    with JOBS_LOCK:
        j["received"] += n
        total = j["received"]
    return {"received": n, "total": total}


@app.post("/api/export/{job}/finish")
def export_finish(job: str):
    with JOBS_LOCK:
        j = JOBS.get(job)
        if j is None or j["kind"] != "export" or not j.get("collecting"):
            raise HTTPException(404, "Job export non valido")
        params = j["params"]
        j["collecting"] = False
        j["stage"] = "In coda"
    name = (UPLOADS / params["id"] / "name.txt")
    orig = name.read_text(encoding="utf-8") if name.exists() else "video.mp4"
    QUEUE.put((job, lambda progress: export_mod.run_export(job, params, orig, progress)))
    return {"job": job}


@app.get("/api/export/{job}/file")
def export_file(job: str):
    with JOBS_LOCK:
        j = JOBS.get(job)
    if j is None or j["kind"] != "export" or j["status"] != "done":
        raise HTTPException(404, "File non pronto")
    p = Path(j["result"])
    return FileResponse(p, media_type="video/mp4", filename=p.name)


# ---------------------------------------------------------------- statico
class NoCacheStatic(StaticFiles):
    async def get_response(self, path, scope):
        resp = await super().get_response(path, scope)
        resp.headers["Cache-Control"] = "no-cache"
        return resp


WEB = ROOT / "web"
if WEB.exists():
    app.mount("/", NoCacheStatic(directory=str(WEB), html=True), name="web")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8765, log_level="info")
