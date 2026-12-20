import { expect, it } from 'vitest';
import { VOICES, loudest, synth, type Cue } from '../src/audio.ts';

it('every sound is audible, finite and never clips', () => {
  for (const [name, v] of Object.entries(VOICES)) {
    const d = synth(v, 48000), peak = d.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
    expect(d.every(Number.isFinite), name).toBe(true);
    expect(peak, name).toBeCloseTo(v.gain, 3);
    expect(Math.abs(d[d.length - 1]), name).toBeLessThan(0.01); // ends in silence: no click
  }
});

it('a crowd of one sound keeps its loudest few and does not drown out the others', () => {
  const cues: Cue[] = [...Array.from({ length: 50 }, (_, i): Cue => ({ name: 'rifle', gain: i / 100, pan: 0 })), { name: 'blast', gain: 0.1, pan: 0 }, { name: 'cannon', gain: 0.001, pan: 0 }];
  expect(loudest(cues).map((c) => [c.name, c.gain])).toEqual([['rifle', 0.49], ['rifle', 0.48], ['rifle', 0.47], ['blast', 0.1]]);
});
