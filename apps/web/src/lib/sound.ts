import { useSyncExternalStore } from "react";

/**
 * The game's sounds, synthesised with Web Audio (no files to download): a piece set down on wood
 * for a step, a hunting horn when the hounds move, a sniff, a mallet bell for a round survived, a
 * tolling bell when caught and a horn fanfare for an escape. Everything runs through one bus: a
 * gentle compressor, and a hall reverb whose impulse is made once, from decaying stereo noise.
 * All of it in D, so sounds that overlap stay in tune with each other.
 */
const KEY = "quarry.sound.v1";
let ctx: AudioContext | undefined;
let bus: { dry: GainNode; wet: GainNode } | undefined;
let on = typeof localStorage === "undefined" || localStorage.getItem(KEY) !== "off";
const subs = new Set<() => void>();

export function useSoundOn(): boolean {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => on,
  );
}

export function setSound(v: boolean) {
  on = v;
  localStorage.setItem(KEY, v ? "on" : "off");
  subs.forEach((f) => f());
  if (v) play("step");
}

/** A hall: about two seconds of stereo noise, dark and fading, as the reverb's impulse. */
function hall(a: AudioContext, seconds = 2.4): AudioBuffer {
  const len = Math.ceil(a.sampleRate * seconds);
  const buf = a.createBuffer(2, len, a.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const k = i / len;
      // one-pole low-pass, closing as the tail fades, so the reverb darkens like a real room
      const c = 0.55 - 0.4 * k;
      lp += c * (Math.random() * 2 - 1 - lp);
      d[i] = lp * (1 - k) ** 2.6 * (i < a.sampleRate * 0.012 ? i / (a.sampleRate * 0.012) : 1);
    }
  }
  return buf;
}

function audio(): { a: AudioContext; dry: GainNode; wet: GainNode } | undefined {
  if (!on || typeof AudioContext === "undefined") return undefined;
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: "interactive" });
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    const master = ctx.createGain();
    master.gain.value = 0.9;
    comp.connect(master).connect(ctx.destination);
    const dry = ctx.createGain();
    dry.connect(comp);
    const rev = ctx.createConvolver();
    rev.buffer = hall(ctx);
    const wet = ctx.createGain();
    wet.gain.value = 0.32;
    wet.connect(rev).connect(comp);
    bus = { dry, wet };
  }
  if (ctx.state === "suspended") void ctx.resume();
  return { a: ctx, ...bus! };
}

type Out = { a: AudioContext; dry: GainNode; wet: GainNode };

/** Route a voice to the mix: dry, plus `send` of it into the hall, placed `pan` left or right. */
function out(o: Out, node: AudioNode, send = 0.3, pan = 0) {
  const p = o.a.createStereoPanner();
  p.pan.value = pan;
  node.connect(p);
  p.connect(o.dry);
  const s = o.a.createGain();
  s.gain.value = send;
  p.connect(s).connect(o.wet);
}

/** An envelope: a quick rise to `peak`, then an exponential fall over `dur`. */
function env(a: AudioContext, at: number, peak: number, dur: number, attack = 0.005): GainNode {
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  return g;
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** A mallet bell: a sine carrier lit by a decaying FM shimmer, like a celesta or a struck glass. */
function bell(o: Out, note: number, at: number, vol: number, dur = 1.6, pan = 0, send = 0.45) {
  const { a } = o;
  const f = hz(note);
  const car = a.createOscillator();
  car.frequency.value = f;
  const mod = a.createOscillator();
  mod.frequency.value = f * 3.5;
  const depth = a.createGain();
  depth.gain.setValueAtTime(f * 1.4, at);
  depth.gain.exponentialRampToValueAtTime(f * 0.02, at + 0.5);
  mod.connect(depth).connect(car.frequency);
  // a soft octave partial for body
  const oct = a.createOscillator();
  oct.frequency.value = f * 2;
  const octG = a.createGain();
  octG.gain.value = 0.18;
  oct.connect(octG);
  const g = env(a, at, vol, dur, 0.003);
  car.connect(g);
  octG.connect(g);
  out(o, g, send, pan);
  for (const n of [car, mod, oct]) {
    n.start(at);
    n.stop(at + dur + 0.05);
  }
}

/** A hunting horn: a sawtooth through a low-pass that opens as the note swells, with a little vibrato. */
function horn(o: Out, note: number, at: number, dur: number, vol: number, pan = 0, send = 0.4) {
  const { a } = o;
  const f = hz(note);
  const lp = a.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 0.9;
  lp.frequency.setValueAtTime(f * 1.2, at);
  lp.frequency.linearRampToValueAtTime(f * 5, at + 0.09);
  lp.frequency.exponentialRampToValueAtTime(f * 2.2, at + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.06);
  g.gain.setValueAtTime(vol, at + Math.max(0.07, dur - 0.18));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  const vib = a.createOscillator();
  vib.frequency.value = 5.2;
  const vibG = a.createGain();
  vibG.gain.setValueAtTime(0, at);
  vibG.gain.linearRampToValueAtTime(f * 0.006, at + dur * 0.6);
  vib.connect(vibG);
  for (const [type, detune, level] of [
    ["sawtooth", -4, 0.6],
    ["sawtooth", 5, 0.6],
    ["triangle", 0, 0.5],
  ] as const) {
    const osc = a.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f * 0.985, at);
    osc.frequency.exponentialRampToValueAtTime(f, at + 0.05); // a lip slur up into the note
    osc.detune.value = detune;
    vibG.connect(osc.frequency);
    const lv = a.createGain();
    lv.gain.value = level;
    osc.connect(lv).connect(lp);
    osc.start(at);
    osc.stop(at + dur + 0.05);
  }
  vib.start(at);
  vib.stop(at + dur + 0.05);
  lp.connect(g);
  out(o, g, send, pan);
}

/** Filtered noise: breath, a sniff, the click of wood. */
function hiss(o: Out, at: number, dur: number, vol: number, from: number, to: number, q = 1.5, pan = 0, send = 0.2) {
  const { a } = o;
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = "bandpass";
  f.Q.value = q;
  f.frequency.setValueAtTime(from, at);
  f.frequency.exponentialRampToValueAtTime(to, at + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + Math.min(0.04, dur * 0.3));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f).connect(g);
  out(o, g, send, pan);
  src.start(at);
}

/** A chess piece set down on a wooden board: a short hollow knock and a click. */
function knock(o: Out, at: number, vol: number, pitch = 1) {
  const { a } = o;
  const body = a.createOscillator();
  body.type = "sine";
  body.frequency.setValueAtTime(420 * pitch, at);
  body.frequency.exponentialRampToValueAtTime(180 * pitch, at + 0.07);
  const g = env(a, at, vol, 0.11, 0.002);
  body.connect(g);
  out(o, g, 0.18);
  body.start(at);
  body.stop(at + 0.14);
  hiss(o, at, 0.03, vol * 0.5, 3800, 2200, 3, 0, 0.1);
}

/** A tolling bell: inharmonic partials, long and low. */
function toll(o: Out, note: number, at: number, vol: number) {
  const { a } = o;
  const f = hz(note);
  [
    [0.5, 0.5, 3.2], // hum
    [1, 1, 2.6], // strike
    [1.19, 0.45, 1.9], // minor third, the tierce that makes a bell sound sad
    [1.5, 0.35, 1.5],
    [2.0, 0.3, 1.2],
    [2.74, 0.16, 0.8],
  ].forEach(([ratio, level, dur]) => {
    const osc = a.createOscillator();
    osc.frequency.value = f * ratio;
    const g = env(a, at, vol * level, dur, 0.004);
    osc.connect(g);
    out(o, g, 0.55);
    osc.start(at);
    osc.stop(at + dur + 0.05);
  });
}

export type Sound = "step" | "hounds" | "sniff" | "safe" | "caught" | "escaped";

// D major: D4 = 62
const D4 = 62;

export function play(s: Sound) {
  const o = audio();
  if (!o) return;
  const t = o.a.currentTime + 0.012;
  switch (s) {
    case "step":
      knock(o, t, 0.8);
      break;
    case "hounds":
      // the hunt's call: a horn a fifth apart, low and not too loud, and their paws on the turf
      horn(o, D4 - 12, t, 0.34, 0.12, -0.15);
      horn(o, D4 - 5, t + 0.26, 0.55, 0.13, 0.15);
      for (let i = 0; i < 3; i++) knock(o, t + 0.08 + i * 0.12, 0.18, 0.45 + i * 0.05);
      break;
    case "sniff":
      hiss(o, t, 0.14, 0.4, 1400, 2600, 2.2, -0.3);
      hiss(o, t + 0.17, 0.12, 0.34, 1500, 2700, 2.2, 0.3);
      hiss(o, t + 0.36, 0.32, 0.22, 1800, 900, 1.6, 0);
      break;
    case "safe":
      // a rising sixth on the bell: relief
      bell(o, D4 + 7, t, 0.16, 1.4, -0.2);
      bell(o, D4 + 14, t + 0.11, 0.13, 1.8, 0.2);
      break;
    case "caught":
      toll(o, D4 - 12, t, 0.34);
      horn(o, D4 - 7, t + 0.05, 1.1, 0.07, -0.2, 0.6);
      horn(o, D4 - 4, t + 0.05, 1.1, 0.06, 0.2, 0.6); // a low D minor under the bell
      break;
    case "escaped":
      // a fanfare: D, F#, A, D, with the bell on top
      [0, 4, 7, 12].forEach((n, i) => horn(o, D4 + n, t + i * 0.13, i === 3 ? 0.9 : 0.24, 0.12, (i - 1.5) * 0.15));
      [19, 24, 26, 31].forEach((n, i) => bell(o, D4 + n, t + 0.52 + i * 0.07, 0.07, 2, (i - 1.5) * 0.3, 0.6));
      break;
  }
}
