"""Split music_index.json into a slim library.json and resized cover files.

usage: python3 scripts/build_library.py music_index.json library.json [artist-images-dir]
Covers go to public/art/<hash>-{112,512}.jpg, artist photos to public/art/artist-<hash>-400.jpg.
The directory holds the originals named by `artistImage`; photos made earlier are kept without it. Run build_posters.py first when music videos were added. Upload library.json to R2 afterwards.
"""
import base64
import hashlib
import io
import json
import pathlib
import sys

from PIL import Image, ImageOps

ART = pathlib.Path(__file__).parent.parent / "public" / "art"


def save_cover(cover):
    """Writes both sizes once per distinct image and returns its id, or None without a cover."""
    if not cover or not cover.get("data"):
        return None
    raw = base64.b64decode(cover["data"])
    art = hashlib.sha256(raw).hexdigest()[:16]
    if not (ART / f"{art}-512.jpg").exists():
        img = Image.open(io.BytesIO(raw)).convert("RGB")
        for size in (112, 512):
            # Square crop: OS media panels and the UI both show square art.
            ImageOps.fit(img, (size, size), Image.Resampling.LANCZOS).save(
                ART / f"{art}-{size}.jpg", quality=82, optimize=True)
    return art


def poster_id(video):
    """Name of the still that scripts/build_posters.py makes for a music video."""
    return "mv-" + hashlib.sha256(video.encode()).hexdigest()[:16]


def save_artist(path, originals):
    """Artist photo id, or None when neither the original nor an earlier result is there."""
    name = path.removeprefix("/")
    art = "artist-" + hashlib.sha256(name.encode()).hexdigest()[:16]
    out = ART / f"{art}-400.jpg"
    if not out.exists():
        if not originals or not (originals / name).exists():
            return None
        img = ImageOps.exif_transpose(Image.open(originals / name)).convert("RGB")
        ImageOps.fit(img, (400, 400), Image.Resampling.LANCZOS, centering=(0.5, 0.3)).save(out, quality=82, optimize=True)
    return art


src, dst, *rest = sys.argv[1:]
originals = pathlib.Path(rest[0]) if rest else None
ART.mkdir(parents=True, exist_ok=True)
tracks = []
artists = {}  # the photo's file name is the artist's name
for t in json.loads(pathlib.Path(src).read_text("utf-8")):
    key = t["path"].removeprefix("/")  # R2 keys have no leading slash
    if t["artistImage"]:
        artists[pathlib.PurePath(t["artistImage"]).stem] = save_artist(t["artistImage"], originals)
    mv = t["video"].removeprefix("/") if t["video"] else None
    tracks.append({
        "title": t["title"] or key, "artist": t["artist"] or "", "album": t["album"] or "",
        "duration": t["duration"] or 0, "key": key, "added": t["date"], "art": save_cover(t["cover"]),
        "lrc": t["lrc"].removeprefix("/") if t["lrc"] else None,
        "mv": mv, "poster": poster_id(mv) if mv and (ART / f"{poster_id(mv)}-480.jpg").exists() else None,
    })
assert all((ART / f"{t['art']}-112.jpg").exists() for t in tracks if t["art"])
pathlib.Path(dst).write_text(json.dumps({"tracks": tracks, "artists": {k: v for k, v in artists.items() if v}}, ensure_ascii=False), "utf-8")
print(len(tracks), "tracks,", sum(1 for t in tracks if not t["art"]), "without art,", sum(1 for v in artists.values() if v), "of", len(artists), "artist photos")
