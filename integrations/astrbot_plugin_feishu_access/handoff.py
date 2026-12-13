"""Move files between a private MCP transfer and the current workspace."""

import asyncio
import json
import os
import shutil
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

DOWNLOADS = {"download_feishu_attachments", "download_feishu_table_export"}
IMPORT = "import_feishu_table_file"
IMAGES = "upload_and_bind_image_to_block"
MAX_UPLOAD = 20 * 1024 * 1024


@contextmanager
def staging(root: Path):
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    directory = root / f"astrbot-{uuid4().hex}"
    directory.mkdir(mode=0o700)
    try:
        yield directory
    finally:
        # Successful downloads have already moved to the workspace.
        if directory.exists():
            shutil.rmtree(directory)


def workspace_file(workspace: Path, path: str, opener, limit=MAX_UPLOAD):
    """Use AstrBot's no-follow reader even for callers with host access."""
    source = workspace / path
    if not path or ".." in source.parts or not source.is_relative_to(workspace):
        raise ValueError("Choose a file in the current workspace.")
    with os.fdopen(opener(str(source), (workspace,), access="read"), "rb") as f:
        data = f.read(limit + 1)
    if not data or len(data) > limit:
        raise ValueError(
            f"Expected a non-empty file of at most {limit // 1048576} MiB."
        )
    return data


def prepare_upload(name, args, workspace, stage, opener):
    def stage_file(path, directory):
        data = workspace_file(workspace, path, opener)
        destination = directory / Path(path).name
        destination.write_bytes(data)
        return str(destination.relative_to(stage))

    if name == IMPORT:
        return {**args, "localPath": stage_file(args["localPath"], stage)}
    images = []
    for index, image in enumerate(args["images"]):
        path = image["imagePathOrUrl"]
        if not path.startswith(("http://", "https://")):
            directory = stage / str(index)
            directory.mkdir()
            path = stage_file(path, directory)
        images.append({**image, "imagePathOrUrl": path})
    return {**args, "images": images}


def publish(payload, stage, workspace):
    """Publish one complete batch atomically. Never overwrite a previous batch."""
    items = payload.get("results", [payload])
    files = [item for item in items if "localPath" in item]
    if not files and not payload.get("downloaded"):
        return  # Empty Base page or confirmation preview.
    if len(files) != payload.get("downloaded", 1):
        raise ValueError("Incomplete batch.")
    names = set()
    destination = workspace / f"feishu-{uuid4().hex}"
    for item in files:
        source = Path(item["localPath"])
        if source.parent != stage or source.is_symlink() or not source.is_file():
            raise ValueError("Invalid file returned by the transfer.")
        info = source.stat()
        if info.st_nlink != 1 or info.st_size != item["bytes"]:
            raise ValueError("Incomplete file returned by the transfer.")
        names.add(source.name)
        item["localPath"] = str(destination / source.name)
    if len(names) != len(files) or names != {p.name for p in stage.iterdir()}:
        raise ValueError("Unexpected transfer contents.")
    workspace.mkdir(mode=0o700, parents=True, exist_ok=True)
    stage.rename(destination)


async def exchange(name, args, root, workspace, opener, invoke):
    """Only the plugin chooses the staging ID. No user-controlled directory."""
    with staging(root) as stage:
        if name in (IMPORT, IMAGES):
            args = await asyncio.to_thread(
                prepare_upload, name, args, workspace, stage, opener
            )
        result = await invoke(**(args | {"workspaceTransfer": stage.name}))
        if name in DOWNLOADS and not result.isError:
            (block,) = result.content
            payload = json.loads(block.text)
            publish(payload, stage, workspace)
            block.text = json.dumps(payload, ensure_ascii=False)
        return result
