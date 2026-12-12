import "./scenery.ts";

import { Quaternion, Vector3 } from "three/webgpu";

import type { SceneClock } from "./clock.ts";
import { advanceClock, clock, setClock } from "./clock.ts";
import { drawFrame, resetCloudHistory } from "./cloud-pass.ts";
import type { CloudPoseName, CloudSun } from "./cloud-poses.ts";
import { cloudClock, cloudPoseFrame, cloudSunAngle, cloudSunElevation } from "./cloud-poses.ts";
import type { CloudDebug } from "./clouds.ts";
import type { Action } from "./controls.ts";
import { gamepadName, mouseCaptured, readInput, setThrottle, startControls, takeActions } from "./controls.ts";
import type { FlightInput, FlightSettings, Ship } from "./flight.ts";
import { bankingShare, copyShip, fixedStep, heightAboveGround, interpolate, isLanded, makeShip, referenceBody, settleReference, stepShip } from "./flight.ts";
import type { HudMode } from "./hud.ts";
import { announce, debugShown, drawHud, hudMode, setHud, startHud } from "./hud.ts";
import { placeBodies, toScene } from "./origin.ts";
import type { PlanetStats } from "./planet.ts";
import { planetStats, resetPlanetStats, updatePlanet } from "./planet.ts";
import { loadPreferences, savePreferences } from "./preferences.ts";
import { patchBudget, triangleBudget } from "./quadtree.ts";
import type { Backend } from "./renderer.ts";
import { canvas, depthReversed, finishFrame, scene, startRenderer, toScreen } from "./renderer.ts";
import { updateShipLight } from "./ship-light.ts";
import type { ShipDesignName } from "./ship-model.ts";
import { makeShipModel, shipDesignNames } from "./ship-model.ts";
import { atmosphereShown, cloudsShown, setAtmosphere, setCloudDebug, setClouds, setSunAngle, sunAngleNow, updateSky } from "./sky.ts";
import { setSpaceFeel, updateSpaceFeel } from "./space-feel.ts";
import { speedLimit } from "./speed.ts";
import type { Planet } from "./system.ts";
import { chooseReference, groundPoint, home, planets, relative } from "./system.ts";
import { cycleTarget, setTarget, targetBody, targetRange } from "./target.ts";
import { updateTraffic } from "./traffic.ts";
import { placeView, toggleView, viewMode } from "./view.ts";
import type { WorldVec } from "./world.ts";
import { addBody } from "./world.ts";

// The frame loop: read the controls, step the flight model at a fixed 60 Hz, draw the pose between
// the last two steps, and draw the HUD. The ship starts 2,000 km above the home planet's north
// pole with its nose on the planet; 1-5 jump it to set heights over the spot it is above, 6-8 to
// above each planet's north pole, N picks the next target, T moves the sun and K swaps the ship
// for the next design.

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
    /** The point on the ground straight below or above a world position, on the planet whose surface is nearest it. */
    ground: (position: WorldVec) => WorldVec;
    /** Every planet's name, centre and radius, in jump-key order. */
    bodies: { name: string; centre: WorldVec; radius: number }[];
    /** The name of the planet height, gravity and the HUD measure from. */
    reference: () => string;
    /** Puts the ship at rest a height above a planet's radius over its north pole, nose down. */
    jumpTo: (name: string, height: number) => void;
    /** Sets the sun's angle from overhead at the north pole, in degrees. */
    setSun: (degrees: number) => void;
    /** Turns the atmosphere on or off. */
    setAtmosphere: (on: boolean) => void;
    /** Turns the clouds on or off. */
    setClouds: (on: boolean) => void;
    /** Turns the dust, star streaks and planet beacons on or off. */
    setSpaceFeel: (on: boolean) => void;
    /** The top speed at a height above the ground, in m/s. */
    speedLimit: (height: number) => number;
    /** The target's name, the distance to its ground and the time to arrive above it at full throttle, from the ship. */
    target: () => { name: string; distance: number; eta: number };
    /** Makes the planet with a name the target. */
    setTarget: (name: string) => void;
    /** Shows the full HUD, a minimal one or none. */
    setHud: (mode: HudMode) => void;
    /** Every ship design's name, the player's first. */
    shipDesigns: readonly ShipDesignName[];
    /** Flies the ship of a design. */
    setShipDesign: (name: ShipDesignName) => void;
    /**
     * Holds the loop and poses a fixed cloud view (src/cloud-poses.ts) in the cockpit view, with the
     * clock and sun fixed, then draws until the planet has loaded; resolves to the sun's angle and its
     * height above the spot's horizon in degrees. hold(false) lets the game run on from there.
     */
    cloudPose: (name: CloudPoseName, options?: { sun?: CloudSun }) => Promise<{ sunAngle: number; sunElevation: number; frames: number }>;
    /** Shows a cloud debug view, or "off". */
    setCloudDebug: (mode: CloudDebug) => void;
    /** Resolves once the GPU has finished the frames drawn so far, for timing them. */
    finish: () => Promise<void>;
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
/** How high a planet jump puts the ship above the radius, in radii: 2,000 km over the home planet. */
const orbitRadii = 10 / 3;
const noseDown = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);

/** A world position a height above a planet's radius over its north pole. */
function abovePole(body: Planet, height: number): WorldVec
{
    return { x: body.position.x, y: body.position.y + body.radius + height, z: body.position.z };
}

const preferences = loadPreferences();
const settings: FlightSettings = { mode: "assisted", steering: preferences.steering, gravity: true, air: true };
const ship = makeShip(abovePole(home, jumpHeights[4]), noseDown);
const previous = makeShip(ship.position);
copyShip(ship, previous);
const pose = makeShip(ship.position);
const models = new Map(shipDesignNames.map(name => [name, makeShipModel(name)]));
let design: ShipDesignName = "kestrel";
let model = models.get(design) ?? makeShipModel(design);
scene.add(model.object);
const modelBody = addBody(model.object, ship.position);

function setShipDesign(name: ShipDesignName): void
{
    const next = models.get(name);
    if (!next) {throw new Error(`No ship design named ${name}.`);}
    scene.remove(model.object);
    design = name;
    model = next;
    scene.add(model.object);
    modelBody.object = model.object;
}

function nextShipDesign(): void
{
    setShipDesign(shipDesignNames[(shipDesignNames.indexOf(design) + 1) % shipDesignNames.length] ?? "kestrel");
    announce(`SHIP ${design.toUpperCase()}`);
}

// Puts the model at the drawn pose, behind it the camera, and sets the engines and lights.
function placeShip(dt: number): void
{
    modelBody.position = pose.position;
    model.object.quaternion.copy(pose.orientation);
    placeView(pose, model.object, dt);
    updateShipLight(referenceBody(), pose.position, atmosphereShown());
    model.update(throttle, clock.play, toScene(pose.position).length());
}

function stop(): void
{
    ship.velocity.set(0, 0, 0);
    ship.spin.set(0, 0, 0);
    ship.turnRate = 0;
    ship.lean = 0;
    setThrottle(0);
    copyShip(ship, previous);
}

function jump(height: number): void
{
    const body = settleReference(ship.position);
    const ground = groundPoint(body, ship.position);
    const up = relative(body, ground);
    const scale = height / Math.hypot(up.x, up.y, up.z);
    ship.position = { x: ground.x + up.x * scale, y: ground.y + up.y * scale, z: ground.z + up.z * scale };
    stop();
    resetCloudHistory();
}

function jumpTo(body: Planet, height = orbitRadii * body.radius): void
{
    ship.position = abovePole(body, height);
    ship.orientation.copy(noseDown);
    settleReference(ship.position);
    stop();
    resetCloudHistory();
}

function togglePitch(): void
{
    preferences.planePitch = !preferences.planePitch;
    savePreferences(preferences);
    announce(preferences.planePitch ? "PITCH PLANE · UP DIVES" : "PITCH DIRECT · UP CLIMBS");
}

function toggleSteering(): void
{
    settings.steering = settings.steering === "plane" ? "classic" : "plane";
    preferences.steering = settings.steering;
    savePreferences(preferences);
    announce(settings.steering === "plane" ? "STEERING PLANE · BANKS EVERYWHERE" : "STEERING CLASSIC · BANKS IN AIR ONLY");
}

function act(action: Action): void
{
    if (action === "mode") {settings.mode = settings.mode === "assisted" ? "newtonian" : "assisted";}
    else if (action === "gravity") {settings.gravity = !settings.gravity;}
    else if (action === "air") {settings.air = !settings.air;}
    else if (action === "view")
    {
        toggleView();
        resetCloudHistory();
    }
    else if (action === "zeroThrottle") {setThrottle(0);}
    else if (action === "sun") {setSunAngle(sunAngleNow() + sunStep);}
    else if (action === "target") {cycleTarget();}
    else if (action === "pitch") {togglePitch();}
    else if (action === "steering") {toggleSteering();}
    else if (action === "ship") {nextShipDesign();}
    else if (action.startsWith("planet")) {jumpTo(planets[Number(action.slice(6)) - 1] ?? home);}
    else {jump(jumpHeights[Number(action.slice(4)) - 1] ?? 0);}
}

/** The throttle of the last simulated step, for the HUD. */
let throttle = 0;

function simulate(input: FlightInput): void
{
    throttle = input.throttle;
    copyShip(ship, previous);
    stepShip(ship, input, settings);
}

startControls(canvas);
startHud();
const backend = await startRenderer();
const debug = document.querySelector<HTMLElement>("#debug");
const status = document.querySelector<HTMLElement>("#status");
if (status) {status.textContent = "Click to steer with the mouse · H changes the HUD · README lists the keys";}
const backendName = backend === "webgpu" ? "WebGPU" : "WebGL 2";

function distance(metres: number): string
{
    if (Math.abs(metres) < 10_000) {return `${metres.toFixed(0)} m`;}
    return `${(metres / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} km`;
}

function shortDistance(metres: number): string
{
    if (metres < 1e9) {return distance(metres);}
    return `${(metres / 1e9).toFixed(2)} million km`;
}

function speed(metresPerSecond: number): string
{
    if (metresPerSecond < 1000) {return `${metresPerSecond.toFixed(0)} m/s`;}
    if (metresPerSecond < 100_000) {return `${(metresPerSecond / 1000).toFixed(2)} km/s`;}
    return `${(metresPerSecond / 1000).toLocaleString("en", { maximumFractionDigits: 0 })} km/s`;
}

function duration(seconds: number): string
{
    const whole = Math.round(seconds);
    if (whole < 60) {return `${String(whole)} s`;}
    return `${String(Math.floor(whole / 60))} min ${String(whole % 60).padStart(2, "0")} s`;
}

function onOff(on: boolean): string
{
    return on ? "on" : "off";
}

function writeDebug(): void
{
    if (!debug) {return;}
    debug.hidden = !debugShown();
    if (debug.hidden) {return;}
    const height = heightAboveGround(pose.position);
    const terrain = planetStats();
    const range = targetRange(pose.position);
    debug.textContent = [
        `Speed     ${speed(pose.velocity.length())} / ${speed(speedLimit(height))}`,
        `Height    ${distance(height)} above ${referenceBody().name}${isLanded() ? " · landed" : ""}`,
        `Target    ${targetBody().name} · ${shortDistance(range.distance)} · ${duration(range.eta)} at full throttle`,
        `Throttle  ${(throttle * 100).toFixed(0)} %`,
        `Mode      ${settings.mode === "assisted" ? "Assisted" : "Newtonian"} · ${viewMode()} view`,
        `Gravity   ${onOff(settings.gravity)} · air ${onOff(settings.air)}`,
        `Gamepad   ${gamepadName() ?? "none"}`,
        `Backend   ${backendName}${depthReversed() ? "" : " · standard depth"}`,
        `Sun       ${sunAngleNow().toFixed(0)}° from overhead at Home's pole${atmosphereShown() ? "" : " · no air"}${cloudsShown() ? "" : " · no clouds"}`,
        `Terrain   ${String(terrain.patches)} patches · ${(terrain.triangles / 1000).toFixed(0)}k triangles`,
    ].join("\n");
}

// The hint is only for a pilot who may not know how to steer yet.
function updateHint(): void
{
    if (status) {status.hidden = hudMode() === "off" || mouseCaptured() || gamepadName() !== null;}
}

function draw(dt: number): void
{
    drawHud(pose, throttle, settings, updateTraffic(clock.play));
    updateSpaceFeel(pose.velocity, heightAboveGround(pose.position), dt);
    updatePlanet();
    updateSky();
    placeBodies();
    drawFrame();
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
    const input = readInput(dt, bankingShare(), preferences.planePitch);
    accumulator += dt;
    while (accumulator >= fixedStep)
    {
        simulate(input);
        accumulator -= fixedStep;
    }
    interpolate(previous, ship, accumulator / fixedStep, pose);
    placeShip(dt);
    writeDebug();
    updateHint();
    draw(dt);
    requestAnimationFrame(frame);
}

function drawShip(): void
{
    copyShip(ship, pose);
    placeShip(Infinity);
    draw(fixedStep);
}

async function cloudPose(name: CloudPoseName, options: { sun?: CloudSun } = {}): Promise<{ sunAngle: number; sunElevation: number; frames: number }>
{
    held = true;
    accumulator = 0;
    setClock({ play: cloudClock });
    const sunAngle = cloudSunAngle(name, options.sun ?? "37");
    setSunAngle(sunAngle);
    const { position, orientation } = cloudPoseFrame(name);
    ship.position = position;
    ship.orientation.copy(orientation);
    settleReference(ship.position);
    stop();
    if (viewMode() === "chase") {toggleView();}
    resetCloudHistory();
    let frames = 0;
    // A few frames first, so the planet has asked for what this pose needs before it can be idle.
    while (frames < 600 && (frames < 5 || planetStats().waiting > 0))
    {
        drawShip();
        frames++;
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    return { sunAngle, sunElevation: cloudSunElevation(name, sunAngle), frames };
}

const idle: FlightInput = { pitch: 0, yaw: 0, roll: 0, strafe: 0, lift: 0, throttle: 0 };

window.farfall = {
    canvas,
    backend,
    depthReversed: depthReversed(),
    draw: drawShip,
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
        if (next.turnRate !== undefined) {ship.turnRate = next.turnRate;}
        if (next.lean !== undefined) {ship.lean = next.lean;}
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
    ground: position => groundPoint(chooseReference(position, home), position),
    bodies: planets.map(({ name, position, radius }) => ({ name, centre: { ...position }, radius })),
    reference: () => referenceBody().name,
    jumpTo: (name, height) =>
    {
        const body = planets.find(planet => planet.name === name);
        if (!body) {throw new Error(`No planet named ${name}.`);}
        jumpTo(body, height);
    },
    setSun: setSunAngle,
    setAtmosphere,
    setClouds,
    setSpaceFeel,
    speedLimit,
    target: () => ({ name: targetBody().name, ...targetRange(ship.position) }),
    setTarget,
    setHud,
    shipDesigns: shipDesignNames,
    setShipDesign,
    cloudPose,
    setCloudDebug,
    finish: finishFrame,
};
requestAnimationFrame(frame);
