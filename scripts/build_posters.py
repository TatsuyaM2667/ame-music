"""Grab one still from each music video into public/art/mv-<hash>-480.jpg. Existing stills are kept.

usage: python3 scripts/build_posters.py music_index.json <folder or URL prefix holding the videos>
"""
import concurrent.futures
import hashlib
import json
import pathlib
import subprocess
import sys
import urllib.parse

ART = pathlib.Path(__file__).parent.parent / "public" / "art"
index, source = sys.argv[1:]


def grab(track):
    key = track["video"].removeprefix("/")
    # Same name as poster_id() in build_library.py.
    out = ART / f"mv-{hashlib.sha256(key.encode()).hexdigest()[:16]}-480.jpg"
    if out.exists():
        return True
    url = source + urllib.parse.quote(key, safe="") if "://" in source else str(pathlib.Path(source) / key)
    # A third of the way in skips title cards; `thumbnail` then picks the most typical of 40 frames.
    subprocess.run(["ffmpeg", "-v", "error", "-ss", str((track["duration"] or 90) / 3), "-i", url, "-map", "0:v:0", "-frames:v", "1",
                    "-vf", "thumbnail=40,scale=480:270:force_original_aspect_ratio=increase,crop=480:270", "-q:v", "4", "-y", str(out)],
                   stdin=subprocess.DEVNULL, timeout=60, check=False)
    return out.exists()


videos = [t for t in json.loads(pathlib.Path(index).read_text("utf-8")) if t["video"]]
with concurrent.futures.ThreadPoolExecutor(6) as pool:
    done = list(pool.map(grab, videos))
print(sum(done), "of", len(done), "stills")
print("missing:", [t["video"] for t, ok in zip(videos, done) if not ok])
