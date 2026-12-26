#!/usr/bin/env python3
"""Turn one finished film into everything the site needs.

    python3 tools/build_media.py <id> <path to video>

Writes media/<id>/film.mp4, poster.jpg, strip.jpg (timeline thumbnails) and
scrub-*.jpg (one frame per second, 16 to a sheet), then updates media.js with
the length and the audio waveform. Then add the film's words in films.js.
Needs ffmpeg.
"""
import array, fcntl, json, math, pathlib, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
STRIP_EVERY = 4      # seconds between timeline thumbnails
PEAKS_PER_SEC = 5    # waveform resolution


def ff(*args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], check=True)


def main(fid, src, poster_at=None):
    out = ROOT / "media" / fid
    out.mkdir(parents=True, exist_ok=True)
    dur = float(subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", src]))
    fit = "scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2"

    # 1080p H.264. A keyframe every second keeps seeking quick; the bitrate cap
    # keeps a 3-minute film under GitHub's 100 MB file limit.
    ff("-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-vf", fit + ",format=yuv420p",
       "-c:v", "libx264", "-preset", "fast", "-crf", "22", "-maxrate", "3500k", "-bufsize", "7000k",
       "-force_key_frames", "expr:gte(t,n_forced*1)", "-c:a", "aac", "-b:a", "160k", "-ac", "2",
       "-map_metadata", "-1", "-movflags", "+faststart", out / "film.mp4")

    film = out / "film.mp4"
    cell = lambda w, h: f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:-1:-1"
    for old in out.glob("scrub-*.jpg"):
        old.unlink()
    ff("-i", film, "-vf", f"fps=1,{cell(480, 270)},tile=4x4", "-q:v", "6", out / "scrub-%d.jpg")
    n = max(1, math.ceil(dur / STRIP_EVERY))
    ff("-i", film, "-vf", f"fps=1/{STRIP_EVERY},{cell(224, 126)},tile=8x{math.ceil(n / 8)}",
       "-frames:v", "1", "-q:v", "4", out / "strip.jpg")
    ff("-ss", poster_at if poster_at is not None else dur * .1, "-i", film,
       "-frames:v", "1", "-vf", "scale=1280:-2", "-q:v", "4", out / "poster.jpg")

    rate = 8000
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", film, "-ac", "1", "-ar", str(rate),
                          "-f", "s16le", "-"], capture_output=True).stdout
    pcm = array.array("h", raw[:len(raw) // 2 * 2])
    step = rate // PEAKS_PER_SEC
    rms = [math.sqrt(sum(v * v for v in pcm[i:i + step:4]) / max(1, len(pcm[i:i + step:4])))
           for i in range(0, len(pcm), step)]
    top = sorted(rms)[int(len(rms) * .98)] if rms else 1
    peaks = "".join("0123456789abcdefghijklmnopqrstuvwxyz"[min(35, round(35 * v / (top or 1)))] for v in rms)

    path = ROOT / "media.js"
    with open(ROOT / "tools" / ".lock", "w") as lock:      # safe to run several at once
        fcntl.flock(lock, fcntl.LOCK_EX)
        data = json.loads(path.read_text().split("=", 1)[1].rstrip("; \n")) if path.exists() else {}
        data[fid] = {"dur": round(dur, 2), "peaks": peaks}
        path.write_text("// Written by tools/build_media.py\nwindow.MEDIA = "
                        + json.dumps(data, indent=1) + ";\n")
    print(fid, f"{dur:.0f}s", f"{film.stat().st_size / 1e6:.0f} MB")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2], float(sys.argv[3]) if len(sys.argv) > 3 else None)
