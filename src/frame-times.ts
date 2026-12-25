// How long something takes per frame on the main thread, for the checks. Adapted from Stillpine's
// src/hud.ts (7853cb1) by the same author. No DOM, so it runs in Node.

/** How many of the latest frames the slow ones are looked for in; a mean hides them. */
const kept = 3600;

/** Main-thread times in milliseconds since the last reset. */
export interface FrameTimes {
    frames: number;
    meanMs: number;
    p95Ms: number;
    p99Ms: number;
    worstMs: number;
}

/** Collects one time per frame. */
export function createFrameTimes()
{
    const times = new Float64Array(kept);
    let frames = 0;
    let spent = 0;
    return {
        add: (ms: number): void =>
        {
            times[frames % kept] = ms;
            frames++;
            spent += ms;
        },
        reset: (): void =>
        {
            frames = 0;
            spent = 0;
        },
        read: (): FrameTimes =>
        {
            const sorted = times.slice(0, Math.min(frames, kept)).sort();
            const at = (share: number): number => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? 0;
            return { frames, meanMs: frames ? spent / frames : 0, p95Ms: at(0.95), p99Ms: at(0.99), worstMs: at(1) };
        },
    };
}
