import { Euler, Matrix4, Quaternion, Vector3 } from "three/webgpu";

import { features } from "../features.ts";
import type { Ship } from "../flight.ts";
import { makeShip } from "../flight.ts";
import { onFooting, requestFooting } from "../ground-worker.ts";
import { setEye } from "../origin.ts";
import type { Lens } from "../renderer.ts";
import { camera, flightLens, setLens } from "../renderer.ts";
import { loadJolt } from "../stillpine/jolt.ts";
import type { Jolt } from "../stillpine/physics.ts";
import type { DebrisSolid } from "../stillpine/solids.ts";
import type { WalkInput } from "../stillpine/walker.ts";
import { eyeHeight } from "../stillpine/walker.ts";
import type { Planet } from "../system.ts";
import { groundPoint, relative } from "../system.ts";
import type { WorldVec } from "../world.ts";
import { addScaled } from "../world.ts";
import type { WalkFrame } from "./frame.ts";
import { toFrame, yawAlong } from "./frame.ts";
import type { Walk, WalkCosts } from "./walk.ts";
import { makeWalk } from "./walk.ts";

// Getting out of the landed ship and walking, the `onFoot` feature: the frame loop's one way into
// src/walking/. Jolt is fetched on the way down and the ground round the ship brought in once it
// stands, so getting out doesn't wait. While the player walks, the ship stays as it was left, and
// `player` stands in for it wherever the game asks where the player is and what they see.

/** Jolt is fetched once the ship is this near the ground, in metres. */
const fetchBelow = 1000;
/** Stillpine's view angle, and near enough for a trunk one leans against. */
const walkLens: Lens = { fov: 75, near: 0.1 };
/** The ship to bump into, in its own axes: one box round hull and engines, down into the ground. The wings are above a walker's head. */
const hull = { side: 2.2, front: -7.6, back: 6.6, top: 1.6, bottom: -4 } as const;
/** Where one steps out, beside the cockpit: how far from the box and along the ship, in metres. */
const step = { aside: 0.9, along: -2.4 } as const;
/** How near the box one can get in from, in metres. */
const doorReach = 2.5;

let jolt: Jolt | null = null;
let loading: Promise<void> | null = null;
/** Whether fetching it went wrong: tried again on the next way down or when the player asks to get out. */
let failed = false;
/** From asking for Jolt until it could be used, in milliseconds. */
let joltWait = 0;
let walk: { body: Planet; walk: Walk } | null = null;
let walking = false;
/** Asked to get out before the ground was there: when, in milliseconds. */
let wished: number | null = null;
let lastWait = 0;

/** The player on foot as the rest of the game knows a ship: at the eye, looking where they look. */
export const player: Ship = makeShip({ x: 0, y: 0, z: 0 });

onFooting(footing => { walk?.walk.take(footing); });

/** Whether the player is out of the ship. */
export function onFoot(): boolean
{
    return walking;
}

function fetchJolt(): void
{
    if (loading) {return;}
    const start = performance.now();
    failed = false;
    loading = loadJolt().then(loaded =>
    {
        jolt = loaded;
        joltWait = performance.now() - start;
    }).catch((error: unknown) =>
    {
        console.error(error);
        failed = true;
    });
}

function drop(): void
{
    walk?.walk.dispose();
    walk = null;
    wished = null;
}

const [side, nose, offset] = [new Vector3(), new Vector3(), new Vector3()];
const inverse = new Quaternion();

/** A point given in the ship's axes, relative to the planet's centre. */
function fromShip({ position, orientation }: Ship, body: Planet, x: number, y: number, z: number): WorldVec
{
    return relative(body, addScaled(position, offset.set(x, y, z).applyQuaternion(orientation)));
}

// The box as a hull through its corners: what the physics calls debris is any low hull.
function shipSolid(ship: Ship, body: Planet, frame: WalkFrame): DebrisSolid
{
    const [x, , z] = toFrame(frame, relative(body, ship.position));
    const corners = [-hull.side, hull.side].flatMap(cx => [hull.bottom, hull.top].flatMap(cy => [hull.front, hull.back].map(cz => toFrame(frame, fromShip(ship, body, cx, cy, cz)))));
    return { kind: "debris", id: "ship", x, z, points: corners };
}

/** Where one could stand beside the cockpit, on the left if possible; null with water on both sides. */
function besideShip(ship: Ship, body: Planet, ground: Walk): WorldVec | null
{
    const away = hull.side + step.aside;
    return [-away, away].map(x => fromShip(ship, body, x, 0, step.along)).find(ground.canStand) ?? null;
}

// Out in one cut, looking along the ship's nose.
function getOut(ship: Ship): string | null
{
    if (!walk) {return null;}
    const { body, walk: ground } = walk;
    const at = besideShip(ship, body, ground);
    lastWait = wished === null ? 0 : performance.now() - wished;
    wished = null;
    if (!at) {return "NO GROUND TO STAND ON";}
    ground.start(at, nose.set(0, 0, -1).applyQuaternion(ship.orientation), frame => [shipSolid(ship, body, frame)]);
    walking = true;
    setLens(walkLens);
    see(0);
    return "ON FOOT · E GETS BACK IN";
}

function getIn(): void
{
    walking = false;
    drop();
    setLens(flightLens);
}

/** How far the player is from the ship's box along the ground, in metres. */
function fromHull(ship: Ship): number
{
    const { position: { x, y, z }, orientation } = ship;
    side.set(player.position.x - x, player.position.y - y, player.position.z - z).applyQuaternion(inverse.copy(orientation).invert());
    return Math.hypot(Math.max(0, Math.abs(side.x) - hull.side), Math.max(0, hull.front - side.z, side.z - hull.back));
}

/** Keeps up with the ship while the player is in it, given its height above a body's ground: fetches Jolt on the way down and has the ground round it ready once it stands. Returns what to tell the player, or null. Call once per frame. */
export function attendShip(ship: Ship, body: Planet, height: number, landed: boolean): string | null
{
    if (!features.onFoot || walking) {return null;}
    if (height < fetchBelow) {fetchJolt();}
    else if (failed) {loading = null;}
    if (!landed)
    {
        drop();
        return null;
    }
    if (!jolt) {return null;}
    const at = relative(body, ship.position);
    const arrived = !walk;
    walk ??= { body, walk: makeWalk(jolt, { body: body.index, gravity: body.gravity, at, ask: requestFooting }) };
    walk.walk.prepare(at);
    if (wished !== null && walk.walk.ready(at)) {return getOut(ship);}
    return arrived ? "E GETS OUT" : null;
}

/** Gets out of the landed ship, as soon as the ground is there, or back in when near it, or from anywhere with `far`. Returns what to tell the player, or null. */
export function useDoor(ship: Ship, landed: boolean, far = false): string | null
{
    if (!features.onFoot) {return null;}
    if (walking)
    {
        if (!far && fromHull(ship) > doorReach) {return "TOO FAR FROM THE SHIP";}
        getIn();
        return null;
    }
    if (!landed) {return null;}
    if (failed) {loading = null;}
    wished ??= performance.now();
    return null;
}

const [basis, turn, angles] = [new Matrix4(), new Quaternion(), new Euler(0, 0, 0, "YXZ")];

// Moves `player` to where the walker's eye is now, `seconds` after it was last there.
function see(seconds: number): void
{
    if (!walk) {return;}
    const { position: { x, y, z }, axes: { across, up, back }, yaw, pitch, roll } = walk.walk.view();
    const { position: centre } = walk.body;
    const now = { x: centre.x + x, y: centre.y + y, z: centre.z + z };
    const { position: last, velocity } = player;
    if (seconds > 0) {velocity.set(now.x - last.x, now.y - last.y, now.z - last.z).divideScalar(seconds);}
    else {velocity.set(0, 0, 0);}
    player.position = now;
    basis.makeBasis(side.set(...across), nose.set(...up), offset.set(...back));
    player.orientation.setFromRotationMatrix(basis).multiply(turn.setFromEuler(angles.set(pitch, yaw, roll, "YXZ")));
}

/** What a check walks by instead of the keys: an input, and where to look, by a pitch and a yaw or a world position to face. */
type Steering = Partial<WalkInput> & { yaw?: number; pitch?: number; towards?: WorldVec };

let steering: Steering | null = null;

/** Has a check walk instead of the keys; null hands back to them. */
export function steerWalk(next: Steering | null): void
{
    steering = next;
}

/** Walks on by the input for some seconds. */
export function stepOnFoot(look: { yaw: number; pitch: number }, input: WalkInput, seconds: number): void
{
    if (!walk) {return;}
    if (steering)
    {
        const { towards, pitch, yaw, ...keys } = steering;
        const now = walk.walk.pose();
        const { x, y, z } = player.position;
        const wanted = towards ? yawAlong(walk.walk.view().axes, { x: towards.x - x, y: towards.y - y, z: towards.z - z }) : yaw;
        walk.walk.step({ yaw: (wanted ?? now.yaw) - now.yaw, pitch: (pitch ?? now.pitch) - now.pitch }, { forward: 0, strafe: 0, turn: 0, run: false, ...keys }, seconds);
    }
    else {walk.walk.step(look, input, seconds);}
    see(seconds);
}

/** Puts the camera at the walker's eye; call once per frame instead of placing the ship's view. */
export function placeWalkView(): void
{
    setEye(player.position);
    camera.quaternion.copy(player.orientation);
}

/** A walk as the checks see it. */
export interface OnFootState
{
    walking: boolean;
    /** Whether Jolt is there, and how long it took. */
    jolt: boolean;
    joltMs: number;
    /** How long the player waited for the ground after asking to get out. */
    waitMs: number;
    /** The eye in the world, and how far it is above the ground of the flight model. */
    eye: WorldVec;
    height: number;
    yaw: number;
    pitch: number;
    /** From the ship's box, in metres. */
    fromShip: number;
    /** Times the walk has gone on in a new frame. */
    moves: number;
    /** What it cost since this was last read. */
    costs: WalkCosts;
}

/** The walk now, for the checks. */
export function onFootState(ship: Ship): OnFootState | { walking: false; jolt: boolean; joltMs: number }
{
    if (!walking || !walk) {return { walking: false, jolt: jolt !== null, joltMs: joltWait };}
    const { position } = player;
    const ground = groundPoint(walk.body, position);
    const { yaw, pitch } = walk.walk.pose();
    return { walking, jolt: true, joltMs: joltWait, waitMs: lastWait, eye: { ...position }, height: Math.hypot(position.x - ground.x, position.y - ground.y, position.z - ground.z) - eyeHeight, yaw, pitch, fromShip: fromHull(ship), moves: walk.walk.moves(), costs: walk.walk.costs() };
}
