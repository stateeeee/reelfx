"""Test di server/pipeline.py e server/common.py: audio per la trascrizione, programmi esterni, metadati.

Esecuzione: cd server && python3 -m unittest tests.test_pipeline -v
"""
import atexit
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import wave
from array import array
from pathlib import Path
from unittest import mock

SERVER_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, SERVER_DIR)

if "common" not in sys.modules:   # le cartelle di lavoro dell'app non si toccano
    _work = tempfile.mkdtemp(prefix="reelfx-test-imp-")
    atexit.register(shutil.rmtree, _work, True)
    _old = os.environ.get("REELFX_WORK")
    os.environ["REELFX_WORK"] = _work
    import common  # noqa: E402
    if _old is None:
        del os.environ["REELFX_WORK"]
    else:
        os.environ["REELFX_WORK"] = _old

import common  # noqa: E402
import pipeline  # noqa: E402

HAVE_FFMPEG = bool(shutil.which("ffmpeg") and shutil.which("ffprobe"))


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-y", "-v", "error", *map(str, args)], check=True, stdin=subprocess.DEVNULL)


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="reelfx-test-pipe-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        p = mock.patch.object(common, "LOG", self.tmp / "reelfx.log")
        p.start()
        self.addCleanup(p.stop)
        common.CANCEL.clear()

    def tearDown(self):
        common.CANCEL.clear()

    def cancel_after(self, ready):
        """Annulla (come il server) appena ready() è vero."""
        def run():
            end = time.monotonic() + 10
            while not ready() and time.monotonic() < end:
                time.sleep(0.02)
            common.CANCEL.set()
            common.kill_children()
        t = threading.Thread(target=run, daemon=True)
        t.start()
        self.addCleanup(t.join, 12)


@unittest.skipUnless(HAVE_FFMPEG, "ffmpeg non installato")
class ExtractWavTest(Base):
    def late_audio(self) -> Path:
        """Video di 2 s con l'audio che parte dopo 0,5 s."""
        out = self.tmp / "late.mp4"
        ffmpeg("-f", "lavfi", "-i", "color=c=gray:s=64x48:r=25:d=2",
               "-itsoffset", "0.5", "-f", "lavfi", "-i", "sine=frequency=440:duration=1.5",
               "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", out)
        return out

    def read(self, path):
        with wave.open(str(path), "rb") as w:
            rate, ch = w.getframerate(), w.getnchannels()
            data = array("h", w.readframes(w.getnframes()))
        mono = data[::ch]
        return mono, rate

    def test_delayed_audio_is_padded(self):
        dst = self.tmp / "audio.wav"
        pipeline.extract_wav(self.late_audio(), dst)
        s, rate = self.read(dst)
        self.assertAlmostEqual(len(s) / rate, 2.0, delta=0.1)
        self.assertLess(max(map(abs, s[:int(0.45 * rate)])), 200)
        self.assertGreater(max(map(abs, s[int(0.55 * rate):int(0.8 * rate)])), 1000)
        self.assertFalse((self.tmp / "audio.part.wav").exists())

    def test_seconds_limit(self):
        dst = self.tmp / "audio.wav"
        pipeline.extract_wav(self.late_audio(), dst, 1)
        s, rate = self.read(dst)
        self.assertAlmostEqual(len(s) / rate, 1.0, delta=0.02)

    def test_video_without_audio(self):
        src = self.tmp / "muto.mp4"
        ffmpeg("-f", "lavfi", "-i", "color=c=gray:s=64x48:r=25:d=0.5", "-c:v", "libx264", src)
        with self.assertRaisesRegex(RuntimeError, "traccia audio"):
            pipeline.extract_wav(src, self.tmp / "audio.wav")
        self.assertEqual(list(self.tmp.glob("*.wav")), [])


@unittest.skipIf(sys.platform == "win32", "usa uno script al posto di Demucs")
class SeparateVocalsTest(Base):
    def stub(self, ending):
        """Finto Demucs: scrive un vocals.wav a metà e poi esegue `ending`."""
        py = self.tmp / "demucs-stub"
        py.write_text('#!/bin/sh\nwhile [ "$1" != "-o" ]; do shift; done\nmkdir -p "$2/htdemucs"\n'
                      f'head -c 5000 /dev/zero > "$2/htdemucs/vocals.wav"\n{ending}\n')
        py.chmod(0o755)
        p = mock.patch.object(pipeline, "PY", str(py))
        p.start()
        self.addCleanup(p.stop)

    def separate(self):
        wav = self.tmp / "audio.wav"
        wav.write_bytes(b"x")
        return pipeline.separate_vocals(wav, self.tmp / "demucs", lambda p: None)

    def test_failure_leaves_nothing(self):
        self.stub("echo 'memoria finita' >&2; exit 1")
        voc, _, err = self.separate()
        self.assertIsNone(voc)
        self.assertIn("memoria finita", err)
        self.assertEqual(list(self.tmp.rglob("vocals.wav")), [])

    def test_cancel_leaves_nothing(self):
        self.stub("exec sleep 30")
        self.cancel_after(lambda: list(self.tmp.rglob("vocals.wav")))
        with self.assertRaises(common.Cancelled):
            self.separate()
        self.assertEqual(list(self.tmp.rglob("vocals.wav")), [])


class ToolTest(Base):
    SLEEP = [sys.executable, "-c", "import time; time.sleep(30)"]

    def test_run_timeout(self):
        rc, tail = pipeline._run(self.SLEEP, timeout=0.5)
        self.assertNotEqual(rc, 0)
        self.assertIn("timeout", tail)

    def test_run_tool_timeout(self):
        rc, err = common.run_tool(self.SLEEP, timeout=0.5)
        self.assertNotEqual(rc, 0)
        self.assertIn("timeout", err)

    def test_run_tool_huge_stderr(self):
        code = "import sys; sys.stderr.write('x' * (1 << 20) + '\\nFINE')"
        rc, err = common.run_tool([sys.executable, "-c", code], timeout=10)
        self.assertEqual(rc, 0)
        self.assertLessEqual(len(err), 3000)
        self.assertTrue(err.endswith("FINE"))

    def test_spawn_when_cancelled(self):
        common.CANCEL.set()
        with self.assertRaises(common.Cancelled):
            common.spawn(self.SLEEP)

    def test_ratio(self):
        self.assertAlmostEqual(common.ratio("30000/1001"), 29.97003, places=5)
        self.assertAlmostEqual(common.ratio("4:3"), 4 / 3)
        self.assertEqual(common.ratio("25"), 25)
        for bad in (None, "", "0/0", "0:1", "1/0", "N/A", "-1", "inf", "nan"):
            self.assertEqual(common.ratio(bad, 7.0), 7.0, bad)

    def test_video_stream_skips_cover(self):
        cover = {"codec_type": "video", "codec_name": "png", "disposition": {"attached_pic": 1}}
        real = {"codec_type": "video", "codec_name": "h264", "disposition": {"attached_pic": 0}}
        self.assertIs(common.video_stream({"streams": [{"codec_type": "audio"}, cover, real]}), real)
        self.assertIsNone(common.video_stream({"streams": [cover]}))


@unittest.skipUnless(HAVE_FFMPEG, "ffmpeg non installato")
class ProbeTest(Base):
    def video(self) -> Path:
        out = self.tmp / "sar.mp4"
        ffmpeg("-f", "lavfi", "-i", "color=c=gray:s=64x48:r=25:d=0.4", "-vf", "setsar=4/3",
               "-c:v", "libx264", "-preset", "ultrafast", out)
        return out

    def test_sar_and_rotation(self):
        src = self.video()
        info = common.probe(src)
        self.assertEqual((info["width"], info["height"], info["hasAudio"]), (85, 48, False))
        rot = self.tmp / "rot.mp4"
        ffmpeg("-display_rotation", "90", "-i", src, "-c", "copy", rot)
        info = common.probe(rot)
        self.assertEqual((info["width"], info["height"]), (48, 85))

    def test_attached_pic_ignored(self):
        cover, out = self.tmp / "cover.png", self.tmp / "cover.mp4"
        ffmpeg("-f", "lavfi", "-i", "color=c=red:s=300x300", "-frames:v", "1", cover)
        ffmpeg("-i", self.video(), "-i", cover, "-map", "1", "-map", "0", "-c", "copy",
               "-disposition:v:0", "attached_pic", out)
        pics = [s["disposition"]["attached_pic"] for s in common.ffprobe(out)["streams"]]
        self.assertIn(1, pics)
        info = common.probe(out)
        self.assertEqual((info["width"], info["height"], info["fps"]), (85, 48, 25.0))


if __name__ == "__main__":
    unittest.main()
