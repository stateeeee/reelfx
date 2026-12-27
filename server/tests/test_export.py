"""Test dell'export MP4 (server/export.py): filtergraph e codifica reale con ffmpeg (saltato se ffmpeg manca).

Esecuzione: cd server && python3 -m unittest discover -s tests -v
"""
import cmath
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zlib
import struct
from pathlib import Path

SERVER_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, SERVER_DIR)

import export  # noqa: E402

HAVE_FFMPEG = bool(shutil.which("ffmpeg") and shutil.which("ffprobe"))


def png_rgba(path: Path, w: int, h: int, px) -> None:
    """PNG RGBA (px(x) -> colore della colonna x), solo libreria standard."""
    row = b"\x00" + b"".join(bytes(px(x)) for x in range(w))
    raw = row * h

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def frame_rgb(path: Path, t: float, x: int, y: int):
    out = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t}", "-i", str(path), "-frames:v", "1",
                          "-vf", f"crop=1:1:{x}:{y},format=rgb24", "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    return tuple(out[:3])


class FilterTest(unittest.TestCase):
    def test_full_opacity_has_no_mixer(self):
        fc = export.build_filter(1080, 1920, 30, 100)
        self.assertNotIn("colorchannelmixer", fc)
        self.assertIn("lanczos", fc)
        self.assertIn("overlay=0:0:format=gbrp", fc)
        self.assertTrue(fc.endswith("format=yuv420p[v]"))

    def test_opacity_scales_rgb(self):
        fc = export.build_filter(1920, 1080, 25, 40)
        self.assertIn("colorchannelmixer=rr=0.4000:gg=0.4000:bb=0.4000", fc)
        self.assertIn("colorchannelmixer=rr=0.0000", export.build_filter(16, 16, 25, -5))

    def test_encode_args_high_quality(self):
        a = export.encode_args(True)
        self.assertEqual(a[a.index("-crf") + 1], export.VIDEO_CRF)
        self.assertLessEqual(int(export.VIDEO_CRF), 6)
        self.assertEqual(a[a.index("-c:a") + 1], "copy")
        b = export.encode_args(False)
        self.assertEqual(b[b.index("-b:a") + 1], "320k")


@unittest.skipUnless(HAVE_FFMPEG, "ffmpeg non installato")
class EncodeTest(unittest.TestCase):
    """Codifica vera: sorgente grigia + overlay bianco semitrasparente in un riquadro, opacità video 50%."""

    def test_real_encode(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            src = d / "src.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=0xC8C8C8:s=320x240:r=25:d=1",
                            "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:v", "libx264", "-crf", "1",
                            "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(src)], check=True)
            self.assertEqual(export.audio_codec(src), "aac")
            seq = d / "seq"
            seq.mkdir()
            # overlay: metà sinistra bianca opaca, metà destra trasparente
            half = d / "half.png"
            png_rgba(half, 160, 120, lambda x: (255, 255, 255, 255) if x < 80 else (0, 0, 0, 0))
            for i in range(25):
                shutil.copy(half, seq / f"o_{i:06d}.png")
            out = d / "out.mp4"
            cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(src), "-framerate", "25", "-i", str(seq / "o_%06d.png"),
                   "-filter_complex", export.build_filter(160, 120, 25, 50), "-map", "[v]", "-map", "0:a:0?",
                   "-t", "1", *export.encode_args(True), str(out)]
            subprocess.run(cmd, check=True)
            info = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-print_format", "json", str(out)],
                                             capture_output=True, text=True, check=True).stdout)
            v = next(s for s in info["streams"] if s["codec_type"] == "video")
            a = next(s for s in info["streams"] if s["codec_type"] == "audio")
            self.assertEqual((v["codec_name"], v["profile"], v["pix_fmt"]), ("h264", "High", "yuv420p"))
            self.assertEqual((v["width"], v["height"]), (160, 120))
            self.assertEqual(v.get("color_space"), "bt709")
            self.assertEqual(a["codec_name"], "aac")
            left = frame_rgb(out, 0.5, 20, 60)      # testo opaco: bianco pieno
            right = frame_rgb(out, 0.5, 140, 60)    # video al 50%: grigio 200 → ~100
            for c in left:
                self.assertGreaterEqual(c, 250)
            for c in right:
                self.assertTrue(90 <= c <= 110, right)


# ---------------------------------------------------------------- aggiunte: colori, frame, salvataggio, ffmpeg
import threading  # noqa: E402
import unicodedata  # noqa: E402
from unittest import mock  # noqa: E402

import common  # noqa: E402


class TmpCase(unittest.TestCase):
    """Cartella temporanea e registro degli errori deviato lì."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="reelfx-test-exp-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.patch(common, "LOG", self.tmp / "reelfx.log")
        common.CANCEL.clear()
        self.addCleanup(common.CANCEL.clear)

    def patch(self, obj, name, value):
        p = mock.patch.object(obj, name, value)
        p.start()
        self.addCleanup(p.stop)


class SourceFiltersTest(TmpCase):
    def filters(self, **v):
        return export.source_filters(v, self.tmp)

    def test_plain_and_matrix(self):
        self.assertEqual(self.filters(color_space="bt709", color_transfer="bt709", height=1080, codec_name="h264"), ("", ""))
        self.assertEqual(self.filters(height=1080, codec_name="h264"), ("", ":in_color_matrix=bt709"))
        self.assertEqual(self.filters(height=480, codec_name="h264"), ("", ""))
        self.assertEqual(self.filters(height=1080, codec_name="vp9"), ("", ""))

    def test_non_square_pixels(self):
        pre, _ = self.filters(sample_aspect_ratio="4:3", color_space="bt709", height=576)
        self.assertIn("scale=trunc(iw*sar/2)*2:ih", pre)
        self.assertIn("setsar=1,", pre)


class HdrCurveTest(unittest.TestCase):
    def gray(self, v, transfer="arib-std-b67"):
        return [c * 255 for c in export._hdr_to_sdr(transfer, (v, v, v))]

    def test_hlg_points(self):
        for v, want, tol in ((0.0, 0, 0.5), (0.5, 99, 2), (0.75, 189, 3), (1.0, 255, 1)):
            for c in self.gray(v):
                self.assertAlmostEqual(c, want, delta=tol, msg=v)

    def test_gray_stays_gray(self):
        for transfer in ("arib-std-b67", "smpte2084"):
            for v in (0.1, 0.4, 0.6, 0.9):
                g = self.gray(v, transfer)
                self.assertLess(max(g) - min(g), 0.2, (transfer, v, g))


class FirstFrameTest(TmpCase):
    def frames(self, *idx):
        d = Path(tempfile.mkdtemp(dir=self.tmp))
        for i in idx:
            (d / f"f_{i}.png").touch()
        return d

    def test_rules(self):
        self.assertEqual(export._first_frame(self.frames(0, 1, 2), 3), 0)
        self.assertEqual(export._first_frame(self.frames(1, 2, 3), None), 1)
        for d, expected in ((self.frames(0, 2), None), (self.frames(0, 1), 3), (self.frames(), None)):
            with self.assertRaisesRegex(RuntimeError, "frame"):
                export._first_frame(d, expected)


class SafeNameTest(unittest.TestCase):
    def test_names(self):
        self.assertEqual(export.safe_name(unicodedata.normalize("NFD", "perché città")), "perché città")
        long = export.safe_name("é" * 500)
        self.assertTrue(0 < len(long.encode("utf-8")) <= 150)
        self.assertEqual(export.safe_name("🔥🔥🔥"), "video")
        self.assertNotIn("/", export.safe_name("../../a/b"))


class PublishTest(TmpCase):
    def setUp(self):
        super().setUp()
        self.exports = self.tmp / "export"
        self.exports.mkdir()
        self.patch(export, "EXPORTS", self.exports)

    def mp4(self, data):
        p = self.tmp / "out.mp4"
        p.write_bytes(data)
        return p

    def test_never_overwrites(self):
        self.patch(export, "OUT_DIR", self.tmp / "Movies" / "ReelFX")
        a, _, warn = export._publish(self.mp4(b"uno"), "x")
        b, _, _ = export._publish(self.mp4(b"due"), "x")
        self.assertIsNone(warn)
        self.assertEqual((a.name, b.name), ("x.mp4", "x_2.mp4"))
        self.assertEqual((a.read_bytes(), b.read_bytes()), (b"uno", b"due"))

    def test_unwritable_folder_keeps_file(self):
        (self.tmp / "file").write_bytes(b"")
        self.patch(export, "OUT_DIR", self.tmp / "file" / "ReelFX")   # sotto un file: non si può creare
        out, label, warn = export._publish(self.mp4(b"uno"), "x")
        self.assertEqual((out, label), (self.exports / "x.mp4", ""))
        self.assertTrue(warn)
        self.assertEqual(out.read_bytes(), b"uno")


class EncodeRunnerTest(TmpCase):
    """_encode con un comando finto al posto di ffmpeg."""

    def run_code(self, code):
        export._encode([sys.executable, "-c", code], self.tmp, 10, lambda *a: None)

    def test_huge_stderr(self):
        noisy = "import sys; sys.stderr.write('riga di errore\\n' * 80000); print('frame=1'); "
        self.run_code(noisy)
        with self.assertRaisesRegex(RuntimeError, "ultima riga"):
            self.run_code(noisy + "sys.stderr.write('ultima riga'); sys.exit(1)")

    def test_stall(self):
        self.patch(export, "STALL", 1)
        with self.assertRaisesRegex(RuntimeError, "bloccato"):
            self.run_code("import time; time.sleep(30)")

    def test_cancel(self):
        def cancel():
            common.CANCEL.set()
            common.kill_children()
        t = threading.Timer(0.3, cancel)
        t.start()
        self.addCleanup(t.join)
        with self.assertRaises(common.Cancelled):
            self.run_code("import time; time.sleep(30)")


def _hdr_encoder():
    """Argomenti per creare una sorgente HLG a 10 bit, o None se ffmpeg non ha un codificatore adatto."""
    if not HAVE_FFMPEG:
        return None
    names = subprocess.run(["ffmpeg", "-hide_banner", "-encoders"], capture_output=True, text=True).stdout
    if " libx265 " in names:
        return ["-c:v", "libx265", "-preset", "ultrafast", "-x265-params",
                "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc"]
    if " libvpx-vp9 " in names:
        return ["-c:v", "libvpx-vp9", "-profile:v", "2", "-deadline", "realtime", "-b:v", "1M"]
    return None


HDR_ENCODER = _hdr_encoder()


@unittest.skipUnless(HDR_ENCODER, "serve ffmpeg con libx265 o libvpx-vp9")
class HdrExportTest(TmpCase):
    def test_hlg_source_becomes_bt709(self):
        src = self.tmp / "source.mp4"
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=0x808080:s=128x96:r=10:d=0.5",
                        "-vf", "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc",
                        *HDR_ENCODER, "-color_primaries", "bt2020", "-color_trc", "arib-std-b67",
                        "-colorspace", "bt2020nc", str(src)], check=True)
        self.assertEqual(common.video_stream(common.ffprobe(src)).get("color_transfer"), "arib-std-b67")
        self.patch(export, "EXPORTS", self.tmp / "export")
        self.patch(export, "OUT_DIR", self.tmp / "out")
        self.patch(export, "source_path", lambda uid: src)
        self.patch(export, "ext_audio_path", lambda uid: None)
        frames = export.frames_dir("job")
        frames.mkdir(parents=True)
        for i in range(5):
            png_rgba(frames / f"f_{i}.png", 128, 96, lambda x: (0, 0, 0, 0))
        params = {"id": "x", "width": 128, "height": 96, "fps": 10, "duration": 0.5}
        res = export.run_export("job", params, "hdr.mov", lambda *a: None, 5)
        out = Path(res["path"])
        v = common.video_stream(common.ffprobe(out))
        self.assertEqual((v.get("color_space"), v.get("color_transfer"), v.get("color_primaries")),
                         ("bt709", "bt709", "bt709"))
        for c in frame_rgb(out, 0.2, 64, 48):
            self.assertAlmostEqual(c, 99, delta=4)
        self.assertFalse((self.tmp / "export" / "job").exists())


@unittest.skipUnless(HAVE_FFMPEG, "ffmpeg non installato")
class PartExportTest(TmpCase):
    """Solo una parte: i fotogrammi, i sottotitoli e l'audio (AAC, di norma copiato) sono proprio quelli scelti."""

    def check(self, rate, begin_frame):
        fps, n = common.ratio(rate), 12
        src = self.tmp / "source.mp4"   # il fotogramma k ha luminosità 40 + 4k; tono a 880 Hz, poi a 440 da metà della parte
        change = (begin_frame + n / 2) / fps
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"color=c=black:s=64x48:r={rate}:d=2",
                        "-f", "lavfi", "-i", f"aevalsrc=0.5*sin(2*PI*t*if(lt(t\\,{change})\\,880\\,440)):d=2:s=48000",
                        "-vf", "geq=lum='40+4*N':cb=128:cr=128", "-c:v", "libx264", "-g", "250", "-bf", "3", "-crf", "1",
                        "-pix_fmt", "yuv420p", "-c:a", "aac", str(src)], check=True)
        self.patch(export, "EXPORTS", self.tmp / "export")
        self.patch(export, "OUT_DIR", self.tmp / "out")
        self.patch(export, "source_path", lambda uid: src)
        self.patch(export, "ext_audio_path", lambda uid: None)
        frames = export.frames_dir("job")
        frames.mkdir(parents=True)
        for i in range(n):   # sottotitolo solo sul primo fotogramma, a sinistra
            png_rgba(frames / f"f_{i}.png", 64, 48, lambda x: (255, 255, 255, 255 if i == 0 and x < 16 else 0))
        out = export.run_export("job", {"id": "x", "width": 64, "height": 48, "fps": fps, "start": begin_frame / fps,
                                        "duration": n / fps}, "v.mp4", lambda *a: None, n)["path"]
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", out, "-pix_fmt", "gray", "-f", "rawvideo", "-"],
                             capture_output=True, check=True).stdout
        size = 64 * 48
        self.assertEqual(len(raw), n * size)
        for k in range(n):
            self.assertAlmostEqual(raw[k * size + size // 2 + 48], (24 + 4 * (begin_frame + k)) * 255 / 219, delta=2, msg=(rate, k))
            self.assertEqual(raw[k * size + size // 2 + 4] > 200, k == 0, (rate, k))
        pcm = memoryview(subprocess.run(["ffmpeg", "-v", "error", "-i", out, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"],
                                        capture_output=True, check=True).stdout).cast("h")
        half = n / fps / 2

        def level(freq, a, b):
            s = pcm[int(a * 8000):int(b * 8000)]
            return 2 * abs(sum(v * cmath.exp(-2j * cmath.pi * freq * i / 8000) for i, v in enumerate(s))) / len(s) / 32768
        self.assertGreater(level(880, 0.02, half - 0.02), 0.35)
        self.assertLess(level(440, 0.02, half - 0.02), 0.05)
        self.assertGreater(level(440, half + 0.02, 2 * half - 0.02), 0.35)
        self.assertLess(level(880, half + 0.02, 2 * half - 0.02), 0.05)

    def test_exact_frames(self):
        for rate, begin in (("25", 7), ("24000/1001", 13), ("30000/1001", 17), ("60", 23)):
            with self.subTest(rate=rate):
                self.check(rate, begin)


@unittest.skipUnless(HAVE_FFMPEG, "ffmpeg non installato")
class SongExportTest(TmpCase):
    """Canzone separata (tono a 440 Hz) che non parte con il video, il cui audio è un tono a 880 Hz."""
    OWN, SONG = 880, 440

    def export_audio(self, song="sine=frequency=440:duration=1", video_sound=True, channels=2, **params):
        """Esporta 2 s di video e ritorna level(frequenza, da, a) = ampiezza media di quel tono nell'MP4 (0..1)."""
        src, wav = self.tmp / "source.mp4", self.tmp / "song.wav"
        own = ["-f", "lavfi", "-i", "sine=frequency=880:duration=2:sample_rate=48000"] if video_sound else []
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=gray:s=64x48:r=10:d=2", *own,
                        "-af", "volume=4", "-ac", "2", "-c:v", "libx264", "-preset", "ultrafast", str(src)], check=True)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", song,
                        "-af", "volume=4," + ("pan=stereo|c0=c0|c1=c0" if channels == 2 else "anull"), str(wav)], check=True)
        self.patch(export, "EXPORTS", self.tmp / "export")
        self.patch(export, "OUT_DIR", self.tmp / "out")
        self.patch(export, "source_path", lambda uid: src)
        self.patch(export, "ext_audio_path", lambda uid: wav)
        frames = export.frames_dir("job")
        frames.mkdir(parents=True)
        dur = params.get("duration", 2)
        for i in range(round(dur * 10)):
            png_rgba(frames / f"f_{i}.png", 64, 48, lambda x: (0, 0, 0, 0))
        out = export.run_export("job", {"id": "x", "width": 64, "height": 48, "fps": 10, "duration": 2, **params},
                                "v.mp4", lambda *a: None, round(dur * 10))["path"]
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", out, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"],
                             capture_output=True, check=True).stdout
        pcm = memoryview(raw).cast("h")

        def level(freq, start, end):
            s = pcm[int(start * 8000):int(end * 8000)]
            return 2 * abs(sum(v * cmath.exp(-2j * cmath.pi * freq * i / 8000) for i, v in enumerate(s))) / len(s) / 32768
        return level

    def assert_only(self, level, freq, start, end):
        other = self.SONG if freq == self.OWN else self.OWN
        self.assertGreater(level(freq, start, end), 0.35, (freq, start, end))
        self.assertLess(level(other, start, end), 0.01, (other, start, end))

    def test_intro_and_ending_keep_the_video_sound(self):
        level = self.export_audio(audioOffset=0.6, videoAudio=True)   # canzone da 0,6 a 1,6 s
        self.assert_only(level, self.OWN, 0.05, 0.58)
        self.assert_only(level, self.SONG, 0.62, 1.58)
        self.assert_only(level, self.OWN, 1.62, 1.95)

    def test_without_video_sound(self):
        level = self.export_audio(audioOffset=0.6)
        self.assertLess(level(self.OWN, 0.05, 0.58), 0.01)
        self.assert_only(level, self.SONG, 0.62, 1.58)

    def test_song_already_started(self):
        level = self.export_audio("aevalsrc=0.125*sin(2*PI*440*t)*gte(t\\,1):d=4", audioOffset=-1.0, videoAudio=True)
        self.assert_only(level, self.SONG, 0.05, 1.95)

    def test_mute_video(self):
        level = self.export_audio(video_sound=False, audioOffset=0.6, videoAudio=True)
        self.assertLess(level(self.SONG, 0.05, 0.58), 0.01)
        self.assert_only(level, self.SONG, 0.62, 1.58)

    def test_mono_song_is_not_quieter(self):
        levels = [self.export_audio(channels=c, audioOffset=0.6, videoAudio=True)(self.SONG, 0.7, 1.5) for c in (1, 2)]
        self.assertAlmostEqual(levels[0], levels[1], delta=0.02)

    def test_only_a_part(self):
        """Parte da 0,4 a 1,9 s: sigla fino a 0,6, canzone fino a 1,6, poi di nuovo il video."""
        level = self.export_audio(audioOffset=0.6, videoAudio=True, start=0.4, duration=1.5)
        self.assert_only(level, self.OWN, 0.03, 0.18)
        self.assert_only(level, self.SONG, 0.22, 1.18)
        self.assert_only(level, self.OWN, 1.22, 1.45)

    def test_part_after_the_song(self):
        level = self.export_audio(audioOffset=0, videoAudio=True, start=1.2, duration=0.8)   # canzone finita a 1 s
        self.assert_only(level, self.OWN, 0.05, 0.75)
        level = self.export_audio(audioOffset=0, start=1.2, duration=0.8)
        self.assertLess(level(self.OWN, 0.05, 0.75) + level(self.SONG, 0.05, 0.75), 0.01)

    def test_filter_only_when_needed(self):
        src, song = self.tmp / "v.mp4", self.tmp / "s.wav"
        self.patch(export, "audio_stream", lambda p: {"codec_name": "aac", "channels": 2})
        self.patch(export, "probe_audio", lambda p: {"duration": 10.0})
        self.assertEqual(export.song_filter(src, song, 0, True, 10), "")     # la canzone copre tutto: si copia com'è
        self.assertEqual(export.song_filter(src, song, 0, False, 20), "")
        self.assertEqual(export.song_filter(src, song, -2, True, 5), "[2:a:0]atrim=start=2.0000,asetpts=PTS-STARTPTS[a]")
        self.assertIn("amix", export.song_filter(src, song, 0, True, 20))    # canzone più corta: poi l'audio del video


if __name__ == "__main__":
    unittest.main()
