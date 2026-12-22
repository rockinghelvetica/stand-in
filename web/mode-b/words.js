// Turns what's left to do into something you'd say to the person in the chair.
// "left" and "right" are always the subject's own.

// Below these a step is done. Set just above what two different people making the
// same face differ by in the sample photos; asking for less would chase noise.
export const TOLERANCE = {
  turn: 3, tilt: 3, lean: 3, eyes: 6, // degrees
  jaw: 1.5, lips: 3.5, brows: 3, lids: 2, cheeks: 2.5, tongue: 3, // mm
};

const HEAD = {
  turn: ['Turn your head to your left', 'Turn your head to your right', 'to your left', 'to your right'],
  tilt: ['Chin down', 'Chin up', 'down', 'up'],
  lean: ['Tip your head to your right shoulder', 'Tip your head to your left shoulder', 'to the right', 'to the left'],
};

// `left` is what remains in degrees, `whole` is what the step started with.
export function headWords(step, left, whole) {
  const size = Math.abs(left), [plus, minus, more, less] = HEAD[step];
  if (size < TOLERANCE[step]) return '';
  const way = left > 0;
  if (left * whole < 0) return `Too far, back ${way ? more : less}`;
  if (size < 0.8 * Math.abs(whole) && size < 8) return `A little more ${way ? more : less}`;
  return (way ? plus : minus) + (Math.abs(whole) < 8 ? ', just a little' : '');
}

export function eyeWords({ across, up }) {
  if (Math.hypot(across, up) < TOLERANCE.eyes) return '';
  const ways = [];
  if (Math.abs(up) > 2) ways.push(up > 0 ? 'up' : 'down');
  if (Math.abs(across) > 2) ways.push(`to your ${across > 0 ? 'left' : 'right'}`);
  return `Look ${ways.join(' and ')}, with just your eyes`;
}

// Each option: OpenXR channels, what to say for more of it, and for less.
// A fourth value makes an option win over a stronger but vaguer one.
// {side} becomes "left", "right", or nothing when both sides should move.
const FACE = {
  brows: [
    [['inner_brow_raiser', 'outer_brow_raiser'], 'Raise your {side} eyebrow{s}', 'Lower your {side} eyebrow{s}'],
    [['brow_lowerer'], 'Furrow your brow', 'Stop frowning'],
  ],
  lids: [
    [['eyes_closed'], 'Close your {side} eye{s}', 'Open your {side} eye{s}', 2],
    [['lid_tightener'], 'Squint your {side} eye{s}', 'Relax the squint'],
    [['upper_lid_raiser'], 'Open your {side} eye{s} wide', 'Soften your {side} eye{s}'],
  ],
  cheeks: [
    [['cheek_raiser'], 'Lift your cheeks, smile with your eyes', 'Let your cheeks drop'],
    [['cheek_puff'], 'Puff out your cheeks', 'Let the air out of your cheeks'],
    [['cheek_suck'], 'Suck in your cheeks', 'Stop sucking in your cheeks'],
    [['nose_wrinkler'], 'Scrunch your nose', 'Relax your nose'],
  ],
  lips: [
    [['lip_corner_puller', 'dimpler'], 'Smile more', 'Ease off the smile'],
    [['lip_pucker', 'lip_funneler'], 'Push your lips forward, like a kiss', 'Relax your lips back'],
    [['lower_lip_depressor', 'upper_lip_raiser'], 'Show your teeth', 'Cover your teeth'],
    [['lip_corner_depressor'], 'Turn the corners of your mouth down', 'Stop turning your mouth down'],
  ],
  tongue: [[['tongue_out'], 'Stick your tongue out', 'Put your tongue away']],
};
const VAGUE = {
  brows: ['Lift your brows a touch', 'Relax your brows a touch'],
  lids: ['Open your eyes a touch', 'Relax your eyelids a touch'],
  cheeks: ['Lift your cheeks a touch', 'Relax your cheeks a touch'],
  lips: ['Bring your mouth up a touch', 'Relax your mouth a touch'],
  tongue: ['Lift your tongue', 'Lower your tongue'],
};

const mean = list => list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0;

// change: {channel name: target score - live score}. up: average rise in mm.
export function faceWords(part, change, up) {
  let best = { size: 0.15 };
  for (const [stems, more, less, weight = 1] of FACE[part]) {
    const side = letter => mean(Object.keys(change)
      .filter(k => stems.some(s => k === s || k.startsWith(`${s}_${letter}`))).map(k => change[k]));
    const l = side('l'), r = side('r'), size = weight * Math.max(Math.abs(l), Math.abs(r));
    if (size > best.size) best = { size, l, r, more, less };
  }
  if (!best.more) return VAGUE[part][up > 0 ? 0 : 1];
  const { l, r } = best, lead = Math.abs(l) > Math.abs(r) ? l : r;
  const only = Math.abs(l) < 0.4 * Math.abs(r) || l * r < 0 && Math.abs(l) < Math.abs(r) ? 'right'
    : Math.abs(r) < 0.4 * Math.abs(l) || l * r < 0 ? 'left' : '';
  return (lead > 0 ? best.more : best.less)
    .replace('{side} ', only && `${only} `).replace('{s}', only ? '' : 's');
}

export const jawWords = open => open > 0
  ? (open > 0.3 ? 'Open your mouth' : 'Open your mouth a little')
  : (open < -0.3 ? 'Close your mouth' : 'Close your mouth a little');
