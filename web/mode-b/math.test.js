// node --test web/mode-b/math.test.js
import assert from 'node:assert/strict';
import test from 'node:test';
import { blend, jointFrames, poseDelta, skin, toMatrix, toVector } from './math.js';

const near = (a, b) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-6, `${a} vs ${b}`));
const still = [0, 0, 0], rad = d => d * Math.PI / 180;
const head = v => [toMatrix([Math.PI, 0, 0]), toMatrix(v), toMatrix(still), toMatrix(still)];

test('rotation vectors survive a round trip', () => near(toVector(toMatrix([0.3, -0.5, 0.2])), [0.3, -0.5, 0.2]));

test('blend starts at a and ends at b', () => {
  const a = toMatrix([0.1, 0.2, 0.3]), b = toMatrix([-0.4, 0.1, 0]);
  near(blend(a, b, 0), a);
  near(blend(a, b, 1), b);
});

// GNM heads face +z, with +y up and +x at the subject's left ear.
test('cues are named from the subject\'s side', () => {
  const nose = v => { const m = toMatrix(v); return [m[2], m[5], m[8]]; };
  const crown = v => { const m = toMatrix(v); return [m[1], m[4], m[7]]; };
  const turn = [0, rad(10), 0], tilt = [rad(10), 0, 0], lean = [0, 0, rad(10)];
  assert.ok(nose(turn)[0] > 0 && poseDelta(head(still), head(turn)).turn > 9.9); // nose to their left
  assert.ok(nose(tilt)[1] < 0 && poseDelta(head(still), head(tilt)).tilt > 9.9); // chin down
  assert.ok(crown(lean)[0] < 0 && poseDelta(head(still), head(lean)).lean > 9.9); // to right shoulder
});

test('a joint moves with its parent', () => {
  const quarter = toMatrix([0, 0, Math.PI / 2]), none = toMatrix(still);
  const frames = jointFrames([[0, 0, 0], [0, 1, 0]], [-1, 0], [quarter, none], [0, 0, 5]);
  near([...skin(new Float32Array(3), [0, 2, 0], [0, 1], frames)], [-2, 0, 5]);
});
