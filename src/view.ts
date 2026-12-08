import type { Object3D , Quaternion } from "three/webgpu";
import { Vector3 } from "three/webgpu";

import type { Ship } from "./flight.ts";
import { setEye } from "./origin.ts";
import { camera } from "./renderer.ts";
import { addScaled } from "./world.ts";

// Where the camera sits: behind and above the ship, turning after it with a short lag so a turn
// shows on screen, or in the cockpit, locked to the ship with the model hidden.

/** Which view the camera takes. */
export type ViewMode = "chase" | "cockpit";

const chaseOffset = new Vector3(0, 3.5, 16);
const cockpitOffset = new Vector3(0, 0.9, -1.5);
/** How long the chase camera takes to follow a turn, in seconds. */
const chaseLag = 0.15;

let mode: ViewMode = "chase";
let lagged: Quaternion | null = null;
const offset = new Vector3();

/** The current view. */
export function viewMode(): ViewMode
{
    return mode;
}

/** Switches between the chase and the cockpit view. */
export function toggleView(): void
{
    mode = mode === "chase" ? "cockpit" : "chase";
    lagged = null;
}

/** Puts the camera at the ship's drawn pose; call once per frame. */
export function placeView(pose: Ship, model: Object3D, dt: number): void
{
    const chase = mode === "chase";
    lagged ??= pose.orientation.clone();
    if (chase) {lagged.slerp(pose.orientation, 1 - Math.exp(-dt / chaseLag));}
    else {lagged.copy(pose.orientation);}
    offset.copy(chase ? chaseOffset : cockpitOffset).applyQuaternion(lagged);
    setEye(addScaled(pose.position, offset));
    camera.quaternion.copy(lagged);
    model.visible = chase;
}
