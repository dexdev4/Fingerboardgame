// The camera operator. Screens say where the camera should be each frame (aim) and the director
// glides it there with critically damped springs, so cuts between screens become camera moves
// and following a walking character never jerks. It also shifts the picture sideways or up
// (a lens shift via setViewOffset, which keeps the perspective true) so the subject sits in the
// part of the screen a panel does not cover.
//
//   const director = createDirector(camera);
//   director.aim(position, target, fov, { shiftX, shiftY, smooth })   every frame (Vector3-likes)
//   director.snap()                       jump straight there (after a teleport)
//   director.update(dt, width, height)    move the camera (call after the screens aimed it)

/** One step of a critically damped spring toward `to` (Unity's SmoothDamp); writes state[i], vel[i]. */
function damp(state, vel, i, to, smooth, dt) {
  const omega = 2 / Math.max(1e-4, smooth), x = omega * dt;
  const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = state[i] - to, temp = (vel[i] + omega * change) * dt;
  vel[i] = (vel[i] - omega * temp) * e;
  state[i] = to + (change + temp) * e;
}

/**
 * @param {import("three").PerspectiveCamera} camera
 */
export function createDirector(camera) {
  // position xyz, target xyz, fov, shiftX, shiftY
  const want = new Float64Array(9), cur = new Float64Array(9), vel = new Float64Array(9);
  let smooth = 0.4, fresh = true, w = 1, h = 1;

  function aim(position, target, fov, { shiftX = 0, shiftY = 0, smooth: s = smooth } = {}) {
    want[0] = position.x; want[1] = position.y; want[2] = position.z;
    want[3] = target.x; want[4] = target.y; want[5] = target.z;
    want[6] = fov; want[7] = shiftX; want[8] = shiftY;
    smooth = s;
  }

  function snap() {
    cur.set(want);
    vel.fill(0);
  }

  function update(dt, width = w, height = h) {
    w = width;
    h = height;
    if (fresh) {
      snap();
      fresh = false;
    } else if (dt > 0) {
      for (let i = 0; i < 9; i++) damp(cur, vel, i, want[i], i === 6 ? smooth * 1.2 : smooth, dt);
    }
    camera.position.set(cur[0], cur[1], cur[2]);
    camera.lookAt(cur[3], cur[4], cur[5]);
    camera.fov = cur[6];
    camera.aspect = w / h;
    const sx = cur[7], sy = cur[8];
    if (Math.abs(sx) > 1e-4 || Math.abs(sy) > 1e-4) camera.setViewOffset(w, h, -sx * w, sy * h, w, h);
    else if (camera.view?.enabled) camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  return {
    aim,
    snap,
    update,
    /** Where the camera is going, and where it is now ([x, y, z] of each). */
    get goal() {
      return { position: [want[0], want[1], want[2]], target: [want[3], want[4], want[5]], fov: want[6] };
    },
    get now() {
      return { position: [cur[0], cur[1], cur[2]], target: [cur[3], cur[4], cur[5]], fov: cur[6], shift: [cur[7], cur[8]] };
    },
    /** How far (m) the camera still has to travel. */
    get distanceToGo() {
      return Math.hypot(want[0] - cur[0], want[1] - cur[1], want[2] - cur[2]);
    },
  };
}
