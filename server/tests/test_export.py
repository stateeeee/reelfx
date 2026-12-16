"""Test dell'export MP4 (server/export.py): filtergraph e codifica reale con ffmpeg (saltato se ffmpeg manca).

Esecuzione: cd server && python3 -m unittest discover -s tests -v
"""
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


if __name__ == "__main__":
    unittest.main()
