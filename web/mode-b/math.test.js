// node --test web/mode-b/math.test.js
import assert from 'node:assert/strict';
import test from 'node:test';
import { blend, gazeStep, jointFrames, moveHead, poseSteps, skin, stance, toMatrix, toVector } from './math.js';
import { eyeWords, faceWords, headWords } from './words.js';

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
  assert.ok(nose(turn)[0] > 0 && poseSteps(head(still), head(turn)).turn > 9.9); // nose to their left
  assert.ok(nose(tilt)[1] < 0 && poseSteps(head(still), head(tilt)).tilt > 9.9); // chin down
  assert.ok(crown(lean)[0] < 0 && poseSteps(head(still), head(lean)).lean > 9.9); // to right shoulder
});

test('a joint moves with its parent', () => {
  const quarter = toMatrix([0, 0, Math.PI / 2]), none = toMatrix(still);
  const frames = jointFrames([[0, 0, 0], [0, 1, 0]], [-1, 0], [quarter, none], [0, 0, 5]);
  near([...skin(new Float32Array(3), [0, 2, 0], [0, 1], frames)], [-2, 0, 5]);
});

test('doing the three head steps lands on the target, whatever the neck does', () => {
  const live = head([0.1, -0.2, 0.05]), target = head([-0.15, 0.3, 0.2]);
  target[0] = toMatrix([3, 0.1, 0.1]);
  const steps = poseSteps(live, target);
  const after = part => { const r = live.slice(); r[1] = moveHead(live, part); return poseSteps(r, target); };
  near(Object.values(after(steps)), [0, 0, 0]);
  // One at a time, in order, without disturbing the ones still to come.
  near(Object.values(after({ ...steps, tilt: 0, lean: 0 })), [0, steps.tilt, steps.lean]);
  near(Object.values(after({ ...steps, lean: 0 })), [0, 0, steps.lean]);
});

test('gaze is named from the subject\'s side', () => {
  const live = head(still), target = head(still);
  target[2] = target[3] = toMatrix([rad(-10), 0, 0]);
  assert.ok(gazeStep(live, target).up > 9.9);
  assert.equal(eyeWords(gazeStep(live, target), { lens: 40 }), 'Just your eyes, look up');
  target[2] = target[3] = toMatrix([0, rad(10), 0]);
  assert.equal(eyeWords(gazeStep(live, target), { lens: 40 }), 'Just your eyes, look to your left');
  assert.equal(eyeWords(gazeStep(live, target), { lens: 5 }), 'Eyes on the lens');
});

test('stance is measured against the camera', () => {
  const joints = [[0, 0, 0], [0, 0.1, 0], [0.03, 0.2, 0.1], [-0.03, 0.2, 0.1]];
  const at = v => stance(joints, [-1, 0, 1, 1], head(v), [0, 0.2, 0.6]);
  const rest = at(still);
  near([rest.yaw, rest.pitch, rest.roll, rest.lens], [0, 0, 0, 0]);
  assert.ok(Math.abs(at([0, 0, rad(10)]).roll + 10) < 0.01); // to right shoulder
  assert.ok(at([0, rad(10), 0]).yaw > 9);
  assert.ok(at([rad(10), 0, 0]).pitch > 9);
});

test('known places are named; everything else is a direction', () => {
  const upright = { yaw: 0, pitch: 0, roll: 0 }, leaning = { ...upright, roll: 12 };
  assert.equal(headWords('turn', 20, 20, { yaw: -20 }, upright), 'Face the camera');
  assert.equal(headWords('turn', 20, 20, upright, { yaw: 20 }), 'Turn to your left');
  assert.equal(headWords('turn', 5, 20, upright, { yaw: 20 }), 'A little more');
  assert.equal(headWords('turn', -5, 20, upright, { yaw: 20 }), 'Back to your right a touch');
  assert.equal(headWords('tilt', 5, 5, upright, upright), 'Chin down a touch');
  assert.equal(headWords('lean', 12, 12, leaning, upright), 'Straighten up');
  assert.equal(headWords('lean', -12, -12, upright, leaning), 'Head tilt, left ear to your shoulder');
  assert.equal(headWords('lean', 1, 20, leaning, upright), '');
});

test('one-sided expressions name the side', () => {
  assert.equal(faceWords('lids', { eyes_closed_l: 0.4, eyes_closed_r: 0.05, lid_tightener_l: 0.6 }, 0), 'Close your left eye');
  assert.equal(faceWords('brows', { inner_brow_raiser_l: 0.7, inner_brow_raiser_r: 0.8 }, 0), 'Raise your eyebrows');
  assert.equal(faceWords('lips', { lip_pucker_l: 0.5, lip_pucker_r: 0.5 }, 0), 'Push your lips forward, like a kiss');
});
