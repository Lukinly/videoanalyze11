#!/usr/bin/env python3
"""Read subtitles or audio for one public Bilibili video part."""

import asyncio
import json
import os
import re
import sys

import aiohttp
from bilibili_api import video

MAX_AUDIO_BYTES = 512 * 1024 * 1024
HEADERS = {
    "User-Agent": "Mozilla/5.0",
    "Origin": "https://www.bilibili.com",
    "Referer": "https://www.bilibili.com/",
}


async def subtitle(item: video.Video, page_index: int):
    pages = await item.get_pages()
    if page_index >= len(pages):
        raise RuntimeError("requested Bilibili part is unavailable")
    player = await item.get_player_info(cid=pages[page_index]["cid"])
    tracks = player.get("subtitle", {}).get("subtitles", [])
    if not tracks:
        print(json.dumps({"items": []}, ensure_ascii=False))
        return
    track = next((entry for entry in tracks if "zh" in entry.get("lan", "").lower()), tracks[0])
    url = track.get("subtitle_url", "")
    if url.startswith("//"):
        url = "https:" + url
    async with aiohttp.ClientSession(headers=HEADERS) as session:
        async with session.get(url, timeout=aiohttp.ClientTimeout(total=30)) as response:
            response.raise_for_status()
            payload = await response.json()
    print(json.dumps({"items": payload.get("body", [])}, ensure_ascii=False))


async def audio(item: video.Video, page_index: int, output_dir: str):
    pages = await item.get_pages()
    cid = pages[page_index]["cid"]
    os.makedirs(output_dir, exist_ok=True)
    target = os.path.join(output_dir, "source.m4a")
    partial = target + ".part"
    timeout = aiohttp.ClientTimeout(total=300, connect=12, sock_read=30)
    async with aiohttp.ClientSession(headers=HEADERS, trust_env=True, timeout=timeout) as session:
        # Resolve the signed media URLs and fetch their bytes over the same transport.
        async with session.get("https://api.bilibili.com/x/player/playurl", params={
            "bvid": item.get_bvid(), "cid": cid, "fnval": 16
        }) as response:
            response.raise_for_status()
            payload = await response.json()
        tracks = (payload.get("data") or {}).get("dash", {}).get("audio") or []
        if not tracks:
            raise RuntimeError("public audio stream is unavailable")
        track = min(tracks, key=lambda entry: entry["bandwidth"])
        urls = dict.fromkeys([track["baseUrl"], *(track.get("backupUrl") or [])])
        for url in urls:
            try:
                total = 0
                with open(partial, "wb") as handle:
                    while True:
                        end = total + 1024 * 1024 - 1
                        async with session.get(url, headers={"Range": f"bytes={total}-{end}"}) as response:
                            response.raise_for_status()
                            expected = None
                            if response.status == 206:
                                match = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", response.headers.get("Content-Range", ""))
                                if not match:
                                    raise aiohttp.ClientPayloadError("invalid media range")
                                start, last, expected = map(int, match.groups())
                                if start != total or not start <= last <= end or last >= expected:
                                    raise aiohttp.ClientPayloadError("unexpected media range")
                                if expected > MAX_AUDIO_BYTES:
                                    raise RuntimeError("audio exceeds 512 MiB limit")
                            elif total or response.status != 200:
                                raise aiohttp.ClientPayloadError("media range was ignored")
                            async for chunk in response.content.iter_chunked(1024 * 1024):
                                total += len(chunk)
                                if total > MAX_AUDIO_BYTES:
                                    raise RuntimeError("audio exceeds 512 MiB limit")
                                handle.write(chunk)
                            if expected is not None and total != last + 1:
                                raise aiohttp.ClientPayloadError("incomplete media range")
                            if expected is None or total == expected:
                                break
                if total:
                    os.replace(partial, target)
                    return
            except (aiohttp.ClientError, asyncio.TimeoutError):
                continue
            finally:
                if os.path.exists(partial):
                    os.remove(partial)
    raise RuntimeError("Bilibili audio download failed on all provided CDN URLs")



async def frames(item: video.Video, page_index: int):
    download = await item.get_download_url(page_index=page_index)
    streams = download.get("dash", {}).get("video", [])
    if streams:
        candidates = [stream for stream in streams if stream.get("height", 0) <= 720] or streams
        stream = min(candidates, key=lambda entry: entry.get("bandwidth", 0))
        url = stream.get("baseUrl") or stream.get("base_url")
    else:
        # A single progressive stream can also be sought by FFmpeg.
        parts = download.get("durl", [])
        url = parts[0].get("url") if len(parts) == 1 else None
    if not url:
        raise RuntimeError("public video stream is unavailable")
    print(json.dumps({"url": url, "http_headers": HEADERS}))


async def main():
    if len(sys.argv) not in (4, 5) or sys.argv[1] not in ("subtitle", "audio", "frames"):
        raise RuntimeError("usage: bilibili-part.py subtitle|audio|frames BVID PART [OUTPUT_DIR]")
    mode, bvid, part_text = sys.argv[1:4]
    page_index = int(part_text) - 1
    if page_index < 0:
        raise RuntimeError("part must be positive")
    item = video.Video(bvid=bvid)
    if mode == "subtitle":
        await subtitle(item, page_index)
    elif mode == "frames":
        await frames(item, page_index)
    elif len(sys.argv) == 5:
        await audio(item, page_index, sys.argv[4])
    else:
        raise RuntimeError("audio mode requires OUTPUT_DIR")


if __name__ == "__main__":
    asyncio.run(main())
