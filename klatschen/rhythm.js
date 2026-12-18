// Pure rhythm logic: no DOM, so it can be tested in Node (rhythm.test.mjs).

// shortcut: every number here is a first guess made without her device. Tune them on her real phone
// and voice (clap a few patterns, speak a few, see what is missed or heard twice) before trusting the mic.
export const TUNING = {
  frameMs: 20, // how often the mic level is read
  // A clap: the level jumps to `rise` times the recent average and is at least `gate`.
  clap: { gate: 0.06, rise: 3, refractoryMs: 130 },
  // A spoken syllable: starts above `on`, ends after `hangMs` below `off`. Shorter than `minMs` is a click, not a syllable.
  // Inside one breath ("ta ta" without a pause) a drop below `dip` x peak followed by a `rebound` x rise is a new syllable.
  voice: { on: 0.02, off: 0.012, hangMs: 80, minMs: 60, dip: 0.35, rebound: 2.2 },
  // Each gap between note starts may be off by `tol` (clapping) or `speakTol` (speaking).
  // A spoken long note must sound for at least `held` of its length; the last note for at most `cap` times its length.
  judge: { tol: 0.35, speakTol: 0.42, held: 0.55, cap: 1.7, alone: 600 }, // alone: ms per beat for a single note (Miau Miau's tempo)
};

export function rms(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

// File name of the recorded voice clip for a spoken line: "Jetzt du! Klatsch!" -> "jetzt-du-klatsch".
export const clipName = (text) => text.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).replace(/-$/, '');

// "ti-ti ta ta-a" -> note lengths in beats: [0.5, 0.5, 1, 2]. "ta-a-a-a" is a whole note (4).
export const parseBeat = (beat) => beat.trim().split(/\s+/).flatMap((t) => ({ ta: [1], 'ti-ti': [0.5, 0.5], 'ta-a': [2], 'ta-a-a-a': [4] })[t]
  ?? (() => { throw new Error(`unknown beat "${t}"`); })());

const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Her tempo in ms per beat, from the note start times. The median ignores one or two wrong gaps, so
// clapping every note equally long does not average out into "close enough".
export function tempo(starts, beats) {
  const per = starts.slice(1).map((t, i) => (t - starts[i]) / beats[i]);
  return per.length ? median(per) : NaN;
}

// Did she clap or speak this pattern? `starts`: note start times in ms. `lens`: how long each note sounded in ms
// (only used when mode is 'speak'; a clap has no length). Any steady tempo counts.
// The last note's length can't be heard when clapping (nothing follows it), so clapping only checks the gaps.
// Returns { ok } or { ok: false, why: 'few' | 'short' | 'rhythm', at }.
export function judge(starts, lens, beats, mode = 'clap', j = TUNING.judge) {
  if (starts.length < beats.length) return { ok: false, why: 'few' };
  const ms = tempo(starts, beats) || j.alone; // one note has no gap to read her tempo from
  if (!(ms > 200 && ms < 2000)) return { ok: false, why: 'rhythm' };
  const tol = mode === 'speak' ? j.speakTol : j.tol;
  for (let i = 0; i < beats.length - 1; i++) {
    const want = beats[i] * ms, off = starts[i + 1] - starts[i] - want;
    if (Math.abs(off) > tol * want) return { ok: false, why: off < 0 && beats[i] >= 2 ? 'short' : 'rhythm', at: i };
  }
  if (mode !== 'speak') return { ok: true };
  for (let i = 0; i < beats.length; i++) {
    if (beats[i] >= 2 && lens[i] < j.held * beats[i] * ms) return { ok: false, why: 'short', at: i };
  }
  const last = beats.length - 1;
  if (lens[last] > j.cap * Math.max(1, beats[last]) * ms) return { ok: false, why: 'rhythm', at: last };
  return { ok: true };
}

// Clap onsets from a stream of mic levels. feed(level, tMs) returns true on the frame a clap starts.
export function createClapDetector(o = TUNING.clap) {
  let avg = 0, last = -Infinity;
  return function feed(level, t) {
    const hit = level >= o.gate && level >= avg * o.rise && t - last >= o.refractoryMs;
    avg += 0.1 * (level - avg);
    if (hit) last = t;
    return hit;
  };
}

// Spoken syllables from a stream of mic levels. feed(level, tMs) returns { start: tMs } once a syllable has
// lasted `minMs` (start is when it really began), { end: tMs } when it is over, otherwise null.
export function createVoiceSegmenter(o = TUNING.voice) {
  let start = null, told = false, peak = 0, trough = 0, troughAt = 0, below = null;
  const open = (level, t) => { start = t; told = false; peak = trough = level; troughAt = t; below = null; };
  const close = (t) => { const was = told; start = null; return was ? { end: t } : null; };
  return function feed(level, t) {
    if (start == null) { if (level >= o.on) open(level, t); return null; }
    if (level < o.off) {
      below ??= t;
      return t - below >= o.hangMs ? close(below) : null;
    }
    below = null;
    if (told && trough < peak * o.dip && level > trough * o.rebound) { // "ta ta" in one breath
      const end = troughAt;
      open(level, t);
      return { end };
    }
    if (level > peak) { peak = trough = level; troughAt = t; } else if (level < trough) { trough = level; troughAt = t; }
    if (!told && t - start >= o.minMs) { told = true; return { start }; }
    return null;
  };
}

// Thresholds for this room and this child, from one loud clap: `noise` is the quiet level, `peak` the clap.
// Returns null when no clap stood out (then the defaults stay).
export function calibrate(noise, peak, base = TUNING) {
  if (!(peak >= 0.02 && peak >= noise * 5)) return null;
  const on = Math.min(0.08, Math.max(0.008, noise * 4));
  return {
    clap: { ...base.clap, gate: Math.max(peak * 0.25, on * 2) },
    voice: { ...base.voice, on, off: on * 0.6 },
  };
}
