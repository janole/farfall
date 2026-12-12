import { MathUtils, Matrix4, Vector3 } from "three/webgpu";

import { toScene } from "./origin.ts";
import { scene } from "./renderer.ts";
import type { Route } from "./routes.ts";
import { sampleRoute, trafficRoutes } from "./routes.ts";
import type { ShipModel } from "./ship-model.ts";
import { home, sun } from "./system.ts";
import { beacon, trafficModel } from "./traffic-model.ts";

/** Nearby peaceful traffic, in camera-relative metres. */
export interface Contact {
    kind: Route["kind"];
    position: Vector3;
    distance: number;
    span: number;
}

const spans = { Aircraft: 12, Freighter: 280, Satellite: 208, Relay: 520 };
const contacts: Contact[] = [];
const position = new Vector3();
const heading = new Vector3();
const up = new Vector3();
const rotation = new Matrix4();
const origin = new Vector3();

function track(route: Route): (time: number) => void
{
    const { kind, range, phase } = route;
    const span = spans[kind];
    const marker = beacon(kind === "Freighter" ? "bruteGlow" : "navStrobe");
    const tint = marker.material.color.clone();
    marker.visible = false;
    scene.add(marker);
    let model: ShipModel | undefined;
    const contact = { kind, position: new Vector3(), distance: 0, span };
    return time =>
    {
        marker.visible = false;
        if (model) {model.object.visible = false;}
        sampleRoute(route, time, position, heading);
        const distance = toScene(position, contact.position).length();
        if (distance > range) {return;}
        contact.distance = distance;
        if (distance < Math.min(range * 0.8, span * 400)) {contacts.push(contact);}
        if (distance > span * 300)
        {
            marker.position.copy(contact.position);
            marker.visible = true;
            marker.scale.setScalar(distance * 0.007);
            const flash = (time + phase) % 1.6 < 0.32;
            marker.material.color.copy(tint).multiplyScalar((flash ? 9 : 2) * (1 - MathUtils.smoothstep(distance, range * 0.7, range)));
            return;
        }

        model ??= trafficModel(kind);
        const { object } = model;
        if (!object.parent) {scene.add(object);}
        object.visible = true;
        object.position.copy(contact.position);
        if (kind === "Aircraft") {up.subVectors(position, home.position).normalize();}
        else if (kind === "Freighter") {up.crossVectors(route.a, route.b).normalize();}
        else
        {
            up.subVectors(sun.position, position).normalize();
            heading.projectOnPlane(up);
        }
        object.quaternion.setFromRotationMatrix(rotation.lookAt(origin, heading, up));
        if (kind === "Aircraft") {object.rotateZ(-Math.atan((route.rate ** 2 * route.a.length()) / home.gravity));}
        model.update(0.75, time + phase, distance);
    };
}

const tracks = trafficRoutes().map(track);

/** Places traffic for the current eye and returns the contacts for this frame's HUD. */
export function updateTraffic(time: number): readonly Contact[]
{
    contacts.length = 0;
    for (const move of tracks) {move(time);}
    return contacts;
}
