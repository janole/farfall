import { clamp, dot, float, floor, fract, If, max, min, mix, mod, smoothstep, sqrt, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

import { valueNoise } from "./pixel-noise.ts";
import { siteClock } from "./site-frame.ts";
import { detailPeriod } from "./terrain.ts";

// What breaks up a flat crust, in TSL: a net of cracks at several sizes, as leads in a frozen sea
// or the glow between the plates of cooling lava. The plates are cells round points scattered in the
// ground's detail coordinates, each size fading out before it is finer than a pixel. They repeat
// every detailPeriod metres, so their place is bent by a broader noise that doesn't.

type Float = Node<"float">;
type Vec3 = Node<"vec3">;

/** Where a pixel of crust lies: its unit direction, its detail coordinates and the metres it covers. */
export interface CrustSpot {
    up: Vec3;
    detail: Vec3;
    footprint: Float;
}

/** One size of crack: the size of its plates and the crack's half width, in metres. */
interface CrackSize {
    cell: number;
    width: number;
}

/** How far the broad noise bends the cracks, in metres, and how often its cells fit into the planet's radius. */
const bend = { metres: 900, frequency: 70 } as const;

// A point in each lattice cell, repeating every `period` cells.
function plateAt(cell: Vec3, period: number): Vec3
{
    const p = fract(mod(cell, period).mul(vec3(0.1031, 0.103, 0.0973))).toVar();
    p.addAssign(dot(p, p.yxz.add(33.33)));
    return fract(p.xxy.add(p.yxx).mul(p.zyx));
}

// How far a point is from the border between the two plates nearest it, in cells.
function borderAway(at: Vec3, period: number): Float
{
    const cell = floor(at).toVar();
    const inside = fract(at).toVar();
    const [first, second] = [float(9).toVar(), float(9).toVar()];
    for (let n = 0; n < 27; n++)
    {
        const offset = vec3(n % 3 - 1, Math.floor(n / 3) % 3 - 1, Math.floor(n / 9) - 1);
        const away = offset.add(plateAt(cell.add(offset), period)).sub(inside);
        const square = dot(away, away).toVar();
        second.assign(min(second, max(first, square)));
        first.assign(min(first, square));
    }
    return sqrt(second).sub(sqrt(first)).mul(0.6);
}

function crackNet({ up, detail, footprint }: CrustSpot, sizes: readonly CrackSize[]): Float
{
    const at = detail.add(valueNoise(up.mul(bend.frequency).add(200), 1024).slope.mul(bend.metres)).toVar();
    // Rough edges, and cracks that open and close along their length.
    const ragged = valueNoise(at.div(32), detailPeriod / 32);
    const open = float(0).toVar();
    for (const { cell, width } of sizes)
    {
        // Costly, so only where the size shows.
        If(footprint.lessThan(cell / 3), () =>
        {
            const away = borderAway(at.div(cell).add(ragged.slope.mul(4 / cell)), detailPeriod / cell).mul(cell);
            const wide = ragged.value.mul(0.6).add(1).mul(width);
            const line = smoothstep(wide.add(footprint), wide.mul(0.3), away).mul(clamp(wide.mul(2).div(footprint), 0, 1));
            open.assign(open.max(line.mul(smoothstep(cell / 3, cell / 8, footprint))));
        });
    }
    return open;
}

/** How open the leads in a frozen sea are, 0 to 1. */
export function iceCracks(spot: CrustSpot): Float
{
    return crackNet(spot, [{ cell: 1024, width: 11 }, { cell: 128, width: 1.2 }]);
}

/** How hot a lava's surface is, 0 for dark crust to 1 in the cracks, drifting slowly along; far off it is the mean. */
export function lavaHeat({ up, detail, footprint }: CrustSpot): Float
{
    // A whole number of periods in the time, so the drift never jumps.
    const drift = siteClock.mul(0.8).mod(detailPeriod);
    const cracks = crackNet({ up, detail: detail.add(vec3(drift, 0, drift.negate())), footprint }, [{ cell: 128, width: 2.6 }, { cell: 32, width: 0.8 }]);
    const { value } = valueNoise(up.mul(500), 1024);
    const { value: finer } = valueNoise(up.mul(1900).add(70), 2048);
    // Here and there the crust has not closed yet.
    const pools = smoothstep(0.15, 0.95, value.add(finer.mul(0.45))).mul(0.8);
    const patchy = smoothstep(500, 120, footprint);
    const broad = valueNoise(up.mul(45).add(30), 1024).value;
    return mix(cracks.max(pools), float(0.27).add(broad.mul(0.12)).add(value.mul(0.22).add(finer.mul(0.12)).mul(patchy)), smoothstep(8, 60, footprint));
}
