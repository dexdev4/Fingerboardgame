// The preview characters (human, cat, dog, skeleton): baked GLBs that are valid skinned meshes on
// the rig, stand on the floor in the T-pose, and whose skinning carries every part with its bones.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { AVATARS, parseAvatar, rootScale } from "../../web/js/view/avatars.js";
import { add, qfromAxisAngle, qrotate, sub } from "../../web/js/motion/math.js";
import { BONE_INDEX as B, BONES, PARENT_INDEX, REST_HIPS_HEIGHT } from "../../web/js/motion/skeleton.js";

const KEYS = Object.keys(AVATARS).filter((k) => AVATARS[k].file);
const load = (key) => {
  const buf = readFileSync(new URL(`../../web/assets/avatars/${AVATARS[key].file}`, import.meta.url));
  return parseAvatar(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
};

/** Forward kinematics on the character's own joint positions. */
function fk(joints, local, root) {
  const pos = [], rot = [];
  for (let b = 0; b < BONES.length; b++) {
    const p = PARENT_INDEX[b];
    if (p < 0) {
      pos.push(root);
      rot.push(local[b]);
    } else {
      pos.push(add(pos[p], qrotate(rot[p], sub(joints[b], joints[p]))));
      const [ax, ay, az, aw] = rot[p], [bx, by, bz, bw] = local[b];
      rot.push([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz]);
    }
  }
  return { pos, rot };
}

/** Linear blend skinning on the CPU (rest rotations are identity, so bind = translation). */
function skin(g, joints, local) {
  const k = fk(joints, local, joints[0]);
  const P = g.attributes.position, I = g.attributes.skinIndex, W = g.attributes.skinWeight;
  const out = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) {
    const v = [P.getX(i), P.getY(i), P.getZ(i)];
    let p = [0, 0, 0];
    for (let c = 0; c < 4; c++) {
      const w = W.getComponent(i, c);
      if (!w) continue;
      const b = I.getComponent(i, c);
      p = add(p, add(k.pos[b], qrotate(k.rot[b], sub(v, joints[b]))).map((x) => x * w));
    }
    out.set(p, i * 3);
  }
  return { out, k };
}

test("every model character has a baked file", () => {
  assert.deepEqual(KEYS.sort(), ["cat", "dog", "human", "skeleton"]);
});

for (const key of KEYS) {
  test(`${key}: valid skinned mesh on the rig, standing on the floor in the T-pose`, () => {
    const { joints, parts } = load(key);
    assert.equal(joints.length, BONES.length);
    assert.ok(joints[B.LeftHand][0] > 0.5 && joints[B.RightHand][0] < -0.5, "left is +X, arms out");
    assert.ok(Math.abs(joints[B.LeftHand][1] - joints[B.LeftArm][1]) < 0.01, "arms level (T-pose)");
    assert.ok(Math.abs(joints[B.LeftFoot][0] - joints[B.LeftUpLeg][0]) < 0.01, "legs straight down");
    let minY = Infinity, maxY = -Infinity, verts = 0;
    for (const { geometry: g, material } of parts) {
      const P = g.attributes.position, I = g.attributes.skinIndex, W = g.attributes.skinWeight;
      assert.ok(P && I && W && g.attributes.normal, `${material.name}: has positions, normals and skinning`);
      verts += P.count;
      for (let i = 0; i < P.count; i++) {
        let sum = 0;
        for (let c = 0; c < 4; c++) {
          sum += W.getComponent(i, c);
          assert.ok(I.getComponent(i, c) < BONES.length);
        }
        assert.ok(Math.abs(sum - 1) < 0.01, `weights sum to 1 (vertex ${i}: ${sum})`);
        minY = Math.min(minY, P.getY(i));
        maxY = Math.max(maxY, P.getY(i));
      }
      for (const v of g.index.array) assert.ok(v < P.count);
      assert.ok(material.map || material.vertexColors || material.color, "has a colour");
    }
    assert.ok(verts > 5000 && verts < 160000, `${verts} vertices`);
    assert.ok(Math.abs(minY) < 0.002, `feet on the floor (${minY.toFixed(3)})`);
    assert.ok(maxY > 1.5 && maxY < 2.0, `height ${maxY.toFixed(2)} m`);
    if (key !== "skeleton") assert.ok(parts.some((p) => p.material.map), "textured");
    else assert.ok(parts.every((p) => p.material.vertexColors), "the skeleton is coloured per vertex");
  });

  test(`${key}: hands, feet and head move rigidly with their bones; nothing flies off`, () => {
    const { joints, parts } = load(key);
    const local = BONES.map(() => [0, 0, 0, 1]);
    local[B.LeftArm] = qfromAxisAngle([0, 0, 1], -1.3);
    local[B.LeftForeArm] = qfromAxisAngle([0, 1, 0], 1.0);
    local[B.RightUpLeg] = qfromAxisAngle([1, 0, 0], -1.0);
    local[B.RightLeg] = qfromAxisAngle([1, 0, 0], 1.2);
    local[B.Head] = qfromAxisAngle([0, 1, 0], 0.6);
    let checked = 0;
    for (const { geometry: g } of parts) {
      const { out, k } = skin(g, joints, local);
      const I = g.attributes.skinIndex, W = g.attributes.skinWeight, P = g.attributes.position;
      for (let i = 0; i < P.count; i++) {
        const b = I.getComponent(i, 0);
        const p = [out[i * 3], out[i * 3 + 1], out[i * 3 + 2]];
        const near = Math.min(...k.pos.map((j) => Math.hypot(...sub(p, j))));
        assert.ok(near < 0.75, `vertex ${i} is ${near.toFixed(2)} m from the nearest joint`);
        if (W.getComponent(i, 0) < 0.999 || ![B.LeftHand, B.RightFoot, B.Head].includes(b)) continue;
        const want = add(k.pos[b], qrotate(k.rot[b], sub([P.getX(i), P.getY(i), P.getZ(i)], joints[b])));
        assert.ok(Math.hypot(...sub(p, want)) < 1e-4);
        checked++;
      }
    }
    assert.ok(checked > 200, `${checked} rigid vertices checked`);
  });

  test(`${key}: a take's hips map to the character's own height and leg length`, () => {
    const { joints } = load(key);
    const place = rootScale(joints);
    const stand = place([0, REST_HIPS_HEIGHT, 0]);
    assert.ok(Math.abs(stand[1] - joints[B.Hips][1]) < 1e-9, "standing height = the character's hip height");
    const squat = place([1, REST_HIPS_HEIGHT - 0.3, 0]);
    const s = squat[0];
    assert.ok(s > 0.85 && s < 1.15, `scale ${s.toFixed(2)}`);
    assert.ok(Math.abs(stand[1] - squat[1] - 0.3 * s) < 1e-9, "drops scale with the legs");
  });
}

test("skeleton: left and right mirror each other exactly", () => {
  const { parts } = load("skeleton");
  const key = (x, y, z) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
  const all = new Set();
  const verts = [];
  for (const { geometry: g } of parts) {
    const P = g.attributes.position;
    for (let i = 0; i < P.count; i++) {
      all.add(key(P.getX(i), P.getY(i), P.getZ(i)));
      verts.push([P.getX(i), P.getY(i), P.getZ(i)]);
    }
  }
  const missing = verts.filter(([x, y, z]) => !all.has(key(-x, y, z))).length;
  assert.ok(missing / verts.length < 0.002, `${missing} of ${verts.length} vertices have no mirror image`);
});
