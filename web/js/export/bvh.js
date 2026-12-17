// BVH export: the classic motion-capture text format (Blender, Maya, MotionBuilder, Cascadeur,
// iClone, retargeting tools). Units: centimetres. Rotation channels Z X Y on every joint
// (R = Rz · Rx · Ry), plus position channels on the root.

import { BONES, CHILDREN, END_SITES, OFFSETS } from "../motion/skeleton.js";
import { eulerCurves } from "./clip.js";

const CM = 100;
const f6 = (v) => (Math.abs(v) < 5e-7 ? "0.000000" : v.toFixed(6));

/** Export a solved clip as BVH text. */
export function exportBVH(clip) {
  const lines = ["HIERARCHY"];
  const order = []; // joints in the order their channels appear in MOTION
  const write = (b, depth) => {
    const pad = "  ".repeat(depth);
    const [name] = BONES[b];
    const off = b === 0 ? [0, 0, 0] : OFFSETS[b];
    lines.push(`${pad}${b === 0 ? "ROOT" : "JOINT"} ${name}`);
    lines.push(`${pad}{`);
    lines.push(`${pad}  OFFSET ${off.map((v) => f6(v * CM)).join(" ")}`);
    lines.push(`${pad}  CHANNELS ${b === 0 ? "6 Xposition Yposition Zposition " : "3 "}Zrotation Xrotation Yrotation`);
    order.push(b);
    for (const c of CHILDREN[b]) write(c, depth + 1);
    if (CHILDREN[b].length === 0) {
      const e = END_SITES[name] || [0, 0, 0];
      lines.push(`${pad}  End Site`, `${pad}  {`, `${pad}    OFFSET ${e.map((v) => f6(v * CM)).join(" ")}`, `${pad}  }`);
    }
    lines.push(`${pad}}`);
  };
  write(0, 0);

  const curves = eulerCurves(clip, "ZXY");
  lines.push("MOTION", `Frames: ${clip.frameCount}`, `Frame Time: ${(1 / clip.fps).toFixed(7)}`);
  for (let f = 0; f < clip.frameCount; f++) {
    const vals = clip.root[f].map((v) => v * CM);
    for (const b of order) {
      const [x, y, z] = curves[b][f];
      vals.push(z, x, y);
    }
    lines.push(vals.map(f6).join(" "));
  }
  return lines.join("\n") + "\n";
}
