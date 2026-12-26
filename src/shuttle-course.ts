import type { Quaternion } from "three/webgpu";
import { Matrix4, Vector3 } from "three/webgpu";

import type { Course } from "./routes.ts";
import type { Planet } from "./system.ts";
import { groundHeight } from "./system.ts";
import type { WorldVec } from "./world.ts";

// The way a shuttle takes to a landing pad and off again: it glides in on a straight slope, slowing
// down until it hovers over the pad, sinks onto it, stands there for a while, rises, turning to the
// way it leaves by, and climbs out on another slope. It comes round on a timetable of the pad's own,
// so where it is follows from the clock alone. Nothing is asked of the ground but which ways in are
// clear of it. No drawing, so it runs in Node.

/** Every number of the course in one place, in metres and seconds. */
export const shuttleTuning = {
    /** How far out the slopes begin and end, and how steep they are. */
    reach: 24_000,
    slope: 0.27,
    /** How high over the pad it hovers. */
    hover: 60,
    /** How far its middle is above what it stands on. */
    stands: 6.4,
    glide: 100,
    sink: 15,
    stay: 45,
    rise: 13,
    climb: 95,
    /** Seconds from one arrival to the next. */
    every: 320,
};

/** A shuttle's course; `here` tells whether it is on its way at a scene time or between two visits. */
export interface ShuttleCourse extends Course {
    here: (seconds: number) => boolean;
}

/** How many ways in are looked at. */
const ways = 10;
const { reach, slope, hover, stands, glide, sink, stay, rise, climb, every } = shuttleTuning;
const parts = [glide, sink, stay, rise, climb] as const;
const visit = parts.reduce((sum, part) => sum + part, 0);

function ease(share: number): number
{
    return share * share * (3 - 2 * share);
}

/** The two ways with the most room over the ground, well apart; `up` is straight up at the pad. */
function clearestWays(body: Planet, pad: Vector3, up: Vector3): [Vector3, Vector3]
{
    const east = new Vector3(up.y, up.z, up.x).cross(up).normalize();
    const north = new Vector3().crossVectors(up, east);
    const at = new Vector3();
    const found = Array.from({ length: ways }, (_, i) =>
    {
        const angle = i / ways * 2 * Math.PI;
        const way = east.clone().multiplyScalar(Math.cos(angle)).addScaledVector(north, Math.sin(angle));
        let room = Infinity;
        for (const far of [300, 700, 1300, 2200, 3500, 5500, 8500, 13_000])
        {
            at.copy(pad).addScaledVector(way, far).addScaledVector(up, hover + far * slope);
            const { x, y, z } = body.position;
            const over = at.length() - body.radius - groundHeight(body, { x: x + at.x, y: y + at.y, z: z + at.z });
            // What counts is the room as a share of how far out it is.
            room = Math.min(room, over / (100 + far * slope));
        }
        return { way, room, i };
    }).sort((a, b) => b.room - a.room);
    const best = found[0] ?? { way: east, i: 0 };
    const apart = found.find(({ i }) => Math.abs((i - best.i + ways) % ways - ways / 2) <= ways / 4);
    return [best.way, apart?.way ?? best.way.clone().negate()];
}

/** The course to a pad, whose middle is given relative to the planet's centre; the seed, from 0 to 1, says when in its timetable it is. */
export function shuttleCourse(body: Planet, { x, y, z }: WorldVec, seed: number): ShuttleCourse
{
    const pad = new Vector3(x, y, z);
    const up = pad.clone().normalize();
    pad.addScaledVector(up, stands);
    const [from, to] = clearestWays(body, pad, up);
    // Coming in the nose points back along the way, and it turns the short way round to leave.
    const heading = from.clone().negate();
    const turn = Math.atan2(new Vector3().crossVectors(heading, to).dot(up), heading.dot(to));
    const middle = new Vector3().copy(body.position).add(pad);
    const matrix = new Matrix4();
    const [forward, right, over] = [new Vector3(), new Vector3(), new Vector3()];
    const clock = (seconds: number): number => ((seconds + seed * every) % every + every) % every;

    function point(orientation: Quaternion, turned: number, pitch: number): void
    {
        forward.copy(heading).applyAxisAngle(up, turned).multiplyScalar(Math.cos(pitch)).addScaledVector(up, Math.sin(pitch));
        right.crossVectors(forward, up).normalize();
        over.crossVectors(right, forward);
        orientation.setFromRotationMatrix(matrix.makeBasis(right, over, forward.negate()));
    }

    /** On a slope `out` metres along a way, moving at `speed` along it. */
    function onSlope(way: Vector3, out: number, speed: number, position: Vector3, velocity: Vector3): void
    {
        position.copy(middle).addScaledVector(way, out).addScaledVector(up, hover + out * slope);
        velocity.copy(way).addScaledVector(up, slope).multiplyScalar(speed);
    }

    return {
        here: seconds => clock(seconds) < visit,
        power: seconds =>
        {
            const t = clock(seconds) - glide;
            if (t > sink && t < sink + stay) {return 0;}
            return t < sink ? 0.4 : 0.9;
        },
        sample: (seconds, position, velocity, orientation) =>
        {
            let t = clock(seconds);
            if (t < glide || t >= visit)
            {
                const left = t < glide ? 1 - t / glide : 1;
                onSlope(from, reach * left * left, t < glide ? -2 * reach * left / glide : 0, position, velocity);
                point(orientation, 0, -0.12 * Math.min(1, left * 4));
                return;
            }
            t -= glide;
            if (t >= sink + stay + rise)
            {
                const share = (t - sink - stay - rise) / climb;
                onSlope(to, reach * share * share, 2 * reach * share / climb, position, velocity);
                point(orientation, turn, 0.2 * Math.min(1, share * 5));
                return;
            }
            const rising = t > sink + stay;
            const share = rising ? (t - sink - stay) / rise : Math.min(1, t / sink);
            const height = hover * (rising ? ease(share) : 1 - ease(share));
            const speed = 6 * share * (1 - share) * hover / (rising ? rise : -sink);
            position.copy(middle).addScaledVector(up, height);
            velocity.copy(up).multiplyScalar(speed);
            point(orientation, rising ? turn * ease(share) : 0, 0);
        },
    };
}
