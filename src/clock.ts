/** The one scene clock every animation reads; the checks pose it directly. */
export interface SceneClock {
    /** Seconds since page load; never restarts, so ambient motion never jumps. */
    play: number;
}

/** The scene clock. */
export const clock: SceneClock = { play: 0 };

/** Advances the clock by dt seconds. */
export function advanceClock(dt: number): void
{
    clock.play += dt;
}

/** Poses the clock directly; fields left out keep their value. */
export function setClock(time: Partial<SceneClock>): void
{
    Object.assign(clock, time);
}
