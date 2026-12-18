import test from 'node:test';
import assert from 'node:assert/strict';
import { TUNING, clipName, parseBeat, tempo, judge, createClapDetector, createVoiceSegmenter, calibrate, rms } from './rhythm.js';

const F = TUNING.frameMs;
// Start times for a pattern played perfectly at `ms` per beat.
const starts = (beats, ms = 600) => beats.map((_, i) => beats.slice(0, i).reduce((a, b) => a + b, 0) * ms);
// A mic level stream: `events` are [startMs, lenMs, level]; everything else is room noise.
function stream(events, totalMs, shape = (age, len, level) => level, noise = 0.004) {
  const out = [];
  for (let t = 0; t < totalMs; t += F) {
    const e = events.find(([s, len]) => t >= s && t < s + len);
    out.push([e ? shape(t - e[0], e[1], e[2]) : noise, t]);
  }
  return out;
}
const clapShape = (age, len, level) => level * Math.exp(-age / 25); // sharp attack, fast decay

test('parseBeat and clipName', () => {
  assert.deepEqual(parseBeat('ti-ti ta ta-a ta-a-a-a'), [0.5, 0.5, 1, 2, 4]);
  assert.throws(() => parseBeat('ta tu'));
  assert.equal(clipName('Jetzt du! Klatsch!'), 'jetzt-du-klatsch');
  assert.equal(clipName('Fast! Der Rhythmus war noch nicht ganz richtig. Hör noch mal zu.'), 'fast-der-rhythmus-war-noch-nicht-ganz-richtig-hor-noch-mal-z');
  assert.ok(Math.abs(rms(new Float32Array([0.5, -0.5, 0.5, -0.5])) - 0.5) < 1e-6);
});

test('clapping: any steady tempo counts, small wobble is fine', () => {
  const beats = parseBeat('ta ta ta-a ta');
  for (const ms of [350, 600, 1100]) assert.ok(judge(starts(beats, ms), [], beats).ok, `${ms} ms per beat`);
  const wobbly = starts(beats).map((t, i) => t + [0, 70, -60, 90][i]);
  assert.ok(judge(wobbly, [], beats).ok);
  assert.equal(tempo(starts(beats, 500), beats), 500);
});

test('clapping every note equally long is not the pattern', () => {
  for (const p of ['ta ta ta-a ta', 'ta ta ta-a-a-a ta', 'ti-ti ta ti-ti ta', 'ta ta ta ta ta-a ta-a']) {
    const beats = parseBeat(p);
    assert.equal(judge(beats.map((_, i) => i * 500), [], beats).ok, false, p);
  }
  const beats = parseBeat('ta ta ta-a ta ta');
  assert.deepEqual(judge([0, 600, 1200, 1800, 2400], [], beats), { ok: false, why: 'short', at: 2 });
});

test('too few claps, and a tempo that is no tempo', () => {
  const beats = parseBeat('ta ta ta ta');
  assert.deepEqual(judge([0, 600, 1200], [], beats), { ok: false, why: 'few' });
  assert.equal(judge([0, 50, 100, 150], [], beats).ok, false);
});

test('speaking: long notes must really be held', () => {
  const beats = parseBeat('ta-a ta-a ta-a-a-a'), at = starts(beats);
  assert.ok(judge(at, [1000, 1000, 2000], beats, 'speak').ok);
  assert.ok(judge(at, [800, 900, 1500], beats, 'speak').ok, 'a breath before the next note is fine');
  assert.deepEqual(judge(at, [1000, 1000, 1100], beats, 'speak'), { ok: false, why: 'short', at: 2 }, 'Ta-a-a-a said like Ta-a');
  assert.deepEqual(judge(at, [200, 1000, 2000], beats, 'speak'), { ok: false, why: 'short', at: 0 }, 'Ta-a said like Ta');
  assert.ok(judge(at, [200, 200, 200], beats, 'clap').ok, 'clapping has no length');
});

test('speaking: a last Ta held like a long note is wrong', () => {
  const beats = parseBeat('ta ta ta-a ta'), at = starts(beats);
  assert.ok(judge(at, [300, 300, 1000, 300], beats, 'speak').ok);
  assert.equal(judge(at, [300, 300, 1000, 1500], beats, 'speak').ok, false);
});

test('clap detector: one onset per clap, none from noise or a slow swell', () => {
  const run = (frames) => { const feed = createClapDetector(); return frames.filter(([l, t]) => feed(l, t)).map(([, t]) => t); };
  const claps = [[200, 120, 0.4], [800, 120, 0.3], [1100, 120, 0.35], [1400, 120, 0.4], [2000, 120, 0.3]];
  assert.deepEqual(run(stream(claps, 2600, clapShape)), claps.map(([t]) => t));
  assert.deepEqual(run(stream([], 2000)), []);
  const swell = stream([[200, 1500, 0.2]], 2000, (age, len, level) => level * Math.sin((Math.PI * age) / len)); // someone talking
  assert.ok(run(swell).length <= 1);
});

test('clap detector output is judged as the pattern it was', () => {
  const beats = parseBeat('ti-ti ta ta-a ta');
  const frames = stream(starts(beats, 500).map((t) => [t + 100, 120, 0.4]), 3500, clapShape);
  const feed = createClapDetector();
  const heard = frames.filter(([l, t]) => feed(l, t)).map(([, t]) => t);
  assert.ok(judge(heard, [], beats).ok);
});

function segments(frames) {
  const feed = createVoiceSegmenter(), out = [];
  for (const [l, t] of frames) {
    const e = feed(l, t);
    if (e?.start != null) out.push({ start: e.start });
    if (e?.end != null) out.at(-1).len = e.end - out.at(-1).start;
  }
  return out;
}
const near = (a, b, slack = 2 * F) => Math.abs(a - b) <= slack;

test('voice segmenter: start and length of spoken syllables', () => {
  const said = [[200, 260, 0.1], [800, 260, 0.1], [1400, 1100, 0.12], [2600, 240, 0.1]]; // ta ta ta-a ta
  const got = segments(stream(said, 3400));
  assert.equal(got.length, 4);
  got.forEach((g, i) => { assert.ok(near(g.start, said[i][0]), `start ${i}`); assert.ok(near(g.len, said[i][1]), `len ${i}`); });
});

test('voice segmenter: a wobbly held note stays one note, a click is ignored', () => {
  const wobble = (age, len, level) => level * (0.75 + 0.25 * Math.sin(age / 60)); // "ta-ja-ja-ja": never really drops
  const held = segments(stream([[200, 2000, 0.1]], 2800, wobble));
  assert.equal(held.length, 1);
  assert.ok(near(held[0].len, 2000, 3 * F));
  assert.deepEqual(segments(stream([[200, 20, 0.3]], 800)), []);
});

test('voice segmenter: "ti-ti" in one breath splits at the dip', () => {
  // two syllables with no silence between: the level only drops to a quarter for 40 ms
  const twoHumps = (age, len, level) => (age >= 240 && age < 280 ? level * 0.25 : level);
  const got = segments(stream([[200, 520, 0.12]], 1200, twoHumps));
  assert.equal(got.length, 2);
  assert.ok(near(got[1].start, 480));
});

test('spoken stream end to end: held long notes pass, clipped ones fail', () => {
  const beats = parseBeat('ta ta ta-a ta-a-a-a'), at = starts(beats, 500).map((t) => t + 200); // 4 beats, then a whole note
  const speak = (lens) => {
    const got = segments(stream(at.map((t, i) => [t, lens[i], 0.1]), 5200));
    return judge(got.map((g) => g.start), got.map((g) => g.len), beats, 'speak');
  };
  assert.ok(speak([250, 250, 850, 1700]).ok);
  assert.equal(speak([250, 250, 850, 500]).why, 'short');
  assert.equal(speak([250, 250, 250, 1700]).why, 'short');
});

test('calibrate: thresholds follow the room, nothing heard keeps the defaults', () => {
  assert.equal(calibrate(0.004, 0.01), null);
  const quiet = calibrate(0.002, 0.4), loud = calibrate(0.015, 0.4);
  assert.ok(quiet.clap.gate > quiet.voice.on && quiet.voice.off < quiet.voice.on);
  assert.ok(loud.voice.on > quiet.voice.on);
  assert.equal(quiet.clap.gate, 0.1);
});

test('a single held note is judged against Miau Miau\'s tempo', () => {
  assert.equal(judge([0], [2300], [4], 'speak').ok, true);
  assert.equal(judge([0], [600], [4], 'speak').why, 'short');
});
