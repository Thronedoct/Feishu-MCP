import asyncio
import base64
import json
import os
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace

from PIL import Image
from reportlab.pdfgen.canvas import Canvas

from integrations.astrbot_plugin_feishu_access.handoff import (
    IMAGES,
    IMPORT,
    exchange,
    workspace_file,
)
from integrations.astrbot_plugin_feishu_access.pages import check_pages, view_pages

DOWNLOAD = "download_feishu_attachments"
EXPORT = "download_feishu_table_export"


def reply(payload):
    block = SimpleNamespace(text=json.dumps(payload))
    return SimpleNamespace(content=[block], isError=False)


def opener(path, roots, *, access):
    if (
        Path(path).is_symlink()
        or access != "read"
        or not Path(path).is_relative_to(roots[0])
    ):
        raise PermissionError()
    return os.open(path, os.O_RDONLY | getattr(os, "O_BINARY", 0))


class WorkspaceTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.stage = self.root / "transfers"
        self.a, self.b = self.root / "a", self.root / "b"

    async def invoke(self, name, workspace, callback, **args):
        result = await exchange(name, args, self.stage, workspace, opener, callback)
        return json.loads(result.content[0].text)

    async def test_concurrent_downloads_and_partial_failures(self):
        async def download(workspaceTransfer, content):
            self.assertNotEqual(workspaceTransfer, "forged")
            file = self.stage / workspaceTransfer / "报价表.csv"
            file.write_bytes(content)
            await asyncio.sleep(0)
            return reply(
                {
                    "results": [
                        {"localPath": str(file), "bytes": len(content)},
                        {"error": "denied"},
                    ],
                    "failed": 1,
                    "downloaded": 1,
                    "retryIndices": [1],
                }
            )

        results = await asyncio.gather(
            *(
                self.invoke(
                    DOWNLOAD,
                    workspace,
                    download,
                    workspaceTransfer="forged",
                    content=data,
                )
                for workspace, data in [(self.a, b"x"), (self.b, b"y"), (self.a, b"z")]
            )
        )
        for result, (workspace, data) in zip(
            results, [(self.a, b"x"), (self.b, b"y"), (self.a, b"z")]
        ):
            path = result["results"][0]["localPath"]
            self.assertEqual(workspace_file(workspace, path, opener), data)
            self.assertEqual(result["retryIndices"], [1])
            self.assertEqual(result["results"][1], {"error": "denied"})
        self.assertEqual(list(self.stage.iterdir()), [])
        with self.assertRaises(ValueError):
            workspace_file(self.b, results[0]["results"][0]["localPath"], opener)

    async def test_export_and_import_round_trip(self):
        async def export(workspaceTransfer):
            path = self.stage / workspaceTransfer / "test.csv"
            path.write_bytes(b"a,b")
            return reply({"localPath": str(path), "bytes": 3})

        result = await self.invoke(EXPORT, self.a, export)
        file = Path(result["localPath"])
        file.write_bytes(b"x,y")

        async def upload(workspaceTransfer, localPath):
            self.assertEqual(
                (self.stage / workspaceTransfer / localPath).read_bytes(), b"x,y"
            )
            return reply({"ticket": "ok"})

        for path in [file, file.relative_to(self.a)]:
            self.assertEqual(
                await self.invoke(IMPORT, self.a, upload, localPath=str(path)),
                {"ticket": "ok"},
            )
        for path in [file, Path("..") / file.relative_to(self.root)]:
            with self.assertRaises(ValueError):
                await self.invoke(IMPORT, self.b, upload, localPath=str(path))
        self.assertEqual(list(self.stage.iterdir()), [])

    async def test_image_upload_handles_duplicate_names_and_urls(self):
        images = []
        for group in ["one", "two"]:
            (self.a / group).mkdir(parents=True)
            (self.a / group / "img.png").write_bytes(group.encode())
            images.append({"imagePathOrUrl": group + "/img.png"})
        url = "https://example.invalid/image"
        images.append({"imagePathOrUrl": url})

        async def send(workspaceTransfer, images):
            root = self.stage / workspaceTransfer
            self.assertEqual(
                [(root / item["imagePathOrUrl"]).read_bytes() for item in images[:2]],
                [b"one", b"two"],
            )
            self.assertEqual(images[2]["imagePathOrUrl"], url)
            return reply({"count": 3})

        await self.invoke(IMAGES, self.a, send, images=images)
        self.assertEqual(images[0]["imagePathOrUrl"], "one/img.png")
        self.assertEqual(list(self.stage.iterdir()), [])

    async def test_invalid_response_and_cancellation_do_not_publish(self):
        async def unsafe(workspaceTransfer):
            return reply({"localPath": str(self.root / "other"), "bytes": 1})

        async def cancel(workspaceTransfer):
            (self.stage / workspaceTransfer / "partial").write_bytes(b"x")
            raise asyncio.CancelledError

        for callback, error in [(unsafe, ValueError), (cancel, asyncio.CancelledError)]:
            with self.assertRaises(error):
                await self.invoke(EXPORT, self.a, callback)
        self.assertFalse(self.a.exists())
        self.assertEqual(list(self.stage.iterdir()), [])

    async def test_preview_and_empty_batch(self):
        for payload in [{"confirmation": "example"}, {"results": [], "has_more": True}]:

            async def invoke(workspaceTransfer, payload=payload):
                return reply(payload)

            self.assertEqual(await self.invoke(EXPORT, self.a, invoke), payload)
        self.assertFalse(self.a.exists())

    async def test_incomplete_batch_is_not_reported_as_success(self):
        async def incomplete(workspaceTransfer):
            path = self.stage / workspaceTransfer / "file"
            path.write_bytes(b"x")
            return reply(
                {"downloaded": 2, "results": [{"localPath": str(path), "bytes": 1}]}
            )

        with self.assertRaises(ValueError):
            await self.invoke(DOWNLOAD, self.a, incomplete)
        self.assertFalse(self.a.exists())
        self.assertEqual(list(self.stage.iterdir()), [])

    async def test_limits_and_failed_mcp_result(self):
        self.a.mkdir()
        (self.a / "large").write_bytes(b"xx")
        with self.assertRaises(ValueError):
            workspace_file(self.a, "large", opener, limit=1)

        async def denied(workspaceTransfer):
            result = reply({"code": 403})
            result.isError = True
            return result

        self.assertEqual(await self.invoke(DOWNLOAD, self.a, denied), {"code": 403})
        self.assertEqual(list(self.stage.iterdir()), [])

    async def test_visual_pages_preserve_order(self):
        data = BytesIO()
        pdf = Canvas(data, pagesize=(400, 300))
        for color in ["red", "blue"]:
            pdf.setFillColor(color)
            pdf.rect(0, 0, 400, 300, fill=1)
            pdf.showPage()
        pdf.save()
        result = await view_pages(data.getvalue(), [2, 1])
        self.assertEqual(result["total"], 2)
        colors = []
        for page in result["images"]:
            with Image.open(BytesIO(base64.b64decode(page))) as img:
                self.assertLessEqual(max(img.size), 1800)
                colors.append(img.getpixel((60, 60)))
        self.assertGreater(colors[0][2], 240)
        self.assertGreater(colors[1][0], 240)
        self.assertIn("error", await view_pages(data.getvalue(), [3]))

    async def test_invalid_page_selection(self):
        for pages in [[1, 2, 3, 4], [1, 1], [False], ["1"], [], [0]]:
            with self.assertRaises(ValueError):
                check_pages(pages)
        with self.assertRaises(ValueError):
            await view_pages(b"invalid", [1])
        with self.assertRaises(ValueError):
            await view_pages(b"%PDF-corrupt", [1])
