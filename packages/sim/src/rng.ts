/**
 * mulberry32 on a hashed seed: small, fast, deterministic. The only randomness the sim may use.
 * The seed is mixed first: raw consecutive seeds gave correlated first outputs, and spawn jitter then tracked seed
 * parity (side 1 won 61 % of odd seeds, side 0 59 % of even), which skewed every A/B that swapped sides by parity.
 */
export function rng(seed: number): () => number {
  let a = mix(seed >>> 0);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** murmur3 fmix32 finalizer. */
function mix(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
