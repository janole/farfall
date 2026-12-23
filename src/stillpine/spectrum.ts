import { breeze } from "./breeze.ts";
import { createRandom } from "./random.ts";

// Lake Lab inspired the twelve-component wind sea. Independent implementation of
// the JONSWAP fit in Stewart, Introduction to Physical Oceanography, §16.4,
// eqs. 16.37–38 (Hasselmann et al., 1973). A short-fetch visual approximation. From Stillpine; see
// README.md.
const gravity = 9.81;

/** Travel towards the shared breeze, measured from +x towards +z in radians. */
export function windHeading()
{
    return Math.atan2(breeze.z, breeze.x);
}

/** Wind 1 means 4 m/s at 10 m. Use the radius as the upwind reach at lake centre. */
export function windSea(wind: number, fetch: number)
{
    const speed = 4 * wind;
    const variance = 1.67e-7 * speed ** 2 * fetch / gravity;
    // Below 0.4 m/s hold the spectral shape as its energy vanishes.
    const peak = 22 * Math.cbrt(gravity ** 2 / (Math.max(0.4, speed) * fetch));
    return { peak, variance };
}

/** Fixed deep-water modes. Only their energy changes as the wind turns or rises. */
export function waveModes(seed: number, fetch: number)
{
    const random = createRandom(seed + 317);
    const { peak } = windSea(1, fetch);
    const heading = windHeading();
    return Array.from({ length: 12 }, (_, i) =>
    {
        // Log frequency bins cover the moving peak. Alternate the two sides of
        // the breeze so neighbouring bins cannot all line up in a single train.
        const omega = peak * 1.11 ** (i - 3);
        const turn = (i % 2 ? 1 : -1) * ((i * 0.38 + random() * 0.35) % 1) * (0.48 + 0.075 * i);
        const angle = heading + turn;
        return { omega, k: omega ** 2 / gravity, angle, phase: 2 * Math.PI * random() };
    });
}

type Mode = ReturnType<typeof waveModes>[number];

/** Signed height amplitudes in metres. A negative sign selects the opposite travelling mode. */
export function waveAmplitudes(modes: Mode[], wind: number, fetch: number, bearing = windHeading())
{
    const { peak, variance } = windSea(wind, fetch);
    const weights = modes.map(({ omega, angle }) =>
    {
        const ratio = omega / peak;
        const width = ratio < 1 ? 0.07 : 0.09;
        const enhancement = 3.3 ** Math.exp(-0.5 * ((ratio - 1) / width) ** 2);
        // Equal log bins have bandwidth proportional to frequency, cancelling
        // one power of the f^-5 tail. Fade through zero before changing tack.
        const tail = ratio ** -4;
        const alignment = Math.cos(angle - bearing);
        return alignment * Math.abs(alignment) * Math.sqrt(tail * Math.exp(-1.25 * tail) * enhancement);
    });
    let energy = 0;
    let steepness = 0;
    for (const [i, mode] of modes.entries())
    {
        const weight = weights[i] ?? 0;
        energy += weight ** 2 / 2;
        steepness += mode.k * Math.abs(weight);
    }
    const scale = energy > 0 ? Math.min(Math.sqrt(variance / energy), 0.8 / steepness) : 0;
    return weights.map(weight => weight * scale);
}
