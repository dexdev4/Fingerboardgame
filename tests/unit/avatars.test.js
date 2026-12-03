// The preview characters (human, cat, anime): valid skinned geometry on the rig, standing on
// the floor at about the rig's height, and skinning that carries every part with its bones.

import assert from "node:assert/strict";
import test from "node:test";

import { AVATARS, buildAvatar } from "../../web/js/view/avatars.js";
import { add, qfromAxisAngle, qrotate, sub } from "../../web/js/motion/math.js";
import { BONE_INDEX as B, BONES, REST_POSITIONS, forwardKinematics } from "../../web/js/motion/skeleton.js";

const KEYS = Object.keys(AVATARS).filter((k) => k !== "mannequin");

/** Linear blend skinning on the CPU (rest rotations are identity, so bind = translation). */
function skin(geo, local, root = [0, 0.95, 0]) {
  const fk = forwardKinematics(local, root);
  const P = geo.attributes.position, I = geo.attributes.skinIndex, W = geo.attributes.skinWeight;
  const out = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) {
    const v = [P.getX(i), P.getY(i), P.getZ(i)];
    let p = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const w = W.getComponent(i, k);
      if (!w) continue;
      const b = I.getComponent(i, k);
      p = add(p, add(fk.pos[b], qrotate(fk.rot[b], sub(v, REST_POSITIONS[b]))).map((c) => c * w));
    }
    out.set(p, i * 3);
  }
  return out;
}

for (const key of KEYS) {
  test(`${key}: valid skinned mesh, on the floor, about 1.75–1.95 m tall`, () => {
    const meshes = buildAvatar(key);
    assert.ok(meshes.length >= 1);
    for (const { geometry: g, material } of meshes) {
      const P = g.attributes.position, I = g.attributes.skinIndex, W = g.attributes.skinWeight;
      assert.ok(P.count > 1000 && P.count < 120000, `${P.count} vertices`);
      for (let i = 0; i < P.count; i++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          sum += W.getComponent(i, k);
          assert.ok(I.getComponent(i, k) < BONES.length);
        }
        assert.ok(Math.abs(sum - 1) < 1e-4, `weights sum to 1 (vertex ${i}: ${sum})`);
        assert.ok(Number.isFinite(P.getX(i) + P.getY(i) + P.getZ(i)));
      }
      for (const v of g.index.array) assert.ok(v < P.count);
      const groups = g.groups.length || 1;
      if (Array.isArray(material)) assert.ok(g.groups.every((gr) => gr.materialIndex < material.length) && groups <= material.length);
    }
    const g = meshes[0].geometry;
    g.computeBoundingBox();
    const bb = g.boundingBox;
    assert.ok(bb.min.y > -0.005 && bb.min.y < 0.01, `feet on the floor (${bb.min.y.toFixed(3)})`);
    assert.ok(bb.max.y > 1.72 && bb.max.y < 1.95, `height ${bb.max.y.toFixed(2)} m`);
    assert.ok(bb.max.x > 0.8 && bb.min.x < -0.8, "arms out in the T-pose");
    if (key !== "human") assert.ok(meshes.length === 2, "toon characters get an outline");
  });

  test(`${key}: hands, feet and head move rigidly with their bones`, () => {
    const g = buildAvatar(key)[0].geometry;
    const local = BONES.map(() => [0, 0, 0, 1]);
    local[B.LeftArm] = qfromAxisAngle([0, 0, 1], -1.3);
    local[B.LeftForeArm] = qfromAxisAngle([0, 1, 0], 1.0);
    local[B.RightUpLeg] = qfromAxisAngle([1, 0, 0], -1.0);
    local[B.RightLeg] = qfromAxisAngle([1, 0, 0], 1.2);
    local[B.Head] = qfromAxisAngle([0, 1, 0], 0.6);
    const posed = skin(g, local);
    const fk = forwardKinematics(local, [0, 0.95, 0]);
    const I = g.attributes.skinIndex, W = g.attributes.skinWeight, P = g.attributes.position;
    let checked = 0;
    for (let i = 0; i < P.count; i++) {
      const b = I.getComponent(i, 0);
      if (W.getComponent(i, 0) < 0.999 || ![B.LeftHand, B.RightFoot, B.Head].includes(b)) continue;
      const rest = [P.getX(i), P.getY(i), P.getZ(i)];
      const want = add(fk.pos[b], qrotate(fk.rot[b], sub(rest, REST_POSITIONS[b])));
      const got = [posed[i * 3], posed[i * 3 + 1], posed[i * 3 + 2]];
      assert.ok(Math.hypot(...sub(got, want)) < 1e-4);
      checked++;
    }
    assert.ok(checked > 200, `${checked} rigid vertices checked`);
    // Nothing flies off: every posed vertex stays within reach of the skeleton.
    for (let i = 0; i < P.count; i++) {
      const p = [posed[i * 3], posed[i * 3 + 1], posed[i * 3 + 2]];
      const near = Math.min(...fk.pos.map((j) => Math.hypot(...sub(p, j))));
      assert.ok(near < 0.6, `vertex ${i} is ${near.toFixed(2)} m from the nearest joint`);
    }
  });
}
