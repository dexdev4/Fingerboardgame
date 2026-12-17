// The sculpted cast dressed for the game (chars/dress.js, chars/cast.js figureFromModel): the
// look at rest from each model's info, props on their sockets (Stook's bo staff slung on Spine2,
// its tether hanging from the staff's nail, the irons on its foot hidden until earned), the
// shadow each character has and how the proxy is drawn, the swinging tether (which must not
// allocate per frame), and the "rest" test pose (chars/testposes.js).
//
// The real GLB files are parsed with three.js in node (they carry no images).

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Session } from "node:inspector/promises";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { CAST, castEntry, figureFromModel } from "../../web/js/chars/cast.js";
import { restGlows, shadowKind } from "../../web/js/chars/dress.js";
import { applyTestPose, restPose } from "../../web/js/chars/testposes.js";
import { Actor } from "../../web/js/ui/troupe.js";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "assets", "characters");
const KEYS = CAST.map((c) => c.key);
const have = KEYS.every((k) => existsSync(join(DIR, `${k}.glb`)));
const skip = have ? false : "the cast's models are not baked yet";

const models = new Map();
/** { gltf, info } for a cast key, as loadModel gives it in the browser. */
async function model(key) {
  if (!models.has(key)) {
    const buf = readFileSync(join(DIR, `${key}.glb`));
    const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), "");
    models.set(key, { gltf, info: gltf.parser.json.extras?.hollowHarvest || {} });
  }
  return models.get(key);
}
const figure = async (key, opts = {}) => figureFromModel(key, await model(key), opts);

const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.dot(b))));
const DEG = Math.PI / 180;
/** A bone's rotation relative to the figure (the product of the rig bones above it). */
function inRig(fig, bone) {
  const set = new Set(Object.values(fig.bones)), q = new THREE.Quaternion();
  for (let p = fig.bones[bone]; p && set.has(p); p = p.parent) q.premultiply(p.quaternion);
  return q;
}
/** Where a socket is in the world: its bone's world transform times the socket's own. */
function socketWorld(fig, name) {
  const s = fig.info.sockets[name], bone = fig.bones[s.bone];
  bone.updateWorldMatrix(true, false);
  const m = new THREE.Matrix4().compose(new THREE.Vector3().fromArray(s.position), new THREE.Quaternion().fromArray(s.quaternion), new THREE.Vector3(1, 1, 1));
  return decompose(bone.matrixWorld.clone().multiply(m));
}
function decompose(m) {
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  m.decompose(p, q, s);
  return { p, q };
}
function worldOf(obj) {
  obj.updateWorldMatrix(true, false);
  return decompose(obj.matrixWorld);
}

test("dress: the cast's keys, profiles and rims", { skip }, () => {
  assert.deepEqual(KEYS, ["stook", "pomp", "woolgather"]);
  assert.deepEqual(CAST.map((c) => c.profile), ["hero", "vampire", "werewolf"]);
  assert.equal(castEntry("stook").rim, 0xffb36b);
  assert.equal(castEntry("pomp").rim, 0xa9b4d4, "a cool moon grey: a pink rim outlined the whole ball in red");
  assert.equal(castEntry("woolgather").rim, 0xb8c4d8, "a cool grey: 0x9fd0ff turned his slate head blue");
});

test("dress: the rim's colour and strength reach the shader's uniforms", { skip }, async () => {
  const fs = await figure("stook"), fp = await figure("pomp");
  assert.equal(fs.dress.uniforms.uRim.value.getHex(), new THREE.Color(0xffb36b).getHex());
  assert.equal(fs.dress.uniforms.uRimPower.value, 0.55, "the default strength");
  assert.equal(fp.dress.uniforms.uRimPower.value, castEntry("pomp").rimPower, "Pomp's weaker rim");
  assert.ok(castEntry("pomp").rimPower < 0.55);
  const all = [...fp.meshes.map((m) => m.material.userData.uniforms)];
  assert.ok(all.every((u) => u === fp.dress.uniforms), "one shared uniform set per figure");
});

test("dress: the rim has one writer, so the gallery's dimming and the acting layer's key dim compose", { skip }, async () => {
  const f = await figure("stook"), u = f.dress.uniforms.uRimPower, base = u.value;
  const near = (v, want, what) => assert.ok(Math.abs(v - want) < 1e-9, `${what}: ${v} (want ${want})`);
  const actor = new Actor(castEntry("stook"), f, 0);
  near(u.value, base, "standing in front");
  actor.dim = 0.4;
  actor.applyLook(); // the gallery's back row
  near(u.value, base * 0.4, "dimmed in the back row");
  f.dress.setKeyDim(0.5); // his lights go out (dark) where he stands
  near(u.value, base * 0.2, "dark in the back row: both");
  f.dress.setKeyDim(1);
  near(u.value, base * 0.4, "the lights back: still dimmed");
  actor.dim = 1;
  actor.applyLook();
  near(u.value, base, "in front again");
});

test("dress: each character's shadow and glows at rest come from its info", { skip }, async () => {
  const [stook, pomp, wool] = await Promise.all(KEYS.map((k) => model(k)));
  assert.equal(shadowKind(stook.info), "blob");
  assert.equal(shadowKind(pomp.info), "none", "Pomp casts no shadow");
  assert.equal(shadowKind(wool.info), "proxy", "Woolgather's shadow is his proxy's");
  // Stook: pips lit and the flame burning as baked; the light inside on.
  const s = restGlows(stook.info);
  for (const ch of ["pipL", "pipR", "flame"]) assert.deepEqual(s[ch], { colour: null, mix: 0, gain: 1 }, ch);
  // Pomp: pupils and gem at their rest colours (info: {channel, rest}).
  const p = restGlows(pomp.info);
  assert.equal(p.gem.colour.toLowerCase(), pomp.info.thirst.gem.rest.toLowerCase());
  assert.equal(p.gem.mix, 1);
  assert.equal(p.pupils.mix, 1);
  // Woolgather: calm eyes, no halo (the cast entry, for what his info lost).
  const w = restGlows(wool.info, castEntry("woolgather").glow);
  assert.deepEqual(w.eyes, { colour: "#AEBB58", mix: 1, gain: 0.9 });
  assert.equal(w.halo.gain, 0);

  const fs = await figure("stook"), fp = await figure("pomp"), fw = await figure("woolgather");
  const b = stook.info.bounce.colour, u = fs.dress.uniforms.uBounceColour.value;
  assert.ok(Math.abs(u.x - b[0]) + Math.abs(u.y - b[1]) + Math.abs(u.z - b[2]) < 1e-6, "Stook's bounce light is on at rest");
  const gem = fp.dress.uniforms.uGlowA.value[pomp.info.glow.gem], c = new THREE.Color(pomp.info.thirst.gem.rest);
  assert.ok(Math.abs(gem.x - c.r) < 1e-6 && Math.abs(gem.y - c.g) < 1e-6 && Math.abs(gem.z - c.b) < 1e-6 && gem.w === 1, "Pomp's gem at its rest colour");
  assert.equal(fw.dress.uniforms.uGlowB.value[wool.info.glow.halo].x, 0, "Woolgather's halo off");
  const eyes = fw.dress.uniforms.uGlowB.value[wool.info.glow.eyes];
  assert.ok(Math.abs(eyes.x - 0.9) < 1e-6, "Woolgather's eyes at 0.9");
  // A glow changed in play comes back to its rest.
  fp.dress.setGlow("gem", { colour: 0xff0000, mix: 1, gain: 2 });
  fp.dress.resetGlow("gem");
  assert.ok(Math.abs(gem.x - c.r) < 1e-6 && fp.dress.uniforms.uGlowB.value[pomp.info.glow.gem].x === 1);
});

test("dress: props on their sockets; Stook's tether hangs from his staff's nail", { skip }, async () => {
  // three.js objects are compared by identity (assert.ok(a === b)): a failing assert.equal on two
  // of them makes node's diff walk the whole scene graph.
  const fs = await figure("stook");
  const { pole, tether } = fs.props;
  assert.ok(pole && tether);
  assert.equal(fs.info.sockets.stowed.bone, "Spine2", "the staff is slung on his chest bone (chars/staff.js STAFF.stow)");
  assert.ok(pole.parent === fs.bones.Spine2, `the staff is slung on his back (on ${pole.parent?.name})`);
  const pw = worldOf(pole), sw = socketWorld(fs, "stowed");
  assert.ok(pw.p.distanceTo(sw.p) < 1e-5 && angle(pw.q, sw.q) < 1e-4, "at the stowed socket");
  assert.ok(tether.parent === pole, "the tether hangs from the staff");
  assert.deepEqual(tether.position.toArray().map((v) => +v.toFixed(4)), fs.info.tether.at, "at info.tether.at");
  const tw = worldOf(tether), ts = socketWorld(fs, "tether");
  assert.ok(tw.p.distanceTo(ts.p) < 0.01, `where it was sculpted (${(tw.p.distanceTo(ts.p) * 100).toFixed(2)} cm off)`);
  assert.ok(angle(tw.q, ts.q) < 1 * DEG, "and turned as sculpted");
  // In the hand, the tether still hangs from the staff and lands on its held socket.
  fs.dress.attach("pole", "held");
  assert.ok(tether.parent === pole);
  const th = worldOf(tether), hs = socketWorld(fs, "tether_held");
  assert.ok(th.p.distanceTo(hs.p) < 0.01 && angle(th.q, hs.q) < 1 * DEG, "held: the tether follows the staff to tether_held");
  fs.dress.attach("pole");
  assert.ok(pole.parent === fs.bones.Spine2, `back home on his back (on ${pole.parent?.name})`);

  const fp = await figure("pomp");
  assert.ok(fp.props.ladle.parent === fp.bones.RightHand, "Pomp's ladle in his right hand");
  assert.ok(fp.props.napkin.parent === fp.bones[fp.info.sockets[fp.info.napkin.socket].bone], "his napkin in its pocket");
  const fw = await figure("woolgather");
  const inMitts = Object.values(fw.props).filter((o) => /Hand/.test(o.parent?.name || ""));
  assert.equal(inMitts.length, 0, "nothing held in Woolgather's mitts");
});

test("dress: a prop the info marks hidden (Stook's irons) starts unseen, on the staff's foot, in every socket", { skip }, async () => {
  const fs = await figure("stook");
  const { pole, irons } = fs.props;
  assert.ok(irons, "the irons prop is in the model");
  assert.equal(fs.info.irons.hidden, true, "info.irons.hidden");
  assert.equal(irons.visible, false, "hidden at rest: neither drawn nor counted");
  assert.ok(irons.parent === pole, "it hangs from the staff");
  assert.ok(pole.visible, "the staff itself shows");
  pole.updateWorldMatrix(true, false);
  const foot = new THREE.Vector3().fromArray(fs.info.pole.foot).applyMatrix4(pole.matrixWorld);
  const at = worldOf(irons).p;
  assert.ok(at.distanceTo(foot) < 0.002, `on the staff's foot (${(at.distanceTo(foot) * 100).toFixed(2)} cm off)`);
  // Moving the staff to the hand and back keeps it hidden (attach() does not show it).
  fs.dress.attach("pole", "held");
  assert.ok(irons.parent === pole && irons.visible === false, "still hidden in the hand");
  fs.dress.attach("pole");
  assert.ok(irons.visible === false, "and back on his back");
  // What the info does not hide shows: the staff and the tether.
  assert.ok(pole.visible && fs.props.tether.visible, "the staff and its tether show");
  // A renderer counts only visible objects: nothing of the irons is in the drawn set.
  const drawn = [];
  fs.root.traverseVisible((o) => o.isMesh && drawn.push(o));
  let hidden = 0;
  irons.traverse((o) => o.isMesh && (hidden += drawn.includes(o) ? 1 : 0));
  assert.equal(hidden, 0, "none of the irons' meshes is drawn");
});

test("dress: showProp shows the earned irons on the staff's foot (drawn, in the hand too) and hides them again", { skip }, async () => {
  const fs = await figure("stook");
  const { pole, irons } = fs.props;
  const drawn = () => {
    const list = [];
    fs.root.traverseVisible((o) => o.isMesh && list.push(o));
    let n = 0;
    irons.traverse((o) => o.isMesh && (n += list.includes(o) ? 1 : 0));
    return n;
  };
  assert.equal(drawn(), 0, "hidden until earned");
  assert.equal(fs.dress.showProp("irons", true), true, "the figure has the irons");
  assert.ok(irons.visible && drawn() > 0, "earned: drawn");
  assert.ok(irons.parent === pole, "still on the staff");
  pole.updateWorldMatrix(true, false);
  const foot = new THREE.Vector3().fromArray(fs.info.pole.foot).applyMatrix4(pole.matrixWorld);
  assert.ok(worldOf(irons).p.distanceTo(foot) < 0.002, "on its foot");
  // Moving the staff keeps them shown (attach() leaves visibility alone).
  fs.dress.attach("pole", "held");
  assert.ok(irons.visible && drawn() > 0, "shown in the hand");
  fs.dress.attach("pole");
  assert.equal(fs.dress.showProp("irons", false), true);
  assert.equal(drawn(), 0, "hidden again");
  // A prop the figure does not have: nothing happens.
  assert.equal(fs.dress.showProp("nope", true), false, "no such prop");
  const fp = await figure("pomp");
  assert.equal(fp.dress.showProp("irons", true), false, "Pomp has no irons");
});

test("dress: the shadow proxy is never drawn as itself", { skip }, async () => {
  const fw = await figure("woolgather");
  const { proxy } = fw.dress;
  assert.ok(proxy && proxy.isSkinnedMesh, "Woolgather has a skinned shadow proxy");
  assert.ok(!fw.meshes.includes(proxy), "it is not one of the drawn meshes");
  assert.equal(fw.dress.shadowMode, "map");
  assert.equal(proxy.material.colorWrite, false, "map: it only casts");
  assert.ok(proxy.castShadow && !fw.meshes.some((m) => m.castShadow), "map: the proxy casts, the body does not");
  fw.dress.setShadow("off");
  assert.ok(!proxy.visible && !proxy.castShadow, "off: hidden");
  fw.dress.setShadow("planar", { light: [-0.5, 0.7, -0.5], ground: 0 });
  const m = proxy.material;
  assert.ok(proxy.visible && m.transparent && !m.depthWrite && m.stencilWrite && m.stencilFunc === THREE.EqualStencilFunc, "planar: one see-through draw, stencilled");
  assert.ok(m.userData.uniforms.uShadowDir.value.y > 0, "projected along the light");
  fw.dress.setShadow("planar", { light: [0, 1, 0], ground: 0.2 });
  assert.ok(proxy.material === m, "later calls only move the light and the ground");
  assert.equal(m.userData.uniforms.uShadowGround.value, 0.2);
  // The light may be a THREE.Vector3 (stage.keyLight) or [x, y, z]; a low one is kept above 0.15.
  fw.dress.setShadow("planar", { light: new THREE.Vector3(-1, 0.05, 0) });
  const d = m.userData.uniforms.uShadowDir.value;
  assert.ok([d.x, d.y, d.z].every(Number.isFinite) && d.y >= 0.15 && d.x < 0, `a Vector3 light, clamped: ${d.toArray().map((v) => v.toFixed(2))}`);
  // Stook's body casts into the shadow map; Pomp casts nothing.
  const fs = await figure("stook"), fp = await figure("pomp");
  assert.ok(fs.meshes.some((x) => x.castShadow) && fs.props.pole.children.concat(fs.props.pole).some((o) => o.castShadow));
  assert.ok(!fp.meshes.some((x) => x.castShadow) && !fp.dress.proxy);
  fs.dress.setShadow("off");
  assert.ok(!fs.meshes.some((x) => x.castShadow));
});

test("dress: a stand-in takes the cast's inner light (or none) but not the real model's glow table", { skip }, async () => {
  const dummy = await model("dummy");
  for (const key of KEYS) {
    const f = figureFromModel(key, dummy, {}, true);
    assert.equal(f.dress.innerLight, castEntry(key).innerLight ?? 0, `${key}'s stand-in: inner light`);
    for (const [name, g] of Object.entries(f.dress.glowRest)) assert.equal(g.mix, 0, `${key}'s stand-in: its ${name} glow as baked`);
  }
});

test("dress: the tether swings with the body, settles, and update() allocates nothing", { skip }, async () => {
  const fs = await figure("stook");
  const { tether } = fs.props;
  const rest = tether.quaternion.clone();
  const frames = (n, move) => {
    for (let i = 0; i < n; i++) {
      if (move) move(i);
      fs.dress.update(1 / 60);
    }
  };
  frames(60);
  assert.ok(angle(tether.quaternion, rest) < 1 * DEG, "still at rest when nothing moves");
  // Stride forward quickly, then stop: the rope swings back, then settles.
  let most = 0;
  frames(30, (i) => (fs.root.position.z = i * 0.05));
  frames(30, () => (most = Math.max(most, angle(tether.quaternion, rest))));
  assert.ok(most > 3 * DEG, `it swings (${(most / DEG).toFixed(1)} deg)`);
  frames(600);
  assert.ok(angle(tether.quaternion, rest) < 1 * DEG, "and settles");

  const session = new Session();
  session.connect();
  const sample = async (n) => {
    await session.post("HeapProfiler.startSampling", { samplingInterval: 16, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    frames(n, (i) => {
      fs.root.position.x = Math.sin(i * 0.05) * 0.4;
      fs.bones.Spine.rotation.y = Math.sin(i * 0.03) * 0.3;
    });
    const { profile } = await session.post("HeapProfiler.stopSampling");
    const where = new Map();
    (function walk(node, inside) {
      const own = node.callFrame.url.includes("/web/js/chars/") ? true : node.callFrame.url.includes("dress.test") ? false : inside;
      where.set(node.id, own);
      for (const child of node.children) walk(child, own);
    })(profile.head, false);
    return profile.samples.filter((s) => where.get(s.nodeId) && s.size >= 40).length;
  };
  frames(3000, (i) => (fs.root.position.x = Math.sin(i * 0.05) * 0.4)); // warm up
  const n = 900, seen = await sample(n);
  session.disconnect();
  assert.ok(seen < n / 4, `${seen} objects over ${n} frames`);
});

test("testposes: 'rest' layers each character's posture over 'down'", { skip }, async () => {
  // The posture's keys, read from Stook's info: bones in degrees, hitched shoulders, soft knees.
  const fs = await figure("stook");
  const { list, drop } = restPose(fs.info.posture, fs.rest);
  const has = (bone, axis, deg) => list.some(([b, a, d]) => b === bone && a[axis] === 1 && Math.abs(d - deg) < 1e-9);
  assert.ok(has("Spine2", 0, 18) && has("Neck", 0, 20) && has("Head", 0, -30), "bone angles");
  assert.ok(has("LeftArm", 0, 10) && has("RightArm", 0, 10), "arms behind");
  assert.ok(has("LeftLeg", 0, 15) && has("LeftUpLeg", 0, -7.5) && has("LeftFoot", 0, -7.5), "soft knees, feet flat");
  assert.ok(list.some(([b]) => b === "LeftShoulder"), "shoulders hitched");
  assert.ok(drop > 0.001 && drop < 0.05, `hips come down ${drop.toFixed(4)} m`);
  assert.ok(!list.some(([b]) => b === "note"), "notes are ignored");
  assert.deepEqual(restPose({}).list, restPose().list, "no posture: just 'down'");
  assert.ok(restPose({}).list.some(([b, a, d]) => b === "LeftArm" && a[2] === 1 && d === -76), "down's arms (14 deg out)");
  // On the real figures the soles stay on the floor.
  for (const key of KEYS) {
    const f = await figure(key);
    const ankle = () => {
      f.root.updateMatrixWorld(true);
      return new THREE.Vector3().setFromMatrixPosition(f.bones.LeftFoot.matrixWorld).y;
    };
    applyTestPose(THREE, f, "down");
    const y0 = ankle();
    applyTestPose(THREE, f, "rest");
    assert.ok(Math.abs(ankle() - y0) < 0.004, `${key}: ankles at the same height (${((ankle() - y0) * 1000).toFixed(1)} mm)`);
    applyTestPose(THREE, f, "bind");
    assert.ok(f.bones.Hips.position.distanceTo(f.rest.Hips) < 1e-9, `${key}: other poses put the hips back`);
  }
  // Pomp holds his ladle like a sceptre: the hand's rotation is the info's uprightHand.
  const fp = await figure("pomp");
  applyTestPose(THREE, fp, "rest");
  const want = new THREE.Quaternion().fromArray(fp.info.ladle.uprightHand);
  assert.ok(angle(inRig(fp, "RightHand"), want) < 0.01 * DEG, "the ladle's grip");
});
