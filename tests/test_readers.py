import io
import json
import os
import struct
import subprocess
import sys
import unittest
import zipfile
from pathlib import Path

import xlwt
from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas

from scripts.preview import powerpoint


def extract(raw, mode="text", limit=1000):
    path = Path(__file__).resolve().parents[1] / "scripts" / "preview.py"
    return subprocess.run(
        [sys.executable, "-I", "-X", "utf8", str(path), mode, "0", str(limit)],
        input=raw, capture_output=True, timeout=35,
        env={**os.environ, "FEISHU_LEGACY_OFFICE": "true", "FEISHU_OCR_LANG": "eng"},
    )


class ReaderTest(unittest.TestCase):
    def test_office(self):
        for part in ["word/document.xml", "ppt/slides/slide1.xml"]:
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as archive:
                archive.writestr(part, "<root><p><t>飞书</t></p></root>")
            self.assertIn("飞书", json.loads(extract(buf.getvalue()).stdout)["text"])

    def test_legacy_excel(self):
        data = io.BytesIO()
        book = xlwt.Workbook()
        book.add_sheet("Sheet1").write(0, 0, "Cell text")
        book.save(data)
        self.assertIn("Cell text", json.loads(extract(data.getvalue()).stdout)["text"])

    def test_powerpoint_records(self):
        text = "旧版演示".encode("utf-16-le")
        atom = struct.pack("<HHI", 0, 4000, len(text)) + text
        record = struct.pack("<HHI", 15, 1000, len(atom)) + atom
        self.assertEqual(list(powerpoint(record)), ["旧版演示"])
        with self.assertRaises(ValueError):
            list(powerpoint(record[:-1]))

    def test_pdf_text_and_scan(self):
        data = io.BytesIO()
        pdf = Canvas(data, pagesize=(600, 140))
        pdf.drawString(10, 80, "Selectable text")
        pdf.save()
        self.assertIn("Selectable", json.loads(extract(data.getvalue()).stdout)["text"])
        image = Image.new("RGB", (1200, 280), "white")
        ImageDraw.Draw(image).text((80, 60), "DOCUMENT SAMPLE", font=ImageFont.load_default(size=90), fill="black")
        scan = io.BytesIO()
        pdf = Canvas(scan, pagesize=(600, 140))
        pdf.drawImage(ImageReader(image), 0, 0, 600, 140)
        pdf.save()
        result = extract(scan.getvalue(), "ocr")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("DOCUMENT", json.loads(result.stdout)["text"].upper())

    def test_invalid_file(self):
        self.assertNotEqual(extract(b"PKbroken").returncode, 0)
