// Cut the ring's stills and short silent loops from media/<id>/film.mp4,
// at the times listed in films.js. Each still is also printed in the site's two
// colours, read from the top of style.css, so rerun this after changing those.
//   node tools/build_shots.mjs [film id]
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
const run = promisify(execFile), root = new URL("..", import.meta.url).pathname.replaceAll("%20", " ");
globalThis.window = {};
(0, eval)(readFileSync(root + "films.js", "utf8"));
const css = readFileSync(root + "style.css", "utf8");
const rgb = (name) => css.match(new RegExp(`--${name}: #(..)(..)(..)`)).slice(1).map((h) => parseInt(h, 16));
const ink = rgb("ink"), paper = rgb("paper");
const print = "format=gray,normalize=smoothing=0:strength=.7,eq=contrast=1.12,format=rgb24,lutrgb=" + ["r", "g", "b"].map((c, i) => `${c}=${ink[i]}+(${paper[i] - ink[i]})*val/255`).join(":");
const only = process.argv.slice(2).find((a) => !a.startsWith("--")), jobs = [];
for (const f of window.FILMS) if (!only || only === f.id) f.shots.forEach((t, n) => jobs.push([`${root}media/${f.id}/`, t, n + 1]));
const ff = (...a) => run("ffmpeg", ["-v", "error", "-y", ...a.map(String)]);
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let j; (j = jobs.shift());) {
    const [dir, t, n] = j;
    await ff("-ss", t, "-i", dir + "film.mp4", "-frames:v", 1, "-vf", "scale=720:-2", "-q:v", 4, `${dir}shot-${n}.jpg`);
    await ff("-i", `${dir}shot-${n}.jpg`, "-vf", print, "-q:v", 4, `${dir}print-${n}.jpg`);
    if (process.argv.includes("--stills")) continue;
    await ff("-ss", t, "-t", 5, "-i", dir + "film.mp4", "-an", "-vf", "scale=960:-2", "-c:v", "libx264", "-preset", "fast",
      "-crf", 27, "-pix_fmt", "yuv420p", "-movflags", "+faststart", `${dir}shot-${n}.mp4`);
  }
}));
