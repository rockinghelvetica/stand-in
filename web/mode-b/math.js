// Geometry for Mode B. No DOM here, so it also runs under Node.
// Matrices are flat, row-major, 3x3. Lengths are metres.

const DEG = 180 / Math.PI;

export const mul = (a, b) => {
  const m = new Array(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      m[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return m;
};
export const transpose = m => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
export const apply = (m, v) => [0, 3, 6].map(i => m[i] * v[0] + m[i + 1] * v[1] + m[i + 2] * v[2]);

export function toMatrix(v) {
  const t = Math.hypot(...v);
  if (t < 1e-9) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const [x, y, z] = v.map(c => c / t), s = Math.sin(t), c = Math.cos(t), k = 1 - c;
  return [
    c + x * x * k, x * y * k - z * s, x * z * k + y * s,
    y * x * k + z * s, c + y * y * k, y * z * k - x * s,
    z * x * k - y * s, z * y * k + x * s, c + z * z * k,
  ];
}

export function toVector(m) {
  const cos = Math.min(1, Math.max(-1, (m[0] + m[4] + m[8] - 1) / 2));
  const t = Math.acos(cos);
  if (t < 1e-7) return [0, 0, 0];
  const k = t / (2 * Math.sin(t)); // deltas here stay well short of 180 degrees
  return [(m[7] - m[5]) * k, (m[2] - m[6]) * k, (m[3] - m[1]) * k];
}

// The rotation that takes a to b, expressed in a's own axes.
export const between = (a, b) => toVector(mul(transpose(a), b));

export const blend = (a, b, t) => mul(a, toMatrix(between(a, b).map(c => c * t)));

// Joint order is neck, head, left eye, right eye.
export const headTurn = r => mul(r[0], r[1]);

const about = [d => [0, d / DEG, 0], d => [d / DEG, 0, 0], d => [0, 0, d / DEG]].map(f => d => toMatrix(f(d)));

// What the subject should do with their head, in degrees and in this order:
// turn (+ to their left), then tilt (+ chin down), then lean (+ to their right
// shoulder). Doing all three in turn lands exactly on the target.
export function poseSteps(live, target) {
  const m = mul(transpose(headTurn(live)), headTurn(target));
  return {
    turn: Math.atan2(m[2], m[8]) * DEG,
    tilt: Math.asin(Math.min(1, Math.max(-1, -m[5]))) * DEG,
    lean: Math.atan2(m[3], m[4]) * DEG,
  };
}

// The head joint after doing part of each step. The neck stays put, as
// shoulders do when someone is asked to turn their head.
export function moveHead(live, { turn, tilt, lean }) {
  const [y, x, z] = about;
  return mul(live[1], mul(y(turn), mul(x(tilt), z(lean))));
}

// How far the eyes should move within the head: across (+ to their left), up.
export function gazeStep(live, target) {
  const aim = r => [2, 3].reduce((sum, j) => {
    const [x, y, z] = [r[j][2], r[j][5], r[j][8]];
    return [sum[0] + Math.atan2(x, z) * DEG / 2, sum[1] + Math.asin(y) * DEG / 2];
  }, [0, 0]);
  const from = aim(live), to = aim(target);
  return { across: to[0] - from[0], up: to[1] - from[1] };
}

export function jointFrames(joints, parents, rotations, translation) {
  const frames = [];
  joints.forEach((joint, j) => {
    const p = frames[parents[j]];
    if (!p) {
      frames.push({ r: rotations[j], at: joint.map((c, i) => c + translation[i]) });
      return;
    }
    const arm = apply(p.r, joint.map((c, i) => c - joints[parents[j]][i]));
    frames.push({ r: mul(p.r, rotations[j]), at: arm.map((c, i) => c + p.at[i]) });
  });
  // As x -> r x + t, taking bind-pose points straight to camera space.
  return frames.map(({ r, at }, j) => {
    const back = apply(r, joints[j]);
    return { r, t: at.map((c, i) => c - back[i]) };
  });
}

export function skin(out, points, weights, frames) {
  const n = points.length / 3, J = frames.length;
  for (let v = 0; v < n; v++) {
    const x = points[v * 3], y = points[v * 3 + 1], z = points[v * 3 + 2];
    let a = 0, b = 0, c = 0;
    for (let j = 0; j < J; j++) {
      const w = weights[v * J + j];
      if (!w) continue;
      const { r, t } = frames[j];
      a += w * (r[0] * x + r[1] * y + r[2] * z + t[0]);
      b += w * (r[3] * x + r[4] * y + r[5] * z + t[1]);
      c += w * (r[6] * x + r[7] * y + r[8] * z + t[2]);
    }
    out[v * 3] = a; out[v * 3 + 1] = b; out[v * 3 + 2] = c;
  }
  return out;
}

export function normals(out, points, triangles) {
  out.fill(0);
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] * 3, b = triangles[i + 1] * 3, c = triangles[i + 2] * 3;
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2];
    const vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const k of [a, b, c]) { out[k] += x; out[k + 1] += y; out[k + 2] += z; }
  }
  return out;
}

export const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// How a head sits relative to the camera, in degrees. Photo axes: y points down.
// yaw: + turned to their left of the lens. pitch: + chin down.
// roll: + leaning to their left shoulder. lens: how far off the lens they look.
export function stance(joints, parents, rotations, translation) {
  const { r, t } = jointFrames(joints, parents, rotations, translation)[1];
  const eyes = [0, 1, 2].map(i => (joints[2][i] + joints[3][i]) / 2);
  const toLens = apply(r, eyes).map((c, i) => -(c + t[i]));
  const across = v => Math.atan2(v[0], -v[2]) * DEG;
  const down = v => Math.atan2(v[1], Math.hypot(v[0], v[2])) * DEG;
  const nose = [r[2], r[5], r[8]];
  const gaze = [2, 3].map(j => apply(r, [rotations[j][2], rotations[j][5], rotations[j][8]]))
    .reduce((a, b) => a.map((c, i) => c + b[i]));
  const cos = gaze.reduce((s, c, i) => s + c * toLens[i], 0) / Math.hypot(...gaze) / Math.hypot(...toLens);
  return {
    yaw: across(nose) - across(toLens),
    pitch: down(nose) - down(toLens),
    roll: Math.atan2(r[1], -r[4]) * DEG,
    lens: Math.acos(Math.min(1, cos)) * DEG,
  };
}
