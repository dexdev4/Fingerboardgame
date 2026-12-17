// Test videos of real people for the browser test, cached in tests/browser/.cache/:
//  - two photos from Google's MediaPipe test assets (a yoga "warrior" pose and a person standing),
//    turned into short WebM clips with a slow pan/zoom (ffmpeg), so every frame is a fresh image;
//  - both photos side by side in one clip (two people: the yoga pose on the left, the person
//    standing on the right), for tracking two people;
//  - a person walking (Intel IoT DevKit sample videos, CC BY 4.0) as a Y4M file that Chromium's
//    fake camera plays, to test recording real movement. They walk away from the camera, so the
//    face is never clearly visible (that used to crash the solver).

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CACHE = join(fileURLToPath(new URL(".", import.meta.url)), ".cache");
const ASSETS = "https://storage.googleapis.com/mediapipe-assets";

const CLIPS = {
  yoga: { image: "pose.jpg", vf: "scale=1280:-2,zoompan=z='1+0.08*on/90':x='iw/2-(iw/zoom/2)+20*sin(on/15)':y='ih/2-(ih/zoom/2)':d=90:s=1280x854:fps=30", frames: 90 },
  // The same yoga pose with the legs cropped out of the picture (only the upper body is seen).
  yogaUpper: { image: "pose.jpg", vf: "crop=iw:ih*0.70:0:0,scale=1280:-2,zoompan=z='1+0.05*on/60':x='iw/2-(iw/zoom/2)+15*sin(on/12)':y='ih/2-(ih/zoom/2)':d=60:s=1280x598:fps=30", frames: 60 },
  standing: { image: "male_full_height_hands.jpg", vf: "scale=-2:1280,zoompan=z='1.05-0.05*on/60':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)+10*sin(on/10)':d=60:s=816x1280:fps=30", frames: 60 },
};

const WALK_URL = "https://raw.githubusercontent.com/intel-iot-devkit/sample-videos/master/worker-zone-detection.mp4";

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
  out.duo = join(CACHE, "duo.webm");
  if (!existsSync(out.duo)) {
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-loop", "1", "-i", join(CACHE, CLIPS.yoga.image), "-loop", "1", "-i", join(CACHE, CLIPS.standing.image),
      "-filter_complex", "[0]scale=-2:720[a];[1]scale=-2:720[b];[a][b]hstack=inputs=2,scale=1280:-2,zoompan=z='1+0.04*on/60':x='iw/2-(iw/zoom/2)+12*sin(on/12)':y='ih/2-(ih/zoom/2)':d=60:s=1280x598:fps=30,format=yuv420p",
      "-frames:v", "60", "-c:v", "libvpx-vp9", "-b:v", "2M", "-deadline", "realtime", "-cpu-used", "8", out.duo]);
  }
  const walkSrc = join(CACHE, "worker-zone-detection.mp4");
  out.walkCamera = join(CACHE, "walk.y4m");
  if (!existsSync(walkSrc)) execFileSync("curl", ["-sSfL", "-o", walkSrc, WALK_URL]);
  if (!existsSync(out.walkCamera)) {
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", "4.5", "-t", "4", "-i", walkSrc,
      "-vf", "scale=640:360,fps=30", "-pix_fmt", "yuv420p", out.walkCamera]);
  }
  return out;
}
