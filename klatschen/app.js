import { TUNING, calibrate, clipName, createClapDetector, createVoiceSegmenter, judge, parseBeat, rms } from './rhythm.js';

const $ = (id) => document.getElementById(id);
const BEAT = 0.6; // seconds per Ta when Miau Miau shows a pattern
const SYL = { 4: 'Ta‑a‑a‑a', 2: 'Ta‑a', 1: 'Ta', 0.5: 'Ti' };
const NAME = { 4: 'Ganze Note', 2: 'Halbe Note', 1: 'Viertelnote', 0.5: 'Achtelnote' };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Each step is [mode, pattern, line?]: Miau Miau says the line, shows the pattern, then she claps or speaks it.
//   clap: only the gaps between claps are judged, so a clapped pattern never ends on a long note.
//   speak: how long each syllable sounds is judged too, so a pattern may end on Ta-a or Ta-a-a-a.
// `secret` hides the syllables under the notes until she has done them: she has to read the note itself.
// `cake`: the Katzenkuchen shows where the names come from. One cake always lasts four beats; the more kittens
// share it, the smaller (and quicker) each piece. Each slice is eaten while its note sounds.
const ENTCHEN_A = 'ta ta ta ta ta-a ta-a', ENTCHEN_B = 'ta ta ta ta ta-a-a-a';
const LESSONS = [
  { title: 'Der Katzenkuchen', icons: '🎂', cake: true,
    intro: 'Schau mal, ein Katzenkuchen! Ein Kuchen dauert immer vier Schläge, egal wie viele Kätzchen mitessen.',
    steps: [
      ['speak', 'ta-a-a-a', 'Mama Katze isst den ganzen Kuchen allein. Ganz langsam: Ta-a-a-a. Das ist die ganze Note.'],
      ['speak', 'ta-a ta-a', 'Zwei Kätzchen teilen den Kuchen. Jedes bekommt eine Hälfte: Ta-a, Ta-a. Das sind halbe Noten.'],
      ['clap', 'ta ta ta ta', 'Vier Kätzchen! Jedes bekommt ein Viertel: Ta, Ta, Ta, Ta. Das sind Viertelnoten.'],
      ['clap', 'ti-ti ti-ti ti-ti ti-ti', 'Acht kleine Kätzchen futtern ganz schnell. Jedes bekommt ein Achtel: Ti-ti, Ti-ti, Ti-ti, Ti-ti. Das sind Achtelnoten.'],
    ] },
  { title: 'Ta und Ti‑ti', icons: [1, 0.5],
    intro: 'Die Viertelnote heißt Ta. Zwei Achtelnoten mit Balken heißen Ti-ti. Die sind doppelt so schnell!',
    steps: [['clap', 'ta ta ta ta'], ['clap', 'ti-ti ta ti-ti ta'], ['speak', 'ta ta ti-ti ta']] },
  { title: 'Ta‑a', icons: [2],
    intro: 'Die halbe Note hat einen weißen Kopf. Sie heißt Ta-a und dauert zwei Schläge.',
    steps: [['clap', 'ta ta ta-a ta'], ['speak', 'ta-a ta-a'], ['speak', 'ta ta ta-a']] },
  { title: 'Ta‑a‑a‑a', icons: [4],
    intro: 'Die ganze Note hat keinen Hals. Sie heißt Ta-a-a-a und dauert vier Schläge. Ganz lang!',
    steps: [['clap', 'ta ta ta-a-a-a ta'], ['speak', 'ta ta ta ta ta-a-a-a'], ['speak', 'ta-a ta-a ta-a-a-a']] },
  { title: 'Alle gemischt', icons: [0.5, 1, 2, 4], secret: true,
    intro: 'Jetzt alle Noten durcheinander. Schau genau hin!',
    steps: [['clap', 'ti-ti ta ta-a ta'], ['speak', 'ta-a ti-ti ta ta-a-a-a'], ['speak', 'ta ta-a ta ta-a-a-a']] },
  { title: 'Alle meine Entchen', icons: '🦆', secret: true,
    intro: 'Alle meine Entchen! Sprich das Lied auf Ta.',
    steps: [ENTCHEN_A, ENTCHEN_B, ENTCHEN_B, ENTCHEN_A, ENTCHEN_B].map((p) => ['speak', p]) },
  { title: 'Hänschen klein', icons: '🎒', secret: true,
    intro: 'Hänschen klein! Sprich das Lied auf Ta.',
    steps: ['ta ta ta-a', 'ta ta ta-a', 'ta ta ta ta ta ta ta-a', 'ta ta ta-a', 'ta ta ta-a', 'ta ta ta ta ta-a-a-a'].map((p) => ['speak', p]) },
];
const PROMPT = { clap: 'Jetzt du! Klatsch!', speak: 'Jetzt du! Sprich!' };
const FEEDBACK = {
  few: 'Fast! Da fehlen noch Noten. Hör noch mal zu.',
  short: 'Fast! Die lange Note war zu kurz. Halt sie länger aus!',
  rhythm: 'Fast! Der Rhythmus war noch nicht ganz richtig. Hör noch mal zu.',
};

// A real note symbol whose head has cat ears: white head = ganze/halbe, Hals = all but ganze, Fähnchen = achtel.
// `flag: false` for Ti-ti pairs, which get a Balken (beam) instead.
function noteSvg(b, flag = true) {
  const whole = b === 4, hollow = b >= 2;
  const head = `<g transform="translate(${whole ? 20 : 15} 62) rotate(${whole ? 0 : -20})">`
    + '<path d="M-9 -4 L-7 -15 L-1 -8 Z M9 -4 L7 -15 L1 -8 Z" fill="currentColor"/>'
    + `<ellipse rx="${whole ? 12 : 10.5}" ry="7.5" fill="${hollow ? '#fff' : 'currentColor'}" stroke="currentColor" stroke-width="${hollow ? 3.5 : 0}"/></g>`;
  const stem = whole ? '' : '<path d="M25 59 V8" stroke="currentColor" stroke-width="3"/>';
  const fl = b < 1 && flag ? '<path d="M25 8 C25 18 37 22 35 36 C35 28 29 22 25 20 Z" fill="currentColor"/>' : '';
  return `<svg viewBox="0 0 40 76" aria-hidden="true">${head}${stem}${fl}</svg>`;
}

// The Katzenkuchen cut into n slices, clockwise from the top, with a kitten beside each slice (Mama Katze when n is 1).
function cakeSvg(n) {
  const C = 80, R = 46, at = (a, r) => [C + r * Math.sin(a), C - r * Math.cos(a)].map((v) => +v.toFixed(1));
  const parts = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 2 * Math.PI, b = ((i + 1) / n) * 2 * Math.PI, size = n === 1 ? 40 : 24;
    const d = n === 1 ? `M${C - R} ${C}a${R} ${R} 0 1 0 ${2 * R} 0a${R} ${R} 0 1 0 ${-2 * R} 0`
      : `M${C} ${C}L${at(a, R)}A${R} ${R} 0 0 1 ${at(b, R)}Z`;
    const [x, y] = at(n === 1 ? Math.PI : (a + b) / 2, R + 4 + size / 2);
    return `<path class="slice" d="${d}"/><use href="#toon" x="${x - size / 2}" y="${y - size / 2}" width="${size}" height="${size}"/>`;
  });
  return `<svg viewBox="-12 -12 184 184" aria-hidden="true">${parts.join('')}</svg>`;
}

// shortcut: progress lives in this browser only; fine for one child on one device.
const store = {
  get() { try { return JSON.parse(localStorage.getItem('miau-klatschen-done') || '[]'); } catch { return []; } },
  add(i) { try { localStorage.setItem('miau-klatschen-done', JSON.stringify([...new Set([...this.get(), i])])); } catch {} },
};

/* ---------------- Sound ---------------- */
let ctx, bus;
let quietUntil = 0; // ignore the mic while our own speaker is making sound
function out() {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') ctx.resume();
  if (!bus) { bus = ctx.createGain(); bus.connect(ctx.destination); }
  return bus;
}
// Cuts off everything already scheduled (a demo she walked away from).
function silence() { bus?.disconnect(); bus = null; }

// The soft click of the beat.
function tick(at = 0) {
  const to = out(), t = ctx.currentTime + at;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = 1100;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.12, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g).connect(to);
  o.start(t); o.stop(t + 0.06);
}

// Miau Miau plays one note, `len` seconds long: a glockenspiel strike, and under it a soft round tone that
// lasts as long as the note, so a Ta-a-a-a is heard to be long. Without `len` it sounds until the returned function is called.
function sing(at = 0, len) {
  const to = out(), t = ctx.currentTime + at, f0 = 784; // G5
  const body = ctx.createGain();
  // The strike: inharmonic partials of a metal bar, each dying away faster than the one below.
  [[1, 0.22, 1.2], [2.76, 0.07, 0.4], [5.4, 0.03, 0.15]].forEach(([k, peak, decay]) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = f0 * k;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g).connect(to);
    o.start(t); o.stop(t + decay + 0.05);
  });
  const o = ctx.createOscillator();
  o.type = 'triangle';
  o.frequency.value = f0;
  body.gain.setValueAtTime(0.0001, t);
  body.gain.exponentialRampToValueAtTime(0.07, t + 0.06);
  o.connect(body).connect(to);
  o.start(t);
  const stop = (when) => { body.gain.cancelScheduledValues(when); body.gain.setTargetAtTime(0.0001, when, 0.03); o.stop(when + 0.25); };
  if (len) stop(t + Math.max(0.08, len - 0.1)); // ends a little early, so two notes in a row stay two notes
  return () => stop(ctx.currentTime);
}

// Miau Miau speaks the syllables in the demo: Ta, Ta-a, Ta-a-a-a, Ti-ti (assets/voice/, see README).
// Decoded into the audio context so each one starts exactly on its note. A missing clip just stays silent.
const SYL_CLIP = { 4: 'Ta-a-a-a', 2: 'Ta-a', 1: 'Ta', 0.5: 'Ti-ti' };
let sylBufs = null;
// Resolves to { beats: AudioBuffer or null }.
function loadSyllables() {
  sylBufs ??= Promise.all(Object.entries(SYL_CLIP).map(([b, text]) =>
    fetch(`assets/voice/${clipName(text)}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
      .then((a) => ctx.decodeAudioData(a)).catch(() => null).then((buf) => [b, buf]))).then(Object.fromEntries);
  return sylBufs;
}
function syllable(bufs, b, at, len) {
  const buf = bufs[b];
  if (!buf) return;
  const to = out(), t = ctx.currentTime + at, src = ctx.createBufferSource(), g = ctx.createGain();
  src.buffer = buf;
  g.gain.setValueAtTime(1, t);
  g.gain.setTargetAtTime(0.0001, t + len - 0.05, 0.02); // a long clip must not spill into the next note
  src.connect(g).connect(to);
  src.start(t); src.stop(t + len + 0.2);
}

// Recorded lines live in assets/voice/ (see README); a missing clip is read by the device voice instead.
const voice = new Audio(); // one reused element: iOS keeps letting it play once a tap has started it
let sayId = 0;
const show = (text) => { $('bubble').textContent = text; };
// Resolves once the line has been spoken. Never resolves when something else was said meanwhile.
function say(text) {
  show(text);
  hush();
  const id = ++sayId;
  return new Promise((done) => {
    let over = false;
    const finish = () => {
      if (over || id !== sayId) return;
      over = true;
      quietUntil = Math.max(quietUntil, performance.now() + 250);
      done();
    };
    let spoken = false;
    // Clip missing or blocked. A failed clip still reports itself as playing, which would keep the mic deaf: pause it.
    const fallback = () => { voice.pause(); if (id === sayId && !spoken) { spoken = true; speak(text, finish); } };
    voice.onended = finish;
    voice.onerror = fallback;
    voice.src = `assets/voice/${clipName(text)}.mp3`;
    voice.play().catch(fallback);
  });
}

window.speechSynthesis?.getVoices(); // Chrome loads the list lazily: ask early, so it is there when she taps
function speak(text, onend) {
  const mute = () => setTimeout(onend, 1500); // nothing can be heard: leave the line on screen for a moment
  if (!('speechSynthesis' in window)) return mute();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'de-DE'; u.pitch = 1.6; u.rate = 0.95;
  u.onend = onend;
  u.onerror = (e) => { if (e.error !== 'interrupted' && e.error !== 'canceled') mute(); }; // e.g. no voice installed
  speechSynthesis.speak(u);
  // Some browsers fire neither event when there is no voice: don't leave her waiting.
  setTimeout(onend, speechSynthesis.getVoices().length ? 2000 + text.length * 130 : 1500);
}

function hush() {
  voice.onended = voice.onerror = null;
  voice.pause();
  window.speechSynthesis?.cancel();
}

/* ---------------- Miau Miau ---------------- */
const cat = $('cat');
const clips = [...cat.querySelectorAll('video')];
// Plays a kitten clip. It ends facing the front, which is also where the next clip starts.
function react(name) {
  if (cat.classList.contains('drawn')) {
    cat.classList.remove('hop');
    void cat.offsetWidth; // restart the hop
    return cat.classList.add('hop');
  }
  reacted = true;
  const v = $(`clip-${name}`);
  clips.forEach((c) => c !== v && c.pause());
  v.currentTime = 0;
  v.play().then(() => clips.forEach((c) => c.classList.toggle('on', c === v)), () => {});
}
clips[0].addEventListener('error', () => cat.classList.add('drawn')); // no clip: the drawn cat steps in
// iOS won't paint a clip until it has played once.
let reacted = false;
const wake = () => clips[0].play().then(() => { if (!reacted) clips[0].pause(); }, () => {});
addEventListener('pointerdown', wake, { once: true });
cat.addEventListener('click', () => { react('huepfen'); sing(0, 0.4); });

function confetti() {
  if (calm.matches) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  for (let i = 0; i < 24; i++) {
    const s = document.createElement('span');
    s.textContent = i % 3 ? '🐾' : '⭐';
    s.style.left = `${Math.random() * 100}%`;
    s.style.animationDelay = `${Math.random() * 0.6}s`;
    box.append(s);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 2600);
}

/* ---------------- The note row and the hopping cat ---------------- */
const row = $('row'), hopper = $('hopper');
let cells = [], hopX = 0;

function drawRow(beats, cake) {
  $('cake').hidden = !cake;
  if (cake) $('cake').innerHTML = cakeSvg(beats.length);
  let tis = 0; // Ti always comes in pairs: the first of each pair carries the Balken
  row.className = 'row';
  row.innerHTML = beats.map((b) => {
    const beam = b === 0.5 && tis++ % 2 === 0;
    return `<li style="--b:${b}"${beam ? ' class="beam"' : ''} aria-label="${NAME[b]}, ${SYL[b]}">${noteSvg(b, false)}`
      + `<span class="len"><i></i></span><span class="syl">${SYL[b]}</span></li>`;
  }).join('');
  cells = [...row.children];
  hopper.getAnimations().forEach((a) => a.cancel());
  hopper.style.translate = `${hopX = cellX(0)}px 0`;
}

// Where the cat stands for note i: over its head. One past the last note is the end of the row.
function cellX(i) {
  const c = cells[Math.min(i, cells.length - 1)];
  return i < cells.length ? c.offsetLeft - 11 : c.offsetLeft + c.offsetWidth - 30;
}

// The cat moves to note i in `ms`: a hop for short notes, a long stretched glide for long ones, so length is visible.
function catTo(i, ms, glide) {
  const from = hopX, to = hopX = cellX(i);
  hopper.style.translate = `${to}px 0`;
  if (calm.matches) return;
  const at = (k, y = 0) => `${from + (to - from) * k}px ${y}px`;
  hopper.animate(glide
    ? [{ translate: at(0), scale: '1 1' }, { translate: at(0.08), scale: '1.3 0.78', offset: 0.08 },
       { translate: at(0.92), scale: '1.3 0.78', offset: 0.92 }, { translate: at(1), scale: '1 1' }]
    : [{ translate: at(0), easing: 'ease-out' }, { translate: at(0.5, -Math.min(30, 10 + ms / 25)), easing: 'ease-in' }, { translate: at(1) }],
  ms);
}

// A kitten eats slice i of the Katzenkuchen, taking `ms` (as long as its note lasts).
function eat(i, ms) {
  const p = $('cake').querySelectorAll('.slice')[i];
  if (!p) return;
  p.style.transitionDuration = `${calm.matches ? 0 : ms}ms`;
  p.classList.add('eaten');
}

/* ---------------- A lesson ---------------- */
let gen = 0; // bumps whenever the current step is abandoned, so its pending awaits stop
let timers = [];
let here = null; // the step on screen: [lesson, step]
let turn = null; // her go: { l, s, beats, mode, starts, lens, paw }
let idle;
const later = (fn, ms) => timers.push(setTimeout(fn, ms));
const sleep = (ms) => new Promise((r) => later(r, ms));
const pawOn = (on) => $('paw').setAttribute('aria-disabled', String(!on));

function stop() {
  gen++;
  timers.forEach(clearTimeout); timers = [];
  clearTimeout(idle);
  turn = null;
  hush(); silence();
  pawOn(false);
  cells.forEach((c) => c.querySelector('i').getAnimations().forEach((a) => a.cancel()));
}

function renderHome() {
  const done = store.get();
  $('lessons').innerHTML = LESSONS.map((l, i) => {
    const icons = typeof l.icons === 'string' ? l.icons : l.icons.map((b) => noteSvg(b)).join('');
    return `<li><button data-i="${i}"${done.includes(i) ? ' class="done"' : ''}><span class="icons" aria-hidden="true">${icons}</span>${l.title}`
      + (done.includes(i) ? '<span class="star" role="img" aria-label="geschafft">⭐</span>' : '') + '</button></li>';
  }).join('');
}

function goHome() {
  stop();
  $('lesson').hidden = $('back').hidden = true;
  $('home').hidden = false;
  $('title').textContent = 'Klatschen mit Miau Miau';
  show('Such dir eine Lektion aus!');
  renderHome();
}

function openLesson(l) {
  stop();
  $('home').hidden = true;
  $('lesson').hidden = $('back').hidden = false;
  $('next').hidden = true;
  $('paw').hidden = $('hear').hidden = false;
  $('title').textContent = LESSONS[l].title;
  runStep(l, 0, true);
}

async function runStep(l, s, intro) {
  stop();
  here = [l, s];
  const my = gen, lesson = LESSONS[l], [mode, pattern, line] = lesson.steps[s], beats = parseBeat(pattern);
  $('syl').textContent = '';
  $('paw-hint').textContent = mode === 'clap' ? 'Pfote tippen = klatschen' : 'Pfote halten = lange Note';
  drawRow(beats, lesson.cake);
  if (intro) { react('huepfen'); await say(lesson.intro); if (my !== gen) return; }
  if (line) { await say(line); if (my !== gen) return; }
  await demo(beats); if (my !== gen) return;
  await say(PROMPT[mode]); if (my !== gen) return;
  row.classList.toggle('secret', !!lesson.secret);
  turn = { l, s, beats, mode, starts: [], lens: [], paw: false };
  pawOn(true);
}

// Miau Miau performs the pattern: a click on every beat, a sung note, the note lit and its bar filling for
// exactly as long as it lasts, and the cat hopping (short notes) or gliding (long notes) to the next one.
async function demo(beats) {
  const total = beats.reduce((a, b) => a + b, 0), my = gen;
  show('Hör zu und schau!');
  out();
  const bufs = await loadSyllables(); // instant after the first time
  if (my !== gen) return;
  quietUntil = performance.now() + total * BEAT * 1000 + 300;
  for (let k = 0; k < total; k++) tick(k * BEAT);
  let at = 0;
  let tis = 0;
  beats.forEach((b, i) => {
    const ms = b * BEAT * 1000;
    sing(at, b * BEAT);
    if (b !== 0.5) syllable(bufs, b, at, b * BEAT);
    else if (tis++ % 2 === 0) syllable(bufs, b, at, 2 * b * BEAT); // one "Ti-ti" clip for the pair
    later(() => {
      cells[i].classList.add('now');
      $('syl').textContent = SYL[b];
      if (!calm.matches) cells[i].querySelector('i').animate({ scale: ['0 1', '1 1'] }, ms);
      eat(i, ms);
      catTo(i + 1, ms, b >= 2);
      later(() => cells[i].classList.remove('now'), ms);
    }, at * 1000);
    at += b * BEAT;
  });
  await sleep(total * BEAT * 1000 + 350);
  $('syl').textContent = '';
  $('cake').querySelectorAll('.slice').forEach((p) => p.classList.remove('eaten')); // a fresh cake for her turn
  catTo(0, 250);
}

// A note of hers begins (a clap, a syllable, the paw going down) ...
function noteStart(t, src) {
  if (!turn || turn.starts.length >= turn.beats.length || (src === 'mic' && turn.paw)) return;
  if (src === 'paw') turn.paw = true; // the mic would hear the tap as well, so the paw wins for this go
  const i = turn.starts.push(t) - 1, last = i + 1 === turn.beats.length;
  clearTimeout(idle);
  cells[i].classList.add('on');
  eat(i, 200);
  $('syl').textContent = SYL[turn.beats[i]];
  catTo(i, 160);
  if (turn.mode === 'clap') idle = setTimeout(finish, last ? 350 : 5000);
}
// ... and ends. Only speaking has a length.
function noteEnd(t, src) {
  if (!turn || turn.mode !== 'speak' || turn.lens.length >= turn.starts.length || (src === 'mic' && turn.paw)) return;
  turn.lens.push(t - turn.starts.at(-1));
  idle = setTimeout(finish, turn.lens.length === turn.beats.length ? 350 : 5000);
}

async function finish() {
  const { l, s, beats, mode, starts, lens } = turn;
  stop();
  const my = gen, result = judge(starts, lens, beats, mode);
  if (!result.ok) {
    await say(FEEDBACK[result.why]); if (my !== gen) return;
    return runStep(l, s);
  }
  react('klatschen');
  await say('Genau im Rhythmus!'); if (my !== gen) return;
  if (s + 1 < LESSONS[l].steps.length) return runStep(l, s + 1);
  store.add(l);
  react('geschafft');
  confetti();
  $('syl').textContent = '⭐';
  $('paw').hidden = $('hear').hidden = true;
  $('paw-hint').textContent = '';
  const next = $('next');
  next.hidden = false;
  next.textContent = l + 1 < LESSONS.length ? 'Weiter →' : 'Zur Übersicht';
  next.onclick = () => (l + 1 < LESSONS.length ? openLesson(l + 1) : goHome());
  say('Geschafft! Du bekommst einen Stern!');
}

$('lessons').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) openLesson(+b.dataset.i); });
$('back').addEventListener('click', goHome);
$('hear').addEventListener('click', () => runStep(...here));

/* ---------------- The Klatsch-Pfote: tap = clap, hold = a held note ---------------- */
const paw = $('paw');
let unhold = null;
function press() {
  if (unhold || !turn) return;
  paw.classList.add('down');
  if (turn.mode === 'speak') unhold = sing(); // she hears the note for as long as she holds
  else { tick(); unhold = () => {}; }
  noteStart(performance.now(), 'paw');
}
function release() {
  if (!unhold) return;
  paw.classList.remove('down');
  unhold(); unhold = null;
  noteEnd(performance.now(), 'paw');
}
paw.addEventListener('pointerdown', (e) => { paw.setPointerCapture(e.pointerId); press(); });
paw.addEventListener('pointerup', release);
paw.addEventListener('pointercancel', release);
paw.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press is a long note, not a menu
const isKey = (e) => e.key === ' ' || e.key === 'Enter';
paw.addEventListener('keydown', (e) => { if (isKey(e)) { e.preventDefault(); if (!e.repeat) press(); } });
paw.addEventListener('keyup', (e) => { if (isKey(e)) release(); });
paw.addEventListener('blur', release);

/* ---------------- Microphone ---------------- */
let micStream = null;
let tuned = TUNING; // replaced by calibrate() after "Klatsch einmal ganz laut!"

async function toggleMic() {
  const btn = $('mic');
  if (micStream) {
    micStream.getTracks().forEach((t) => t.stop());
    micStream = null;
    btn.setAttribute('aria-pressed', 'false');
    btn.textContent = '🎤 Mikrofon an';
    return say('Okay, ich höre nicht mehr zu.');
  }
  out(); // inside the tap, so the audio context may start
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch {
    return say('Ich kann dich nicht hören. Frag einen Erwachsenen, ob er das Mikrofon erlaubt.');
  }
  await ctx.resume().catch(() => {}); // iOS can suspend the audio when the mic starts
  micStream = stream;
  btn.setAttribute('aria-pressed', 'true');
  btn.textContent = '🎤 Mikrofon aus';
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  let levels = null; // collecting for the calibration
  let hearing = null, detector = null; // the turn the detector belongs to

  const timer = setInterval(() => {
    if (micStream !== stream) return clearInterval(timer);
    analyser.getFloatTimeDomainData(buf);
    const level = rms(buf), t = performance.now();
    if (levels) return levels.push(level);
    if (!turn || turn.paw || t < quietUntil || !voice.paused || window.speechSynthesis?.speaking) { hearing = null; return; }
    if (hearing !== turn) { hearing = turn; detector = turn.mode === 'clap' ? createClapDetector(tuned.clap) : createVoiceSegmenter(tuned.voice); }
    const heard = detector(level, t);
    if (heard === true) noteStart(t, 'mic');
    else if (heard?.start != null) noteStart(heard.start, 'mic');
    else if (heard?.end != null) noteEnd(heard.end, 'mic');
  }, TUNING.frameMs);

  // One loud clap sets the thresholds for this room. Nothing heard: the first guesses stay.
  await say('Klatsch einmal ganz laut!');
  if (micStream !== stream) return;
  levels = [];
  await new Promise((r) => setTimeout(r, 3000));
  if (micStream !== stream) return;
  const sorted = [...levels].sort((a, b) => a - b);
  const fit = calibrate(sorted[sorted.length >> 1] ?? 0, sorted.at(-1) ?? 0);
  levels = null;
  if (fit) tuned = { ...TUNING, ...fit };
  if (!$('home').hidden) say(fit ? 'Super, ich höre dich!' : 'Ich habe nichts gehört. Nimm einfach die Klatsch-Pfote!');
}
$('mic').addEventListener('click', toggleMic);
if (!navigator.mediaDevices?.getUserMedia) $('mic').hidden = true; // e.g. a phone without HTTPS

renderHome();
