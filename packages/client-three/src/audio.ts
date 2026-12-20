// Sound made in code: placeholders until there are recordings. A viewer's effect only; the sim knows nothing of it.

/** A burst of noise through a low-pass that closes (hz -> hzEnd) plus a falling tone (tone -> toneEnd): enough for guns and blasts. */
interface Voice { s: number; noise: number; hz: number; hzEnd: number; tone: number; toneEnd: number; toneAmp: number; attack?: number; gain: number }
export const VOICES = {
  rifle: { s: 0.14, noise: 1, hz: 5000, hzEnd: 900, tone: 220, toneEnd: 90, toneAmp: 0.4, gain: 0.3 },
  mg: { s: 0.18, noise: 1, hz: 3200, hzEnd: 500, tone: 150, toneEnd: 60, toneAmp: 0.7, gain: 0.35 },
  rocket: { s: 0.8, noise: 1, hz: 700, hzEnd: 2600, tone: 110, toneEnd: 60, toneAmp: 0.2, attack: 0.04, gain: 0.45 },
  lob: { s: 0.2, noise: 0.3, hz: 900, hzEnd: 300, tone: 180, toneEnd: 70, toneAmp: 0.9, gain: 0.4 },
  cannon: { s: 0.9, noise: 1, hz: 2600, hzEnd: 120, tone: 110, toneEnd: 32, toneAmp: 1, gain: 0.8 },
  hit: { s: 0.6, noise: 1, hz: 1800, hzEnd: 150, tone: 90, toneEnd: 35, toneAmp: 0.7, gain: 0.6 }, // a tank shell's small blast
  blast: { s: 1.5, noise: 1, hz: 1400, hzEnd: 60, tone: 75, toneEnd: 24, toneAmp: 1, gain: 1 },
  wreck: { s: 2.4, noise: 1, hz: 2200, hzEnd: 50, tone: 60, toneEnd: 20, toneAmp: 1, gain: 1 },
} satisfies Record<string, Voice>;
export type Sound = keyof typeof VOICES;

export function synth(v: Voice, rate: number): Float32Array<ArrayBuffer> {
  const n = Math.floor(v.s * rate), out = new Float32Array(n);
  let low = 0, phase = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n, env = Math.min(1, i / rate / (v.attack ?? 0.001)) * Math.exp(-5 * t) * (1 - t);
    low += (1 - Math.exp((-2 * Math.PI * v.hz * (v.hzEnd / v.hz) ** t) / rate)) * (Math.random() * 2 - 1 - low);
    phase += (2 * Math.PI * v.tone * (v.toneEnd / v.tone) ** t) / rate;
    out[i] = (low * v.noise * 2 + Math.sin(phase) * v.toneAmp) * env;
    peak = Math.max(peak, Math.abs(out[i]));
  }
  for (let i = 0; i < n; i++) out[i] *= v.gain / peak;
  return out;
}

export interface Cue { name: Sound; gain: number; pan: number }
/** The loudest few of each sound: a big battle stays a battle instead of one wall of noise. */
export function loudest(cues: Cue[], each = 3): Cue[] {
  const n = new Map<Sound, number>();
  return cues.filter((c) => c.gain > 0.02).sort((a, b) => b.gain - a.gain).filter((c) => { const k = (n.get(c.name) ?? 0) + 1; n.set(c.name, k); return k <= each; });
}

const MAX_PLAYING = 64;
let ctx: AudioContext | null = null, out: GainNode, playing = 0, volume = 0.5;
const buffers = new Map<Sound, AudioBuffer>();
/** Browsers allow sound only after a click or key press: call from one. */
export function unlock(): void {
  if (ctx) { if (ctx.state === 'suspended') void ctx.resume(); return; }
  ctx = new AudioContext();
  out = ctx.createGain();
  out.gain.value = volume;
  out.connect(ctx.createDynamicsCompressor()).connect(ctx.destination); // many guns at once don't clip
  for (const name of Object.keys(VOICES) as Sound[]) {
    const data = synth(VOICES[name], ctx.sampleRate), b = ctx.createBuffer(1, data.length, ctx.sampleRate);
    b.copyToChannel(data, 0);
    buffers.set(name, b);
  }
}
export function setVolume(v: number): void { volume = v; if (ctx) out.gain.value = v; }

/** One snapshot's sounds, spread over the 50 ms until the next so that volleys rattle. */
export function playCues(cues: Cue[]): void {
  if (!ctx || ctx.state !== 'running' || !volume) return;
  for (const c of loudest(cues)) {
    if (playing >= MAX_PLAYING) return;
    const src = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
    src.buffer = buffers.get(c.name)!;
    src.playbackRate.value = 0.88 + Math.random() * 0.24; // no two shots quite alike
    g.gain.value = c.gain;
    p.pan.value = c.pan;
    src.connect(g).connect(p).connect(out);
    playing++;
    src.onended = () => { playing--; p.disconnect(); };
    src.start(ctx.currentTime + Math.random() * 0.05);
  }
}

/** A squad answers an order: two radio blips, rising for an attack, falling for the rest; deeper for vehicles. */
export function acknowledge(attack: boolean, vehicle: boolean): void {
  if (!ctx || ctx.state !== 'running' || !volume) return;
  const base = vehicle ? 330 : 520;
  [base, base * (attack ? 1.5 : 0.75)].forEach((hz, i) => {
    const o = ctx!.createOscillator(), g = ctx!.createGain(), t = ctx!.currentTime + i * 0.08;
    o.type = 'triangle';
    o.frequency.value = hz;
    g.gain.setValueAtTime(0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + 0.08);
  });
}
