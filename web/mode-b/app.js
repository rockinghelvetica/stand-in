import {
  blend, gazeDelta, jointFrames, normals, poseDelta, skin, smoothstep, toMatrix,
} from './math.js';

const $ = id => document.getElementById(id);

// Differences that count as "fully hot" at 100% sensitivity.
const FULL = { pose: 20, gaze: 20, expression: 8, total: 40 };
// Pose first: expression colour is hidden above `from` degrees, full below `to`.
const GATE = { from: 12, to: 4 };
const ABOUT = {
  split: 'Pose colours the scalp, neck and shoulders, where expressions can’t reach. Expression colours the face. GNM’s soft masks blend the seam, so both show at once.',
  gated: 'Everything shows pose until the head is within about 12°. Then the face hands over to expression. One instruction at a time.',
  total: 'Each point is coloured by how far it must travel in all. Simple, but a small head turn drowns out the expression.',
};
const ARROW_SCALE = 3;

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
    region: new Uint8Array(bytes(raw.region)),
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
      uniform float lit;
      void main() {
        vec3 n = normalize(vNormal + vec3(0.0, 0.0, 1e-6));
        float facing = abs(n.z), key = max(0.0, dot(n, normalize(vec3(-0.5, -0.7, -0.6))));
        float shade = mix(1.0, 0.42 + 0.40 * facing + 0.25 * key, lit);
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

  return ({ camera, size, points, normal, tint, lines }) => {
    const width = Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio));
    const height = Math.round(width * size[1] / size[0]);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.uniform4f(uniform('lens'), camera[0][0] / size[0], camera[1][1] / size[1],
      camera[0][2] / size[0], camera[1][2] / size[1]);
    gl.uniform1f(uniform('lit'), 1);
    upload([points, normal, tint]);
    gl.drawElements(gl.TRIANGLES, triangles.length, gl.UNSIGNED_SHORT, 0);
    if (lines.length) {
      gl.disable(gl.DEPTH_TEST);
      gl.uniform1f(uniform('lit'), 0);
      const zeros = new Float32Array(lines.length);
      upload([new Float32Array(lines), zeros, zeros]);
      gl.drawArrays(gl.TRIANGLES, 0, lines.length / 3);
    }
  };
}

// Picks points at least `gap` metres apart, so darts don't clump on fine mesh.
function spread(points, allowed, gap = 0.009) {
  const kept = [];
  for (let v = 0; v < points.length / 3; v++) {
    const far = k => Math.hypot(points[v * 3] - points[k * 3], points[v * 3 + 1] - points[k * 3 + 1],
      points[v * 3 + 2] - points[k * 3 + 2]) > gap;
    if (allowed(v) && kept.every(far)) kept.push(v);
  }
  return kept;
}

function createStudy(data) {
  const n = data.kind.length;
  const render = createRenderer($('mesh'), data.triangles);
  const points = new Float32Array(n * 3), normal = new Float32Array(n * 3);
  const tint = new Float32Array(n * 3), bind = new Float32Array(n * 3);
  const shift = new Float32Array(n * 3), goal = new Float32Array(n * 3);
  const palette = {
    clay: color('--clay'), pose: color('--pose'),
    expression: color('--expression'), total: color('--total'),
  };
  // Base colour by part: skin, sclera, iris, pupil, teeth and gums, tongue.
  const base = [palette.clay, [0.95, 0.95, 0.93], [0.4, 0.37, 0.33], [0.08, 0.08, 0.08],
    [0.95, 0.94, 0.9], [0.8, 0.72, 0.68]];
  const sampled = spread(data.people[0].bind, v => data.region[v] && data.kind[v] === 0);

  return function draw(state) {
    const live = data.heads[state.live], ref = data.heads[state.ref];
    const person = data.people[live.person];
    const heat = state.sensitivity;

    // Expression offsets are identity-free, so subtracting them is Mode B's
    // whole expression comparison.
    const left = 1 - state.exprMatch;
    for (let i = 0; i < n * 3; i++) {
      shift[i] = (ref.expression[i] - live.expression[i]) * left;
      bind[i] = person.bind[i] + ref.expression[i] - shift[i];
    }
    const rotations = live.rotations.map((r, j) =>
      blend(r, ref.rotations[j], j < 2 ? state.poseMatch : state.exprMatch));
    const pose = poseDelta(rotations, ref.rotations);
    const gaze = gazeDelta(rotations, ref.rotations);

    const frames = jointFrames(person.joints, data.parents, rotations, live.translation);
    skin(points, bind, data.weights, frames);
    normals(normal, points, data.triangles);

    if (state.treatment === 'total') {
      // Same shoulders, same face shape: only pose and expression differ.
      for (let i = 0; i < n * 3; i++) goal[i] = bind[i] + shift[i];
      const target = jointFrames(person.joints, data.parents, ref.rotations, live.translation);
      // Pin both at the head joint so leaning the body doesn't count.
      const pin = f => [0, 1, 2].map(i => f[1].t[i] + f[1].r.slice(i * 3, i * 3 + 3)
        .reduce((s, c, k) => s + c * person.joints[1][k], 0));
      const a = pin(frames), b = pin(target);
      target.forEach(f => { f.t = f.t.map((c, i) => c + a[i] - b[i]); });
      skin(goal, goal.slice(), data.weights, target);
    }

    const poseHeat = Math.min(1, pose.total / FULL.pose * heat);
    const gazeHeat = Math.min(1, gaze / FULL.gaze * heat);
    const open = 1 - smoothstep(GATE.to, GATE.from, pose.total);
    const sums = data.regionNames.map(() => ({ size: 0, up: 0, count: 0 }));

    for (let v = 0; v < n; v++) {
      const i = v * 3, kind = data.kind[v];
      const size = Math.hypot(shift[i], shift[i + 1], shift[i + 2]) * 1000;
      const region = data.region[v];
      if (region) {
        const sum = sums[region - 1];
        sum.size += size; sum.up += shift[i + 1] * 1000; sum.count++;
      }
      let hot = Math.min(1, size / FULL.expression * heat), poseAmount = 0, hue = palette.expression;
      if (kind === 1) hot = gazeHeat;
      if (state.treatment === 'split') {
        poseAmount = poseHeat * (1 - data.reach[v]) * (kind ? 0 : 1);
        if (!kind) hot *= data.reach[v];
      } else if (state.treatment === 'gated') {
        poseAmount = kind ? 0 : poseHeat * (1 - open * data.reach[v]);
        hot *= open;
      } else {
        hue = palette.total;
        hot = Math.min(1, Math.hypot(goal[i] - points[i], goal[i + 1] - points[i + 1],
          goal[i + 2] - points[i + 2]) * 1000 / FULL.total * heat);
      }
      if (kind === 2 || kind === 3) hot = 0;
      for (let c = 0; c < 3; c++) {
        const posed = base[kind][c] * (1 - poseAmount) + palette.pose[c] * poseAmount;
        tint[i + c] = posed * (1 - hot) + hue[c] * hot;
      }
    }

    const lines = [];
    if (state.arrows) {
      const { r } = frames[1];
      for (const v of sampled) {
        const i = v * 3, d = shift.subarray(i, i + 3);
        if (Math.hypot(...d) < 0.0012 || normal[i + 2] > 0) continue;
        const from = points.subarray(i, i + 3);
        const to = [0, 3, 6].map((k, c) =>
          from[c] + ARROW_SCALE * (r[k] * d[0] + r[k + 1] * d[1] + r[k + 2] * d[2]));
        // A thin dart: wide at the start, pointed where the skin should go.
        const dx = to[0] - from[0], dy = to[1] - from[1], len = Math.hypot(dx, dy) || 1;
        const wx = -dy / len * 0.0011, wy = dx / len * 0.0011;
        lines.push(from[0] + wx, from[1] + wy, from[2], from[0] - wx, from[1] - wy, from[2], ...to);
      }
    }
    render({ camera: live.camera, size: live.size, points, normal, tint, lines });
    return {
      pose, gaze,
      regions: sums.map((s, i) => ({
        name: data.regionNames[i], size: s.size / s.count, up: s.up / s.count,
      })),
    };
  };
}

const state = {
  ref: 0, live: 0, treatment: 'split', poseMatch: 0, exprMatch: 0,
  sensitivity: 1, opacity: 0.9, arrows: false,
};
let draw, queued = false, playing = 0;

function refresh() {
  if (!queued && draw) {
    queued = true;
    requestAnimationFrame(() => { queued = false; paint(); });
  }
}

function paint() {
  const { pose, gaze, regions } = draw(state);
  const cue = (value, plus, minus) => Math.abs(value) < 2 ? 'Matched'
    : `${Math.round(Math.abs(value))}° ${value > 0 ? plus : minus}`;
  $('turn').textContent = cue(pose.turn, 'to their left', 'to their right');
  $('tilt').textContent = cue(pose.tilt, 'chin down', 'chin up');
  $('lean').textContent = cue(pose.lean, 'towards right shoulder', 'towards left shoulder');
  $('gaze').textContent = gaze < 3 ? 'Matched' : `${Math.round(gaze)}° off`;

  regions.forEach((region, i) => {
    const row = $('bars').children[i];
    const way = Math.abs(region.up) > 0.6 * region.size && region.size > 0.5
      ? (region.up > 0 ? ' up' : ' down') : '';
    row.querySelector('meter').value = region.size;
    row.querySelector('b').textContent = region.size.toFixed(1) + way;
  });

  $('mesh').style.setProperty('opacity', state.opacity);
  // Once the head is moved it no longer lines up with the photo, so dim it.
  $('livePhoto').style.setProperty('opacity', 1 - 0.75 * Math.max(state.poseMatch, state.exprMatch));
  $('poseOut').textContent = `${Math.round(state.poseMatch * 100)}% matched`;
  $('exprOut').textContent = `${Math.round(state.exprMatch * 100)}% matched`;
  $('poseMatch').value = state.poseMatch * 100;
  $('exprMatch').value = state.exprMatch * 100;
  $('sensOut').textContent = `${Math.round(state.sensitivity * 100)}%`;
  $('opacityOut').textContent = `${Math.round(state.opacity * 100)}%`;
  for (const [id, full] of [['poseMax', FULL.pose], ['exprMax', FULL.expression], ['totalMax', FULL.total]])
    $(id).textContent = +(full / state.sensitivity).toFixed(1);
  $('about').textContent = ABOUT[state.treatment];
  for (const key of $('keys').children)
    key.hidden = key.classList.contains('total') !== (state.treatment === 'total');
}

function choose(role, index, data) {
  stop();
  state[role] = index;
  state.poseMatch = state.exprMatch = 0;
  $(role === 'ref' ? 'refPhoto' : 'livePhoto').src = data.heads[index].photo;
  const strip = $(role === 'ref' ? 'pickRef' : 'pickLive');
  [...strip.children].forEach((b, i) => b.setAttribute('aria-pressed', i === index));
  refresh();
}

function stop() {
  cancelAnimationFrame(playing);
  playing = 0;
  $('play').textContent = 'Play the match';
}

function play() {
  if (playing) { stop(); return; }
  if (state.poseMatch === 1 && state.exprMatch === 1) state.poseMatch = state.exprMatch = 0;
  const pose = state.poseMatch, expr = state.exprMatch, start = performance.now();
  $('play').textContent = 'Pause';
  const step = now => {
    const t = Math.max(0, now - start) / 1000; // pose for 2.5 s, then expression for 2.5 s
    state.poseMatch = pose + (1 - pose) * smoothstep(0, 2.5, t);
    state.exprMatch = expr + (1 - expr) * smoothstep(2.5, 5, t);
    paint();
    if (t < 5) playing = requestAnimationFrame(step); else stop();
  };
  playing = requestAnimationFrame(step);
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
  for (const name of data.regionNames) {
    const row = document.createElement('li'), label = document.createElement('span');
    const meter = document.createElement('meter'), value = document.createElement('b');
    label.textContent = name;
    Object.assign(meter, { min: 0, max: 12 });
    meter.setAttribute('aria-label', name);
    row.append(label, meter, value);
    $('bars').append(row);
  }
  const slider = (id, key) => $(id).addEventListener('input', e => {
    stop();
    state[key] = e.target.value / 100;
    refresh();
  });
  slider('poseMatch', 'poseMatch');
  slider('exprMatch', 'exprMatch');
  slider('sensitivity', 'sensitivity');
  slider('opacity', 'opacity');
  $('arrows').addEventListener('change', e => { state.arrows = e.target.checked; refresh(); });
  $('treatments').addEventListener('change', e => { state.treatment = e.target.value; refresh(); });
  $('play').addEventListener('click', play);
  $('reset').addEventListener('click', () => {
    stop();
    state.poseMatch = state.exprMatch = 0;
    refresh();
  });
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
  draw = createStudy(data);
  wire(data);
  const start = saved => {
    const last = data.heads.length - 1;
    choose('ref', Math.min(saved?.ref ?? 1, last), data);
    choose('live', Math.min(saved?.live ?? 7, last), data);
    Object.assign(state, saved); // a republished page picks up where it was
    $('sensitivity').value = state.sensitivity * 100;
    $('opacity').value = state.opacity * 100;
    $('arrows').checked = state.arrows;
    $(`t-${state.treatment}`).checked = true;
    refresh();
  };
  const hot = window.claude?.hot;
  hot?.snapshot?.(() => ({ ...state }));
  if (hot?.ready) hot.ready(start); else start(hot?.data);
  $('status').textContent = '';
} catch (error) {
  $('status').textContent = `Could not load the heads. ${error.message}`;
}
