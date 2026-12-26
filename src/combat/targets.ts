import { Quaternion, Vector3 } from "three/webgpu";

import type { Route } from "../routes.ts";
import { samplePose } from "../routes.ts";
import { flying, roster } from "../traffic-roster.ts";
import { contactHealth } from "../vitals.ts";
import type { WorldVec } from "../world.ts";
import type { Body } from "./battle.ts";
import { strengths } from "./damage.ts";
import { hulls, reachOf } from "./hulls.ts";

// The contacts near the player as things that can be hit: the one place where routes become bodies.
// Whatever else can fight brings bodies of its own beside these. No drawing, so it runs in Node.

/** Contacts beyond this are left out of the fight, in metres: further than any weapon reaches. */
export const fightRange = 12_000;

/** A route's body, kept from step to step. */
function bodyOf(route: Route): Body
{
    const boxes = hulls[route.kind];
    return {
        id: route.id,
        boxes,
        reach: reachOf(boxes),
        strength: strengths[route.kind],
        health: contactHealth(route.id, route.kind),
        before: { position: new Vector3(), orientation: new Quaternion() },
        now: { position: new Vector3(), orientation: new Quaternion() },
        velocity: new Vector3(),
    };
}

const bodies = roster.map(bodyOf);
const near: Body[] = [];

/** The contacts near a world position at the end of a step of `dt` that ends at a scene time. */
export function bodiesNear({ x, y, z }: WorldVec, time: number, dt: number): readonly Body[]
{
    near.length = 0;
    roster.forEach((route, i) =>
    {
        const body = bodies[i];
        if (!body || !flying(route, time)) {return;}
        const { before, now } = body;
        samplePose(route, time, now.position, now.orientation);
        if (Math.hypot(now.position.x - x, now.position.y - y, now.position.z - z) > fightRange + body.reach) {return;}
        samplePose(route, time - dt, before.position, before.orientation);
        body.velocity.subVectors(now.position, before.position).divideScalar(dt);
        body.health = contactHealth(route.id, route.kind);
        near.push(body);
    });
    return near;
}
