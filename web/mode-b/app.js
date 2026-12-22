import {
  blend, gazeStep, jointFrames, moveHead, normals, poseSteps, skin, smoothstep, toMatrix,
} from './math.js';
import { createGuides } from './guides.js';
import { eyeWords, faceWords, headWords, jawWords, TOLERANCE } from './words.js';

const $ = id => document.getElementById(id);

// The order a photographer would work in: place the head, then the eyes, then
// the face. The three head moves only add up exactly in this order.
const STEPS = [
  { id: 'turn', name: 'Turn', group: 'Head' },
  { id: 'tilt', name: 'Chin', group: 'Head' },
  { id: 'lean', name: 'Lean', group: 'Head' },
  { id: 'eyes', name: 'Gaze', group: 'Eyes' },
  { id: 'jaw', name: 'Jaw', group: 'Face' },
  { id: 'lips', name: 'Lips', group: 'Face' },
  { id: 'brows', name: 'Brows', group: 'Face' },
  { id: 'lids', name: 'Eyelids', group: 'Face' },
  { id: 'cheeks', name: 'Cheeks', group: 'Face' },
  { id: 'tongue', name: 'Tongue', group: 'Face' },
];
// Pairs worth starting from. Shown only when both photos were exported.
const EXAMPLES = [
  { name: 'Wink', ref: 'person_2_2', live: 'person_1_1' },
  { name: 'Side glance', ref: 'person_3_4', live: 'person_2_1' },
  { name: 'Gasp', ref: 'person_3_2', live: 'person_4_1' },
  { name: 'Near-identical', ref: 'person_1_4', live: 'person_4_4' },
];
const HEAD_STEPS = ['turn', 'tilt', 'lean'];
const FACE_ARROWS = 2; // more than this at once and none of them read
const FULL = { pose: 20, gaze: 20, face: 8 }; // degrees, degrees, mm at full colour

const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer;
const color = name => {
  const hex = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
};

function decode(raw) {
  const metres = text => Float32Array.from(new Int16Array(bytes(text)), s => s * raw.unit);
  return {
    ...raw,
    triangles: new Uint16Array(bytes(raw.triangles)),
    weights: new Float32Array(bytes(raw.weights)),
    reach: Float32Array.from(new Uint8Array(bytes(raw.reach)), b => b / 255),
    parts: Object.fromEntries(raw.partNames.map((name, i) =>
      [name, Float32Array.from(new Uint8Array(bytes(raw.parts[i])), b => b / 255)])),
    jaw: metres(raw.jaw),
    kind: new Uint8Array(bytes(raw.kind)),
    people: raw.people.map(p => ({ ...p, bind: metres(p.bind) })),
    heads: raw.heads.map(h => ({
      ...h,
      expression: metres(h.expression),
      // Stored as rotation vectors; everything here works with matrices.
      rotations: h.rotations.map(toMatrix),
    })),
  };
}

function createRenderer(canvas, triangles) {
  const gl = canvas.getContext('webgl', { antialias: true, premultipliedAlpha: true });
  if (!gl) throw new Error('This browser has no WebGL.');
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, `
      attribute vec3 position, normal, tint;
      uniform vec4 lens; // fx, fy, cx, cy in units of the image size
      varying vec3 vNormal, vTint;
      void main() {
        float z = position.z;
        vec2 image = lens.xy * position.xy + lens.zw * z;
        gl_Position = vec4(2.0 * image.x - z, z - 2.0 * image.y, 1.02 * z - 0.1, z);
        vNormal = normal; vTint = tint;
      }`],
    [gl.FRAGMENT_SHADER, `
      precision mediump float;
      varying vec3 vNormal, vTint;
      void main() {
        vec3 n = normalize(vNormal + vec3(0.0, 0.0, 1e-6));
        float facing = abs(n.z), key = max(0.0, dot(n, normalize(vec3(-0.5, -0.7, -0.6))));
        float shade = 0.42 + 0.40 * facing + 0.25 * key;
        gl_FragColor = vec4(vTint * shade, 1.0);
      }`],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  const elements = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, triangles, gl.STATIC_DRAW);
  const buffers = ['position', 'normal', 'tint'].map(name => {
    const at = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(at);
    return { at, buffer: gl.createBuffer() };
  });
  const upload = arrays => arrays.forEach((array, i) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i].buffer);
    gl.bufferData(gl.ARRAY_BUFFER, array, gl.DYNAMIC_DRAW);
    gl.vertexAttribPointer(buffers[i].at, 3, gl.FLOAT, false, 0, 0);
  });
  const uniform = name => gl.getUniformLocation(program, name);

  return ({ camera, size, points, normal, tint }) => {
    const width = Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio));
    const height = Math.round(width * size[1] / size[0]);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.uniform4f(uniform('lens'), camera[0][0] / size[0], camera[1][1] / size[1],
      camera[0][2] / size[0], camera[1][2] / size[1]);
    upload([points, normal, tint]);
    gl.drawElements(gl.TRIANGLES, triangles.length, gl.UNSIGNED_SHORT, 0);
  };
}

// Splits live -> reference into one displacement field per face step.
// They sum to the whole difference, so every slider at 100% is an exact match.
function splitFace(data, live, ref) {
  const n = data.kind.length, fields = {};
  let dot = 0, square = 0;
  for (const v of data.jawTeeth) for (let i = v * 3; i < v * 3 + 3; i++) {
    dot += (ref.expression[i] - live.expression[i]) * data.jaw[i];
    square += data.jaw[i] ** 2;
  }
  const open = dot / square;
  fields.jaw = data.jaw.map(c => c * open);
  for (const name of data.partNames) {
    fields[name] = new Float32Array(n * 3);
    const weight = data.parts[name];
    for (let i = 0; i < n * 3; i++) {
      const w = weight[(i / 3) | 0];
      if (w) fields[name][i] = w * (ref.expression[i] - live.expression[i] - fields.jaw[i]);
    }
  }
  const change = Object.fromEntries(data.channels.map((c, i) => [c, ref.scores[i] - live.scores[i]]));

  const summary = {};
  for (const [name, field] of Object.entries(fields)) {
    const moved = [];
    for (let v = 0; v < n; v++) {
      const visible = name === 'tongue' ? data.kind[v] === 5 : data.kind[v] === 0;
      const size = Math.hypot(field[v * 3], field[v * 3 + 1], field[v * 3 + 2]) * 1000;
      if (visible && (name === 'jaw' ? data.parts.lips[v] > 0.5 : data.parts[name][v] > 0.5)) moved.push([size, v]);
    }
    moved.sort((a, b) => b[0] - a[0]);
    // The size of a move is how far its most-moved tenth goes.
    const top = moved.slice(0, Math.ceil(moved.length / 10));
    let size = top.reduce((s, m) => s + m[0], 0) / top.length;
    // A tongue behind closed lips is nobody's business.
    if (name === 'tongue' && Math.abs(change.tongue_out) < 0.25) size = 0;
    const up = moved.reduce((s, m) => s + field[m[1] * 3 + 1] * 1000, 0) / moved.length;
    summary[name] = { size, up, anchors: anchors(data, live, field, top) };
  }
  return {
    fields, summary,
    say: name => name === 'jaw' ? jawWords(open) : faceWords(name, change, summary[name].up),
  };
}

// Where to put a face arrow: the middle of the biggest movement, per side.
function anchors(data, live, field, top) {
  const bind = data.people[live.person].bind;
  const middle = list => [0, 1, 2].map(i => list.reduce((s, [, v]) => s + bind[v * 3 + i] + live.expression[v * 3 + i], 0) / list.length);
  const drift = list => [0, 1, 2].map(i => list.reduce((s, [, v]) => s + field[v * 3 + i], 0) / list.length);
  const sides = [top.filter(m => bind[m[1] * 3] >= 0), top.filter(m => bind[m[1] * 3] < 0)]
    .filter(side => side.length > top.length * 0.15);
  const spots = sides.map(side => ({ at: middle(side), by: drift(side) }));
  if (spots.length === 2 && Math.hypot(...spots[0].at.map((c, i) => c - spots[1].at[i])) < 0.035)
    return [{ at: middle(top), by: drift(top) }];
  return spots;
}

function createStudy(data) {
  const n = data.kind.length;
  const render = createRenderer($('mesh'), data.triangles);
  const points = new Float32Array(n * 3), normal = new Float32Array(n * 3);
  const tint = new Float32Array(n * 3), bind = new Float32Array(n * 3);
  const clay = color('--clay'), blue = color('--pose'), orange = color('--expression');
  // Base colour by part: skin, sclera, iris, pupil, teeth and gums, tongue.
  const base = [clay, [0.95, 0.95, 0.93], [0.4, 0.37, 0.33], [0.08, 0.08, 0.08],
    [0.95, 0.94, 0.9], [0.8, 0.72, 0.68]];
  let live, ref, person, whole, face, crown;

  function pair(liveIndex, refIndex) {
    live = data.heads[liveIndex];
    ref = data.heads[refIndex];
    person = data.people[live.person];
    whole = poseSteps(live.rotations, ref.rotations);
    face = splitFace(data, live, ref);
    crown = 0;
    for (let v = 0; v < n; v++) crown = Math.max(crown, person.bind[v * 3 + 1]);
  }

  // What each step still needs, given how much of it has been done.
  function assess(done) {
    const rotations = live.rotations.slice();
    rotations[1] = moveHead(live.rotations, {
      turn: whole.turn * done.turn, tilt: whole.tilt * done.tilt, lean: whole.lean * done.lean,
    });
    for (const j of [2, 3]) rotations[j] = blend(live.rotations[j], ref.rotations[j], done.eyes);
    const left = poseSteps(rotations, ref.rotations), gaze = gazeStep(rotations, ref.rotations);
    const steps = {};
    for (const id of HEAD_STEPS)
      steps[id] = { left: left[id], words: headWords(id, left[id], whole[id]) };
    steps.eyes = { left: gaze, words: eyeWords(gaze) };
    for (const [id, { size }] of Object.entries(face.summary)) {
      const remains = size * (1 - done[id]);
      const words = remains < TOLERANCE[id] ? '' : face.say(id);
      steps[id] = { left: remains, words: words && done[id] > 0.35 ? 'A little more' : words };
    }
    return { rotations, steps };
  }

  function draw({ rotations, steps }, { done, active, amount, colour, arrows }) {
    bind.set(person.bind);
    for (let i = 0; i < n * 3; i++) bind[i] += live.expression[i];
    for (const [id, field] of Object.entries(face.fields))
      if (done[id]) for (let i = 0; i < n * 3; i++) bind[i] += field[i] * done[id];
    const frames = jointFrames(person.joints, data.parents, rotations, live.translation);
    skin(points, bind, data.weights, frames);
    normals(normal, points, data.triangles);

    const groupOf = id => STEPS.find(s => s.id === id)?.group;
    const inView = STEPS.map(({ id }) => id).filter(id => steps[id].words && (id === active
      || amount === 'all' || amount === 'group' && groupOf(id) === groupOf(active)));
    const shown = id => colour && inView.includes(id);
    const together = inView.some(id => HEAD_STEPS.includes(id)) && inView.some(id => face.summary[id]);
    const headLeft = Math.hypot(...HEAD_STEPS.filter(shown).map(id => steps[id].left));
    const headHeat = headLeft ? Math.min(1, 0.25 + headLeft / FULL.pose) : 0;
    const gazeHeat = shown('eyes') ? Math.min(1, 0.25 + Math.hypot(steps.eyes.left.across, steps.eyes.left.up) / FULL.gaze) : 0;
    const fields = Object.entries(face.fields).filter(([id]) => shown(id)).map(([id, f]) => [f, 1 - done[id]]);
    for (let v = 0; v < n; v++) {
      const i = v * 3, kind = data.kind[v];
      let x = 0, y = 0, z = 0;
      for (const [field, rest] of fields) {
        x += field[i] * rest; y += field[i + 1] * rest; z += field[i + 2] * rest;
      }
      let hot = kind === 2 || kind === 3 ? 0 : Math.min(1, Math.hypot(x, y, z) * 1000 / FULL.face);
      if (kind === 1) hot = gazeHeat;
      // Head colour stays off the neck, and off the face when the face needs it.
      const pose = kind ? 0 : headHeat * data.weights[v * 4 + 1] ** 2 * (together ? 1 - data.reach[v] : 1);
      for (let c = 0; c < 3; c++) {
        const posed = base[kind][c] * (1 - pose) + blue[c] * pose;
        tint[i + c] = posed * (1 - hot) + orange[c] * hot;
      }
    }
    render({ camera: live.camera, size: live.size, points, normal, tint });

    const guides = createGuides(live.camera, frames[1], person.joints, crown);
    $('guides').setAttribute('viewBox', `0 0 ${live.size.join(' ')}`);
    const biggest = inView.filter(id => face.summary[id])
      .sort((a, b) => steps[b].left - steps[a].left).slice(0, FACE_ARROWS);
    $('guides').innerHTML = !arrows ? '' : inView.map(id => {
      if (!face.summary[id]) return guides[id](steps[id].left);
      if (!biggest.includes(id)) return '';
      return guides.face(face.summary[id].anchors.map(({ at, by }) => ({
        from: at.map((c, i) => c + by[i] * done[id] + (i === 2 ? 0.006 : 0)),
        by: by.map(c => c * (1 - done[id])),
      })));
    }).join('');
  }
  return { pair, assess, draw };
}

const nothing = () => Object.fromEntries(STEPS.map(({ id }) => [id, 0]));
const state = {
  ref: 0, live: 0, done: nothing(), focus: null,
  amount: 'one', colour: true, arrows: true, mirror: false, opacity: 0.9,
};
let study, queued = false, playing = 0;

function refresh() {
  if (!queued && study) {
    queued = true;
    requestAnimationFrame(() => { queued = false; paint(); });
  }
}

// The step to show: the one being worked on, else the first that needs work.
const current = steps => state.focus ?? STEPS.find(({ id }) => steps[id].words)?.id ?? null;

function paint() {
  const now = study.assess(state.done), active = current(now.steps);
  study.draw(now, { ...state, active });

  $('say').textContent = active ? now.steps[active].words || 'Good.' : 'That’s it. Hold it there.';
  for (const { id } of STEPS) {
    const row = $(`row-${id}`), { words } = now.steps[id];
    row.classList.toggle('active', id === active);
    row.classList.toggle('fine', !words);
    row.querySelector('.words').textContent = words || (state.done[id] ? 'Good' : 'Fine as it is');
    row.querySelector('input').value = state.done[id] * 100;
  }
  const progress = Math.max(...Object.values(state.done));
  // Once the head is moved it no longer lines up with the photo, so dim it.
  $('livePhoto').style.opacity = 1 - 0.7 * progress;
  $('mesh').style.opacity = state.opacity;
  $('scene').classList.toggle('mirror', state.mirror);
  $('opacityOut').textContent = `${Math.round(state.opacity * 100)}%`;
  $('next').disabled = !active || !!playing;
}

function choose(role, index, data) {
  stop();
  state[role] = index;
  state.done = nothing();
  state.focus = null;
  $(role === 'ref' ? 'refPhoto' : 'livePhoto').src = data.heads[index].photo;
  const strip = $(role === 'ref' ? 'pickRef' : 'pickLive');
  [...strip.children].forEach((b, i) => b.setAttribute('aria-pressed', i === index));
  study.pair(state.live, state.ref);
  refresh();
}

function stop() {
  cancelAnimationFrame(playing);
  playing = 0;
  $('play').textContent = 'Play every step';
}

// Eases one step to done, pauses on "Good.", then calls `then`.
function perform(id, then) {
  const from = state.done[id], start = performance.now();
  state.focus = id;
  const tick = now => {
    const t = Math.max(0, now - start) / 1000;
    state.done[id] = from + (1 - from) * smoothstep(0.7, 2.3, t);
    if (t < 2.9) playing = requestAnimationFrame(tick);
    else { state.focus = null; stop(); then?.(); }
    paint();
  };
  playing = requestAnimationFrame(tick);
}

const upcoming = () => current(study.assess(state.done).steps);

function playAll() {
  const id = upcoming();
  if (!id) { finish(); return; }
  perform(id, playAll);
  $('play').textContent = 'Pause';
}

// Steps too small to mention still differ a little. Close them all together.
function finish() {
  const from = { ...state.done }, start = performance.now();
  const tick = now => {
    const t = smoothstep(0, 0.8, (now - start) / 1000);
    for (const id in from) state.done[id] = from[id] + (1 - from[id]) * t;
    if (t < 1) playing = requestAnimationFrame(tick); else stop();
    paint();
  };
  playing = requestAnimationFrame(tick);
}

function reset() {
  stop();
  state.done = nothing();
  state.focus = null;
  refresh();
}

function wire(data) {
  for (const [role, strip] of [['ref', $('pickRef')], ['live', $('pickLive')]]) {
    data.heads.forEach((head, i) => {
      const button = document.createElement('button'), img = document.createElement('img');
      button.type = 'button';
      img.src = head.photo;
      img.alt = `Person ${head.person + 1}, photo ${data.heads.slice(0, i + 1).filter(h => h.person === head.person).length}`;
      button.append(img);
      button.addEventListener('click', () => choose(role, i, data));
      strip.append(button);
    });
  }
  const find = name => data.heads.findIndex(h => h.photo === `data/${name}.jpg`);
  for (const { name, ref, live } of EXAMPLES) {
    if (find(ref) < 0 || find(live) < 0) continue;
    const button = document.createElement('button');
    Object.assign(button, { type: 'button', textContent: name, className: 'quiet' });
    button.addEventListener('click', () => { choose('ref', find(ref), data); choose('live', find(live), data); });
    $('examples').append(button);
  }
  for (const { id, name, group } of STEPS) {
    const row = document.createElement('li');
    row.id = `row-${id}`;
    row.innerHTML = `<label for="do-${id}"><b>${name}</b><span class="words"></span></label>
      <input type="range" id="do-${id}" min="0" max="100" value="0">`;
    row.querySelector('input').addEventListener('input', e => {
      stop();
      state.done[id] = e.target.value / 100;
      state.focus = id;
      refresh();
    });
    // Let go, and the direction moves on to whatever is next.
    row.querySelector('input').addEventListener('change', () => { state.focus = null; refresh(); });
    $(`steps-${group}`).append(row);
  }
  for (const key of ['colour', 'arrows', 'mirror'])
    $(key).addEventListener('change', e => { state[key] = e.target.checked; refresh(); });
  $('amount').addEventListener('change', e => { state.amount = e.target.value; refresh(); });
  $('opacity').addEventListener('input', e => { state.opacity = e.target.value / 100; refresh(); });
  $('next').addEventListener('click', () => { const id = upcoming(); if (id) perform(id); });
  $('play').addEventListener('click', () => {
    if (playing) { stop(); state.focus = null; refresh(); return; }
    if (!upcoming()) reset();
    playAll();
  });
  $('reset').addEventListener('click', reset);
  new ResizeObserver(refresh).observe($('view'));
}

async function load() {
  const response = await fetch('data/heads.json');
  if (!response.ok) throw new Error(`heads.json: ${response.status}`);
  const chunks = [], reader = response.body.getReader();
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    $('status').textContent = `Loading heads… ${(received / 1e6).toFixed(1)} MB`;
  }
  return decode(JSON.parse(await new Blob(chunks).text()));
}

try {
  const data = await load();
  study = createStudy(data);
  wire(data);
  const start = saved => {
    const last = data.heads.length - 1, valid = saved?.done && 'jaw' in saved.done;
    if (valid) Object.assign(state, saved); // a republished page picks up where it was
    const { done } = state;
    const first = valid ? state : { ref: 5, live: 0 };
    state.live = Math.min(first.live, last);
    choose('ref', Math.min(first.ref, last), data);
    choose('live', state.live, data);
    state.done = done;
    for (const key of ['colour', 'arrows', 'mirror']) $(key).checked = state[key];
    $(`show-${state.amount}`).checked = true;
    $('opacity').value = state.opacity * 100;
    refresh();
  };
  const hot = window.claude?.hot;
  hot?.snapshot?.(() => ({ ...state }));
  if (hot?.ready) hot.ready(start); else start(hot?.data);
  $('status').textContent = '';
} catch (error) {
  $('status').textContent = `Could not load the heads. ${error.message}`;
}
