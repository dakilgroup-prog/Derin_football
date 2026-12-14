"""
Edge "Read Aloud" neural voices for the players (free, no key), run by server/tts.mjs as one long-lived child.
Uses the edge-tts package (https://github.com/rany2/edge-tts), installed in its own venv by scripts/deploy_fpo.sh;
when Microsoft changes the service, `pip install -U edge-tts` there is the fix.

Protocol: one JSON object per line on stdin {"id", "voice", "text", "rate": "+0%", "pitch": "+0Hz"};
on stdout, one per line, {"id", "chunk": base64 MP3 piece} as the audio comes, then {"id", "done": true} or
{"id", "error"}. Streaming lets the server answer within the game's 5 s wait even for long lines. Requests run
concurrently.
"""
import asyncio
import base64
import json
import sys

import edge_tts


async def speak(req):
    rid = req.get("id")
    comm = edge_tts.Communicate(req["text"], req["voice"], rate=req.get("rate", "+0%"), pitch=req.get("pitch", "+0Hz"))
    size = 0
    async for chunk in comm.stream():
        if chunk["type"] == "audio" and chunk["data"]:
            size += len(chunk["data"])
            reply({"id": rid, "chunk": base64.b64encode(chunk["data"]).decode("ascii")})
    return size


def reply(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


async def handle(line):
    try:
        req = json.loads(line)
    except ValueError:
        return
    rid = req.get("id")
    try:
        size = await asyncio.wait_for(speak(req), 20)
        reply({"id": rid, "done": True} if size >= 200 else {"id": rid, "error": "empty audio"})
    except Exception as e:  # noqa: BLE001 - every failure goes back to the caller, the worker keeps running
        reply({"id": rid, "error": f"{type(e).__name__}: {str(e)[:200]}"})


async def main():
    loop = asyncio.get_running_loop()
    tasks = set()
    while True:
        # a thread read works on every platform (asyncio pipes on stdin do not on Windows)
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line:
            break
        if line.strip():
            t = asyncio.create_task(handle(line))
            tasks.add(t)
            t.add_done_callback(tasks.discard)
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)


if __name__ == "__main__":
    asyncio.run(main())
