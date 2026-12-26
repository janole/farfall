import type { Mesh } from "three/webgpu";
import { MathUtils, Vector3 } from "three/webgpu";

import { toScene } from "./origin.ts";
import type { Role } from "./palette.ts";
import { scene } from "./renderer.ts";
import type { Route } from "./routes.ts";
import { samplePose, sampleRoute, trafficSpans } from "./routes.ts";
import type { ShipModel } from "./ship-model.ts";
import { beacon, trafficModel } from "./traffic-model.ts";
import { fighterRoutes, flying, roster } from "./traffic-roster.ts";
import { ready } from "./warm-up.ts";

/** Nearby traffic, peaceful or not, in camera-relative metres; `listed` when close enough to show on the HUD, otherwise only near enough to lock. */
export interface Contact {
    route: Route;
    kind: Route["kind"];
    position: Vector3;
    distance: number;
    span: number;
    listed: boolean;
}

/** A contact can be locked this much further out than it shows, so one at the edge doesn't flicker out of reach. */
const lockMargin = 1.1;
const contacts: Contact[] = [];
/** Whether a model was built in this frame: one at a time, so a group doesn't hold it up. */
let built = false;
const position = new Vector3();
/** The beacons that aren't white. */
const beacons: Partial<Record<Route["kind"], Role>> = { Freighter: "bruteGlow", Shuttle: "bruteGlow", Drone: "waspGlow", Wasp: "hostileLight", Raider: "hostileLight", Brute: "hostileLight" };

function track(route: Route): (time: number) => void
{
    const { kind, range, phase } = route;
    const span = trafficSpans[kind];
    const marker = beacon(beacons[kind] ?? "navStrobe");
    const tint = marker.material.color.clone();
    marker.visible = false;
    scene.add(marker);
    let model: ShipModel | undefined;
    const contact: Contact = { route, kind, position: new Vector3(), distance: 0, span, listed: false };
    // Fighters show as far as they can be told of, since they may be on their way over.
    const shown = fighterRoutes.includes(route) ? range * 0.8 : Math.min(range * 0.8, span * 400);
    return time =>
    {
        marker.visible = false;
        if (model) {model.object.visible = false;}
        if (!flying(route, time)) {return;}
        sampleRoute(route, time, position);
        const distance = toScene(position, contact.position).length();
        if (distance > range) {return;}
        contact.distance = distance;
        contact.listed = distance < shown;
        if (distance < shown * lockMargin) {contacts.push(contact);}
        if (distance <= span * 300 && !model && !built)
        {
            model = trafficModel(kind);
            built = true;
        }
        if (!model || distance > span * 300 || !hullReady(model))
        {
            marker.position.copy(contact.position);
            marker.visible = true;
            marker.scale.setScalar(distance * 0.007);
            const flash = (time + phase) % 1.6 < 0.32;
            marker.material.color.copy(tint).multiplyScalar((flash ? 9 : 2) * (1 - MathUtils.smoothstep(distance, range * 0.7, range)));
            return;
        }

        const { object } = model;
        if (!object.parent) {scene.add(object);}
        object.visible = true;
        object.position.copy(contact.position);
        samplePose(route, time, position, object.quaternion);
        model.update(route.course?.power(time) ?? 0.75, time + phase, distance);
    };
}

// Whether a model can be drawn without holding up the frame; its lights are drawn as the beacons are.
function hullReady({ object }: ShipModel): boolean
{
    return object.children.every(part => !("isMesh" in part) || ready(part as Mesh));
}

const tracks = roster.map(track);

/** Places traffic for the current eye and returns the contacts for this frame's HUD and lock. */
export function updateTraffic(time: number): readonly Contact[]
{
    contacts.length = 0;
    built = false;
    for (const move of tracks) {move(time);}
    return contacts;
}
