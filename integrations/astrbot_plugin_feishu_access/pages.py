"""Render explicitly requested PDF pages in a short-lived worker."""

import asyncio
import base64
import json
import math
import sys
from contextlib import suppress
from io import BytesIO
from pathlib import Path


def check_pages(pages):
    if (
        not isinstance(pages, list)
        or not 1 <= len(pages) <= 3
        or any(type(page) is not int or page < 1 for page in pages)
        or len(set(pages)) != len(pages)
    ):
        raise ValueError("Choose 1–3 distinct page numbers starting at 1.")


def render(data, pages):
    # Optional private packages are visible only to this worker.
    sys.path.insert(0, str(Path(__file__).parent / "readers" / "python"))
    import pypdfium2 as pdfium

    check_pages(pages)
    images = []
    with pdfium.PdfDocument(data) as document:
        if max(pages) > len(document):
            return {"total": len(document), "error": "Page out of range."}
        for number in pages:
            page = document[number - 1]
            try:
                width, height = page.get_size()
                if not (0 < min(width, height) and math.isfinite(width + height)):
                    raise ValueError("Invalid page dimensions.")
                bitmap = page.render(scale=min(3, 1800 / max(width, height)))
                try:
                    buffer = BytesIO()
                    bitmap.to_pil().convert("RGB").save(buffer, "JPEG", quality=90)
                    images.append(base64.b64encode(buffer.getvalue()).decode("ascii"))
                finally:
                    bitmap.close()
            finally:
                page.close()
        return {"total": len(document), "images": images}


async def view_pages(data, pages):
    check_pages(pages)
    if b"%PDF-" not in data[:1024]:
        raise ValueError("Select a PDF in the current workspace.")
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-I",
        "-B",
        str(Path(__file__).resolve()),
        *map(str, pages),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        output, _ = await asyncio.wait_for(process.communicate(data), timeout=25)
    finally:
        if process.returncode is None:
            with suppress(ProcessLookupError):
                process.kill()
            await process.wait()
    if process.returncode:
        raise ValueError("PDF rendering failed. Check the PDF and the local renderer.")
    return json.loads(output)


if __name__ == "__main__":
    print(json.dumps(render(sys.stdin.buffer.read(), list(map(int, sys.argv[1:])))))
