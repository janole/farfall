import "./scenery.ts";

import { Quaternion, Vector3 } from "three/webgpu";

import type { SceneClock } from "./clock.ts";
import { advanceClock, setClock } from "./clock.ts";
import type { Action } from "./controls.ts";
import { gamepadName, mouseCaptured, readInput, setThrottle, startControls, takeActions } from "./controls.ts";
import type { FlightInput, FlightSettings, Ship } from "./flight.ts";
import { copyShip, fixedStep, heightAboveGround, interpolate, makeShip, speedLimit, stepShip } from "./flight.ts";
import { placeBodies, toScene } from "./origin.ts";
import type { PlanetStats } from "./planet.ts";
import { groundHeight, planetRadius, planetStats, resetPlanetStats, updatePlanet } from "./planet.ts";
import { patchBudget, triangleBudget } from "./quadtree.ts";
import type { Backend } from "./renderer.ts";
import { canvas, depthReversed, render, scene, startRenderer, toScreen } from "./renderer.ts";
import { makeShipModel } from "./ship-model.ts";
import { atmosphereShown, setAtmosphere, setSunAngle, sunAngleNow, updateSky } from "./sky.ts";
import { placeView, toggleView, viewMode } from "./view.ts";
import type { WorldVec } from "./world.ts";
import { addBody } from "./world.ts";

// The frame loop: read the controls, step the flight model at a fixed 60 Hz, draw the pose between
// the last two steps, and write the HUD. The ship starts 2,000 km above the north pole with its
// nose on the planet; 1-5 jump it to set heights over the spot it is above, and T moves the sun.

/** What the checks in tools/ may touch; nothing else reads it. */
interface CheckHandle {
    canvas: HTMLCanvasElement;
    backend: Backend;
    depthReversed: boolean;
    /** Draws the ship's current state with the camera settled behind it. */
    draw: () => void;
    /** Stops or restarts the frame loop's own steps and drawing, so only the check moves and draws. */
    hold: (on: boolean) => void;
    setClock: (time: Partial<SceneClock>) => void;
    /** A copy of the ship's current state. */
    ship: () => Ship;
    /** Poses the ship; fields left out keep their value. */
    poseShip: (pose: Partial<Ship>) => void;
    /** Steps the simulation a number of fixed steps with a given input, without drawing. */
    step: (count: number, input?: Partial<FlightInput>) => void;
    settings: FlightSettings;
    screenOf: (position: WorldVec) => { x: number; y: number };
    /** What the planet drew in the last frame, with peaks and build times. */
    planet: () => PlanetStats;
    /** Starts the planet's peaks and build times afresh. */
    resetPlanet: () => void;
    /** The most patches and triangles the planet may draw in a frame. */
    budget: { patches: number; triangles: number };
    /** The point on the ground straight below or above a world position. */
    ground: (position: WorldVec) => WorldVec;
    /** Sets the sun's angle from overhead at the north pole, in degrees. */
    setSun: (degrees: number) => void;
    /** Turns the atmosphere on or off. */
    setAtmosphere: (on: boolean) => void;
}

declare global
{
    interface Window {
        farfall?: CheckHandle;
    }
}

/** How far one press of T moves the sun, in degrees. */
const sunStep = 15;
/** The heights the jump keys put the ship at, in metres above the ground. */
const jumpHeights = [50, 1000, 10_000, 100_000, 2_000_000] as const;
const noseDown = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);

const settings: FlightSettings = { mode: "assisted", gravity: true, air: true };
const ship = makeShip({ x: 0, y: planetRadius + jumpHeights[4], z: 0 }, noseDown);
const previous = makeShip(ship.position);
copyShip(ship, previous);
const pose = makeShip(ship.position);
const model = makeShipModel();
scene.add(model);
const modelBody = addBody(model, ship.position);

function jump(height: number): void
{
    const p = ship.position;
    const scale = (planetRadius + groundHeight(p) + height) / Math.hypot(p.x, p.y, p.z);
    ship.position = { x: p.x * scale, y: p.y * scale, z: p.z * scale };
    ship.velocity.set(0, 0, 0);
    ship.spin.set(0, 0, 0);
    setThrottle(0);
    copyShip(ship, previous);
}

function act(action: Action): void
{
    if (action === "mode") {settings.mode = settings.mode === "assisted" ? "newtonian" : "assisted";}
    else if (action === "gravity") {settings.gravity = !settings.gravity;}
    else if (action === "air") {settings.air = !settings.air;}
    else if (action === "view") {toggleView();}
    else if (action === "zeroThrottle") {setThrottle(0);}
    else if (action === "sun") {setSunAngle(sunAngleNow() + sunStep);}
    else {jump(jumpHeights[Number(action.slice(4)) - 1] ?? 0);}
}

function simulate(input: FlightInput): void
{
    copyShip(ship, previous);
    stepShip(ship, input, settings);
}

startControls(canvas);
const backend = await startRenderer();
const hud = document.querySelector("#hud");
const status = document.querySelector("#status");
const backendName = backend === "webgpu" ? "WebGPU" : "WebGL 2";

function distance(metres: number): string
{
    if (Math.abs(metres) < 10_000) {return `${metres.toFixed(0)} m`;}
    return `${(metres / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} km`;
}

function speed(metresPerSecond: number): string
{
    if (metresPerSecond < 1000) {return `${metresPerSecond.toFixed(0)} m/s`;}
    return `${(metresPerSecond / 1000).toFixed(2)} km/s`;
}

function onOff(on: boolean): string
{
    return on ? "on" : "off";
}

function writeHud(throttle: number): void
{
    const height = heightAboveGround(pose.position);
    const terrain = planetStats();
    if (hud)
    {
        hud.textContent = [
            `Speed     ${speed(pose.velocity.length())} / ${speed(speedLimit(height))}`,
            `Height    ${distance(height)}`,
            `Throttle  ${(throttle * 100).toFixed(0)} %`,
            `Mode      ${settings.mode === "assisted" ? "Assisted" : "Newtonian"}`,
            `Gravity   ${onOff(settings.gravity)} · air ${onOff(settings.air)}`,
            `Backend   ${backendName}${depthReversed() ? "" : " · standard depth"}`,
            `Sun       ${sunAngleNow().toFixed(0)}° from overhead at the pole${atmosphereShown() ? "" : " · no air"}`,
            `Terrain   ${String(terrain.patches)} patches · ${(terrain.triangles / 1000).toFixed(0)}k triangles`,
        ].join("\n");
    }
    if (status)
    {
        const pad = gamepadName() ? "gamepad connected" : "no gamepad";
        const mouse = mouseCaptured() ? "Esc frees the mouse" : "click to steer with the mouse";
        status.textContent = `${mouse} · ${pad} · ${viewMode()} view · README lists the keys`;
    }
}

function draw(): void
{
    updatePlanet();
    updateSky();
    placeBodies();
    render();
}

let last: number | null = null;
let accumulator = 0;
let held = false;

function frame(now: number): void
{
    if (held)
    {
        last = null;
        requestAnimationFrame(frame);
        return;
    }
    // A background tab can hand back seconds at once; motion shouldn't leap.
    const dt = Math.min((now - (last ?? now)) / 1000, 0.1);
    last = now;
    advanceClock(dt);
    for (const action of takeActions()) {act(action);}
    const input = readInput(dt);
    accumulator += dt;
    while (accumulator >= fixedStep)
    {
        simulate(input);
        accumulator -= fixedStep;
    }
    interpolate(previous, ship, accumulator / fixedStep, pose);
    modelBody.position = pose.position;
    model.quaternion.copy(pose.orientation);
    placeView(pose, model, dt);
    writeHud(input.throttle);
    draw();
    requestAnimationFrame(frame);
}

const idle: FlightInput = { pitch: 0, yaw: 0, roll: 0, strafe: 0, lift: 0, throttle: 0 };

window.farfall = {
    canvas,
    backend,
    depthReversed: depthReversed(),
    draw: () =>
    {
        copyShip(ship, pose);
        modelBody.position = pose.position;
        model.quaternion.copy(pose.orientation);
        placeView(pose, model, Infinity);
        draw();
    },
    hold: on =>
    {
        held = on;
        accumulator = 0;
    },
    setClock,
    ship: () =>
    {
        const copy = makeShip(ship.position);
        copyShip(ship, copy);
        return copy;
    },
    poseShip: next =>
    {
        if (next.position) {ship.position = { ...next.position };}
        if (next.velocity) {ship.velocity.copy(next.velocity);}
        if (next.orientation) {ship.orientation.copy(next.orientation);}
        if (next.spin) {ship.spin.copy(next.spin);}
        copyShip(ship, previous);
    },
    step: (count, input) =>
    {
        for (let i = 0; i < count; i++) {simulate({ ...idle, ...input });}
    },
    settings,
    screenOf: position => toScreen(toScene(position)),
    planet: planetStats,
    resetPlanet: resetPlanetStats,
    budget: { patches: patchBudget, triangles: triangleBudget },
    ground: position =>
    {
        const scale = (planetRadius + groundHeight(position)) / Math.hypot(position.x, position.y, position.z);
        return { x: position.x * scale, y: position.y * scale, z: position.z * scale };
    },
    setSun: setSunAngle,
    setAtmosphere,
};
requestAnimationFrame(frame);
