// Export: FBX (Unreal/Unity), GLB, BVH, rendered video and GIF — save to the device or share.

import { h, segmented, toast } from "./dom.js";
import { exportFBX } from "../export/fbx.js";
import { exportGLB } from "../export/gltf.js";
import { exportBVH } from "../export/bvh.js";
import { safeName } from "../export/clip.js";
import { describeEdit } from "../motion/prompt.js";
import { renderGIF, renderVideo, SIZES, videoFormat } from "../export/video.js";
import { AVATARS, BACKGROUNDS, VIEWS } from "../view/viewer.js";
import { getPref } from "./prefs.js";
import { canShare, saveFile, shareFile } from "../platform/bridge.js";

export function renderExport(nav, { take, clip }) {
  const base = safeName(take.name);
  let withMesh = true;
  let bg = "dark";
  let view = "three";
  let size = "portrait";
  let avatar = AVATARS[getPref("avatar", "mannequin")] ? getPref("avatar", "mannequin") : "mannequin";
  let busy = false;
  const share = canShare();
  const vf = videoFormat();

  async function deliver(action, file) {
    try {
      if (action === "share") await shareFile(file.name, file.mime, file.data);
      else {
        const r = await saveFile(file.name, file.mime, file.data);
        toast(r === "downloaded" ? `Downloaded ${file.name}` : `Saved ${file.name}`);
      }
    } catch (e) {
      if (e.name !== "AbortError" && e.message !== "Cancelled") toast(`Couldn't ${action}: ${e.message}`, 4000);
    }
  }

  /** A format card with Save / Share buttons; make() builds the file (may be async). */
  function card(ext, title, desc, make, extra = null) {
    const progress = h("div.progress", { style: { display: "none", marginTop: "10px" } }, h("div"));
    const run = async (action) => {
      if (busy) return;
      busy = true;
      buttons.forEach((b) => (b.disabled = true));
      try {
        const file = await make((p) => {
          progress.style.display = "";
          progress.firstChild.style.width = `${Math.round(p * 100)}%`;
        });
        await deliver(action, file);
      } catch (e) {
        console.error(e);
        toast(`Export failed: ${e.message}`, 4000);
      } finally {
        busy = false;
        progress.style.display = "none";
        buttons.forEach((b) => (b.disabled = false));
      }
    };
    const buttons = [h("button.primary", { onclick: () => run("save") }, "Save")];
    if (share) buttons.push(h("button.secondary", { onclick: () => run("share") }, "Share"));
    return h("div.card.format", {},
      h("div.ext", {}, ext),
      h("div.body", {}, h("div", { style: { fontWeight: 600 } }, title), h("div.dim.small", {}, desc), extra,
        h("div.actions", {}, ...buttons), progress));
  }

  const meshToggle = h("label.small.dim", { style: { display: "flex", gap: "8px", alignItems: "center", marginTop: "8px" } },
    h("input", { type: "checkbox", checked: true, onchange: (e) => (withMesh = e.target.checked) }), "Include the mannequin mesh (needed to import into Unreal as a Skeletal Mesh)");

  const looks = h("div", {},
    h("label.field", {}, "Character"),
    segmented(Object.entries(AVATARS).map(([k, v]) => [k, v.label]), avatar, (v) => (avatar = v)),
    h("label.field", {}, "Background"),
    segmented(Object.entries(BACKGROUNDS).map(([k, v]) => [k, v.label]), bg, (v) => (bg = v)),
    h("label.field", {}, "Camera"),
    segmented(Object.entries(VIEWS).map(([k, v]) => [k, v.label]), view, (v) => (view = v)));
  const sizes = h("div", {}, h("label.field", {}, "Size"),
    segmented(Object.entries(SIZES).map(([k, v]) => [k, v.label.split(" ")[0]]), size, (v) => (size = v)));

  const el = h("section.screen", {},
    h("div.bar", {}, h("button.icon", { onclick: () => nav.back() }, "←"), h("div.title", {}, `Export “${take.name}”`)),
    h("div.scroll", {},
      h("p.dim.small", {}, `${clip.frameCount} frames at ${clip.fps} fps · humanoid rig with 22 bones (Mixamo-style names: Hips, Spine, LeftArm…)`),
      take.settings?.edits?.length ? h("p.small", { style: { color: "var(--ok)" } },
        `Includes your tweaks: ${take.settings.edits.map(describeEdit).join(" · ")}`) : null,
      h("h2", {}, "For game engines and 3D apps"),
      card("FBX", "FBX — Unreal Engine & Unity", "Skeleton + animation (+ mannequin). Also Maya, 3ds Max, MotionBuilder, Blender.",
        async () => ({ name: `${base}.fbx`, mime: "application/octet-stream", data: exportFBX(clip, { name: take.name, mesh: withMesh }) }), meshToggle),
      card("GLB", "glTF / GLB", "Open format: Blender, Unity (glTFast), Unreal glTF importer, web 3D viewers.",
        async () => ({ name: `${base}.glb`, mime: "model/gltf-binary", data: exportGLB(clip, { name: take.name, mesh: withMesh }) })),
      card("BVH", "BVH motion capture", "Classic mocap format: Blender, MotionBuilder, Maya, Cascadeur, iClone, retargeting tools.",
        async () => ({ name: `${base}.bvh`, mime: "text/plain", data: exportBVH(clip) })),
      h("h2", {}, "For videos and posts"),
      looks,
      card(vf.ext.toUpperCase(), "Video of the animation", `The mannequin performing the take (${vf.ext.toUpperCase()}, real time to render). Green screen is ready for compositing.`,
        async (onProgress) => ({ name: `${base}.${vf.ext}`, mime: vf.mime.split(";")[0], data: await renderVideo(clip, { size, background: bg, view, avatar, onProgress }) }), sizes),
      card("GIF", "Animated GIF", "Small looping clip for chats and social posts (15 fps).",
        async (onProgress) => ({ name: `${base}.gif`, mime: "image/gif", data: await renderGIF(clip, { width: 360, portrait: size === "portrait", background: bg, view, avatar, onProgress }) })),
      h("h2", {}, "Using the files"),
      h("details.card", {}, h("summary", {}, "Unreal Engine"),
        h("ol.dim.small", {},
          h("li", {}, "Drag the FBX into the Content Browser. Import as Skeletal Mesh with animations, Import Uniform Scale 1.0."),
          h("li", {}, "You get the mannequin, its skeleton and the animation sequence."),
          h("li", {}, "To use it on your own character, create an IK Rig for this skeleton and an IK Retargeter to your character's rig."))),
      h("details.card", {}, h("summary", {}, "Unity"),
        h("ol.dim.small", {},
          h("li", {}, "Drop the FBX into Assets. In the Rig tab set Animation Type to Humanoid and press Apply (bones map automatically)."),
          h("li", {}, "In the Animation tab, tick Loop Time for loops; put the clip in an Animator Controller on any humanoid character."))),
      h("details.card", {}, h("summary", {}, "Blender"),
        h("p.dim.small", {}, "File → Import → FBX, glTF or BVH (for BVH set the scale to 0.01: it's in centimetres). The armature comes with the action ready to play.")),
    ));
  return { el };
}
