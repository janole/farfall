import { Vector3 } from "three/webgpu";

import type { Route, TrafficKind } from "./routes.ts";
import { trafficSpans } from "./routes.ts";

// A followed station that drifts like a pilot holding it by hand: each axis of the route's frame
// (x right, y up, z back) sums two slow sines with periods that never line up, with phases seeded
// by the route's id. The same route at the same scene time always wanders the same way, so the
// checks repeat, and the sum never leaves the axis's amplitude.

/** Each axis's share of the full wander and its two periods in seconds; the slower sine weighs 0.8, the quicker 0.2, so the bank follows the drift one sees. */
const axes = [
    { share: 1, slow: 16, quick: 9.3 },
    { share: 0.5, slow: 13.7, quick: 7.9 },
    { share: 0.35, slow: 21, quick: 11.3 },
] as const;
/** Formation wanders this much of what trailing does. */
const formationShare = 0.5;

/** The most the station wanders sideways, in metres: tens of metres, growing with the contact's size. */
export function wanderSize(kind: TrafficKind, alongside: boolean): number
{
    const trail = 2 * trafficSpans[kind] + 40;
    return (alongside ? formationShare : 1) * (0.03 * trail + 7);
}

function phase(id: number, k: number): number
{
    return 2 * Math.PI * ((id * 0.618_034 + k * 0.414_214) % 1);
}

/** How much slower a large contact's station swings, so the swings' acceleration, and the bank into them, grows less with size. */
function stretch(size: number): number
{
    return Math.max(1, Math.min(1.5, Math.sqrt(size / 9)));
}

function sway(id: number, axis: 0 | 1 | 2, time: number, size: number): number
{
    const { share, slow, quick } = axes[axis];
    const turn = 2 * Math.PI * time / stretch(size);
    return share * (0.8 * Math.sin(turn / slow + phase(id, 2 * axis)) + 0.2 * Math.sin(turn / quick + phase(id, 2 * axis + 1)));
}

/** The station's wander in the route's frame at a scene time, in metres. */
export function wanderOffset(route: Route, alongside: boolean, time: number, target = new Vector3()): Vector3
{
    const size = wanderSize(route.kind, alongside);
    // Formation stretches by the trailing size, so both swing at the same pace.
    const pace = wanderSize(route.kind, false);
    return target.set(size * sway(route.id, 0, time, pace), size * sway(route.id, 1, time, pace), size * sway(route.id, 2, time, pace));
}
