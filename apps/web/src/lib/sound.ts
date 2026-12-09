import { useSyncExternalStore } from "react";

/**
 * Small sounds made on the fly with Web Audio, no files: a soft step, the hounds' padding, a sniff,
 * a chime for a round survived, a sting when caught and a little fanfare for an escape.
 */
const KEY = "quarry.sound.v1";
let ctx: AudioContext | undefined;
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

function audio(): AudioContext | undefined {
  if (!on || typeof AudioContext === "undefined") return undefined;
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function tone(a: AudioContext, freq: number, at: number, dur: number, type: OscillatorType, vol: number, to?: number) {
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (to) o.frequency.exponentialRampToValueAtTime(to, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(a.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

function noise(a: AudioContext, at: number, dur: number, vol: number, from: number, to: number) {
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = "bandpass";
  f.Q.value = 2;
  f.frequency.setValueAtTime(from, at);
  f.frequency.exponentialRampToValueAtTime(to, at + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + dur * 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f).connect(g).connect(a.destination);
  src.start(at);
}

export type Sound = "step" | "hounds" | "sniff" | "safe" | "caught" | "escaped";

export function play(s: Sound) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.01;
  switch (s) {
    case "step":
      tone(a, 520, t, 0.09, "triangle", 0.12, 380);
      break;
    case "hounds":
      for (let i = 0; i < 3; i++) tone(a, 110 - i * 8, t + i * 0.09, 0.16, "sine", 0.22, 70);
      break;
    case "sniff":
      noise(a, t, 0.35, 0.12, 800, 2600);
      noise(a, t + 0.4, 0.3, 0.1, 900, 2400);
      break;
    case "safe":
      [659, 880].forEach((f, i) => tone(a, f, t + i * 0.1, 0.35, "sine", 0.14));
      break;
    case "caught":
      tone(a, 196, t, 0.5, "sawtooth", 0.1, 98);
      tone(a, 185, t, 0.5, "square", 0.05, 92);
      break;
    case "escaped":
      [523, 659, 784, 1047].forEach((f, i) => tone(a, f, t + i * 0.11, 0.4, "triangle", 0.13));
      break;
  }
}
