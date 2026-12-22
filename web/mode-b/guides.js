// The direction arrows: one place around the head for each kind of move, so
// several can show at once. Returns SVG for an overlay in photo pixels.
import { apply } from './math.js';

const REACH = 2.5;    // arrows are longer than the real move, to stay readable
const MIN_TURN = 14;  // degrees of arc
const MIN_PUSH = 0.014, MAX_PUSH = 0.045; // metres

export function createGuides(camera, headFrame, joints, crown) {
  const eyes = [0, 1, 2].map(i => (joints[2][i] + joints[3][i]) / 2);
  const project = p => {
    const q = apply(headFrame.r, p).map((c, i) => c + headFrame.t[i]);
    return [camera[0][0] * q[0] / q[2] + camera[0][2], camera[1][1] * q[1] / q[2] + camera[1][2]];
  };

  const arrow = (points, kind) => {
    const shape = points.map(project), n = shape.length;
    const [x, y] = shape[n - 1], [px, py] = shape[Math.max(0, n - 4)];
    const len = Math.hypot(x - px, y - py) || 1, ux = (x - px) / len, uy = (y - py) / len;
    const at = (along, across) => `${(x + ux * along - uy * across).toFixed(1)},${(y + uy * along + ux * across).toFixed(1)}`;
    const line = shape.map(p => p.map(c => c.toFixed(1)).join()).join(' ');
    return `<g class="${kind}"><polyline class="case" points="${line}"/><polygon class="case" points="${at(17, 0)} ${at(-4, 13)} ${at(-4, -13)}"/>`
      + `<polyline points="${line}"/><polygon points="${at(17, 0)} ${at(-4, 13)} ${at(-4, -13)}"/></g>`;
  };
  const arc = (degrees, place) => {
    const sweep = Math.sign(degrees) * Math.max(MIN_TURN, Math.min(75, Math.abs(degrees) * REACH));
    return arrow(Array.from({ length: 25 }, (_, i) => place(sweep * i / 24 * Math.PI / 180, sweep * Math.PI / 180)), 'head');
  };

  return {
    // A band across the forehead, like a sweatband sliding round.
    turn: d => arc(d, a => [0.1 * Math.sin(a), eyes[1] + 0.055, 0.005 + 0.125 * Math.cos(a)]),
    // Beside the cheek, where a nod moves up and down.
    tilt: d => arc(d, a => [-0.088, eyes[1] - 0.02 - 0.11 * Math.sin(a), -0.04 + 0.11 * Math.cos(a)]),
    // Over the crown, like a halo tipping.
    lean: d => {
      const middle = eyes[1] - 0.03, radius = crown - middle + 0.012;
      // Centred on the crown and capped, so a big tilt stays in frame.
      return arc(d, (a, whole) => { const b = a - whole / 2; return [-radius * Math.sin(b), middle + radius * Math.cos(b), 0.05]; });
    },
    eyes: ({ across, up }) => {
      const size = Math.hypot(across, up) || 1, length = 0.02 + 0.0016 * size;
      // From the eye on the side they should look towards, so it leads outwards.
      const [x, y, z] = joints[across > 0 === joints[2][0] > joints[3][0] ? 2 : 3];
      return arrow([0, 1, 2, 3, 4].map(i => {
        const t = 0.014 + length * i / 4;
        return [x + across / size * t, y + up / size * t, z + 0.02];
      }), 'eyes');
    },
    // moves: [{ from, by }] in metres, one per side of the face at most.
    face: moves => moves.map(({ from, by }) => {
      const size = Math.hypot(...by);
      if (size < 1e-5) return '';
      const length = Math.min(MAX_PUSH, Math.max(MIN_PUSH, size * REACH));
      return arrow([0, 1, 2, 3, 4].map(i => from.map((c, k) => c + by[k] / size * length * i / 4)), 'face');
    }).join(''),
  };
}
