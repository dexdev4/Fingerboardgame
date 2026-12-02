// Test videos of real people for the browser test: two photos from Google's MediaPipe test
// assets (a yoga "warrior" pose and a person standing), turned into short WebM clips with a slow
// pan/zoom (ffmpeg), so every frame is a fresh real image. Cached in tests/browser/.cache/.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CACHE = join(fileURLToPath(new URL(".", import.meta.url)), ".cache");
const ASSETS = "https://storage.googleapis.com/mediapipe-assets";

const CLIPS = {
  yoga: { image: "pose.jpg", vf: "scale=1280:-2,zoompan=z='1+0.08*on/90':x='iw/2-(iw/zoom/2)+20*sin(on/15)':y='ih/2-(ih/zoom/2)':d=90:s=1280x854:fps=30", frames: 90 },
  standing: { image: "male_full_height_hands.jpg", vf: "scale=-2:1280,zoompan=z='1.05-0.05*on/60':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)+10*sin(on/10)':d=60:s=816x1280:fps=30", frames: 60 },
};

export function ensureFixtures() {
  mkdirSync(CACHE, { recursive: true });
  const out = {};
  for (const [name, c] of Object.entries(CLIPS)) {
    const img = join(CACHE, c.image);
    const webm = join(CACHE, `${name}.webm`);
    if (!existsSync(img)) execFileSync("curl", ["-sSfL", "-o", img, `${ASSETS}/${c.image}`]);
    if (!existsSync(webm)) {
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-loop", "1", "-i", img, "-vf", `${c.vf},format=yuv420p`,
        "-frames:v", String(c.frames), "-c:v", "libvpx-vp9", "-b:v", "2M", "-deadline", "realtime", "-cpu-used", "8", webm]);
    }
    out[name] = webm;
  }
  return out;
}
