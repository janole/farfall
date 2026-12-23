// Seeded randomness for everything shaped here. From Stillpine; see README.md.

/** A pseudo-random number generator returning floats in [0, 1). */
export type Random = () => number;

/** Mulberry32: a fast 32-bit PRNG, good enough for shapes. */
export function createRandom(seed: number): Random
{
    let state = seed >>> 0;
    return () =>
    {
        state = (state + 0x6d_2b_79_f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
}
