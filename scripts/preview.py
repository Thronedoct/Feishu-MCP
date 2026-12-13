"""Bounded, stdin-only previews. Never unpack archives onto the filesystem."""

import io
import json
import re
import os
import struct
import subprocess
from pathlib import Path
import sys
import zipfile
from xml.etree import ElementTree as ET

if sys.platform.startswith("linux"):
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (512 << 20, 512 << 20))
    resource.setrlimit(resource.RLIMIT_CPU, (8, 9))


def office(data):
    with zipfile.ZipFile(data) as z:
        if len(z.filelist) > 4096 or sum(e.file_size for e in z.filelist) > 64 << 20:
            raise ValueError("Archive exceeds preview limits")
        names = z.namelist()
        if len(set(names)) != len(names):
            raise ValueError("Ambiguous archive")

        def xml(name):
            raw = z.read(name)
            if b"<!DOCTYPE" in raw.upper() or b"\0" in raw:
                raise ValueError("Unsafe XML")
            return ET.fromstring(raw)

        def runs(node):
            return "".join(t.text or "" for t in node.findall(".//{*}t"))

        def paragraphs(name):
            for p in xml(name).iter():
                if p.tag.rsplit("}", 1)[-1] == "p":
                    yield "".join(
                        t.text or ""
                        for t in p.iter()
                        if t.tag.rsplit("}", 1)[-1] == "t"
                    )

        def numbered(pattern):
            return sorted(
                (n for n in names if re.fullmatch(pattern, n)),
                key=lambda n: int(re.search(r"\d+", n)[0]),
            )

        if "word/document.xml" in names:
            yield from paragraphs("word/document.xml")
        elif slides := numbered(r"ppt/slides/slide\d+\.xml"):
            for slide in slides:
                yield "[" + slide + "]"
                yield from paragraphs(slide)
        elif sheets := numbered(r"xl/worksheets/sheet\d+\.xml"):
            strings = (
                [runs(si) for si in xml("xl/sharedStrings.xml")]
                if "xl/sharedStrings.xml" in names
                else []
            )
            for sheet in sheets:
                yield "[" + sheet + "]"
                for row in xml(sheet).findall(".//{*}row"):
                    cells = []
                    for cell in row.findall("{*}c"):
                        value = cell.findtext("{*}v", "")
                        if cell.get("t") == "s":
                            value = strings[int(value)]
                        elif cell.get("t") == "inlineStr":
                            value = runs(cell)
                        elif not value and cell.find("{*}f") is not None:
                            value = "=" + cell.findtext("{*}f", "")
                        cells.append(cell.get("r", "") + "=" + value)
                    yield "\t".join(cells)
        else:
            raise ValueError("Unsupported archive")



def powerpoint(stream, depth=0):
    """Walk PowerPoint binary records, reading text atoms only. Never run macros."""
    if depth > 24:
        raise ValueError("PowerPoint nesting limit")
    pos = 0
    while pos + 8 <= len(stream):
        flags, kind, length = struct.unpack_from("<HHI", stream, pos)
        pos += 8
        end = pos + length
        if end > len(stream):
            raise ValueError("Truncated PowerPoint record")
        data = stream[pos:end]
        if kind in (4000, 4008):
            yield bytes(data).decode("utf-16-le" if kind == 4000 else "latin1")
        elif flags & 15 == 15:
            yield from powerpoint(data, depth + 1)
        pos = end


def legacy(raw):
    if os.getenv("FEISHU_LEGACY_OFFICE") != "true":
        raise ValueError("legacy reader disabled")
    import olefile

    with olefile.OleFileIO(io.BytesIO(raw)) as doc:
        if doc.exists("WordDocument"):
            return subprocess.run(
                ["antiword", "-m", "UTF-8.txt", "-"], input=raw,
                stdout=subprocess.PIPE, timeout=8, check=True,
            ).stdout.decode("utf8")
        if doc.exists("PowerPoint Document"):
            data = doc.openstream("PowerPoint Document").read()
            return "\n".join(powerpoint(memoryview(data)))
        if doc.exists("Workbook") or doc.exists("Book"):
            import xlrd
            workbook = xlrd.open_workbook(file_contents=raw, on_demand=True)
            rows = []
            for name in workbook.sheet_names():
                sheet = workbook.sheet_by_name(name)
                if sheet.nrows * sheet.ncols > 500000:
                    raise ValueError("Worksheet too large")
                rows.append("[" + name + "]")
                rows.extend("\t".join(map(str, sheet.row_values(i))) for i in range(sheet.nrows))
                workbook.unload_sheet(name)
            return "\n".join(rows)
    raise ValueError("Unknown legacy reader format")


def ocr(raw):
    import pypdfium2 as pdfium

    with pdfium.PdfDocument(raw) as doc:
        if len(doc) > 6:
            raise ValueError("OCR limit")
        for index in range(len(doc)):
            page = doc[index]
            width, height = page.get_size()
            scale = min(2.5, 2400 / max(width, height))
            image = page.render(scale=scale).to_pil()
            buf = io.BytesIO()
            image.save(buf, format="PNG")
            text = subprocess.run(
                ["tesseract", "stdin", "stdout", "-l", os.getenv("FEISHU_OCR_LANG") or "eng"],
                input=buf.getvalue(), stdout=subprocess.PIPE, check=True, timeout=12,
            ).stdout.decode("utf8")
            yield f"[{index+1}]\n{text}"
            page.close()


def preview():
    mode, offset, limit = sys.argv[1:]
    # Optional per-release dependencies. Resolve only relative to this installed script.
    readers = Path(__file__).resolve().parents[1] / "readers"
    if readers.is_dir():
        sys.path.append(str(readers / "python"))
        os.environ["PATH"] = str(readers / "usr/bin") + os.pathsep + os.environ.get("PATH", "")
        os.environ["LD_LIBRARY_PATH"] = str(readers / "usr/lib/x86_64-linux-gnu")
        os.environ["ANTIWORDHOME"] = str(readers / "usr/share/antiword")
        os.environ["TESSDATA_PREFIX"] = str(readers / "usr/share/tesseract-ocr/5/tessdata")
    raw = sys.stdin.buffer.read((20 << 20) + 1)
    if not raw or len(raw) > 20 << 20:
        raise ValueError("Invalid size")
    if mode == "image":
        from PIL import Image, ImageOps

        with Image.open(
            io.BytesIO(raw), formats=["PNG", "JPEG", "GIF", "WEBP"]
        ) as image:
            if image.width * image.height > 32_000_000:
                raise ValueError("Too many pixels")
            image.thumbnail((int(limit), int(limit)))
            ImageOps.exif_transpose(image).convert("RGB").save(
                sys.stdout.buffer, "JPEG", quality=85
            )
        return
    if mode == "ocr":
        if not raw.startswith(b"%PDF"):
            raise ValueError("OCR requires a PDF")
        text = "\n".join(ocr(raw))
    elif raw.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        text = legacy(raw)
    elif raw.startswith(b"PK"):
        text = "\n".join(office(io.BytesIO(raw)))
    elif raw.startswith(b"%PDF"):
        try:
            from pypdf import PdfReader
        except ImportError:
            from PyPDF2 import PdfReader
        reader = PdfReader(io.BytesIO(raw))
        text = "\n".join(p.extract_text() or "" for p in reader.pages)
    else:
        text = raw.decode("utf-8-sig")
        if "\0" in text:
            raise ValueError("Binary content")
    if len(text) > 2_000_000:
        raise ValueError('Text extraction limit')
    start, end = int(offset), int(offset) + int(limit)
    print(
        json.dumps(
            {
                "text": text[start:end],
                "nextOffset": end if end < len(text) else None,
                "total": len(text),
            }, ensure_ascii=False
        )
    )


if __name__ == "__main__":
    preview()
