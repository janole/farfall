import "./scenery.ts";

import { MathUtils, Matrix4, Quaternion, Vector3 } from "three/webgpu";

import { updateAsh } from "./ash.ts";
import type * as Checks from "./checks/check.ts";
import type { CheckName, CheckState } from "./checks/check.ts";
import type { SceneClock } from "./clock.ts";
import { advanceClock, clock, setClock } from "./clock.ts";
import type { CloudDebug } from "./cloud-layer.ts";
import type { CloudPoseName, CloudSun } from "./cloud-poses.ts";
import { cloudClock, cloudPoseFrame, cloudPoses, cloudSunAngle, cloudSunElevation } from "./cloud-poses.ts";
import type { WeaponsView } from "./combat/combat.ts";
import { blasts, clearCombat, incoming, isDown, markSpot, nearestPirate, order, stepCombat, switchGun, takeEvents, toggleDrone, volley, weapons } from "./combat/combat.ts";
import type { Vitals } from "./combat/damage.ts";
import { drawCombat } from "./combat/effects.ts";
import type { Action } from "./controls.ts";
import { centreMouse, gamepadName, heldControls, mouseCaptured, padInUse, pilotIntent, readInput, readWalk, releaseControls, setThrottle, startControls, takeActions, takeLook, throttleLever } from "./controls.ts";
import type { Delivery } from "./deliveries.ts";
import { deliveries } from "./deliveries.ts";
import { features } from "./features.ts";
import type { FlightInput, FlightSettings, Ship, Steering } from "./flight.ts";
import { bankingShare, boostMeter, copyShip, fixedStep, heightAboveGround, interpolate, isLanded, makeShip, referenceBody, settleReference, shipTopSpeed, stepShip } from "./flight.ts";
import type { Candidate, FollowState } from "./follow.ts";
import { followState, guiding, lockedRoute, lockRoute, pressFollow, pressFormation, pressLock, releaseLock, stationDrift, stationError, stepFollow, takeOver } from "./follow.ts";
import { drawFrame } from "./frame.ts";
import { updateGiant } from "./giant.ts";
import type { GroundMapState } from "./ground-map.ts";
import { groundMapOn, setGroundMap } from "./ground-map.ts";
import { announce, debugShown, drawHud, groundMapState, hudLook, hudMode, hudScale, hudState, resetHudState, restHud, setHud, setHudLook, setHudScale, startHud } from "./hud.ts";
import { upAt } from "./hud-flight.ts";
import type { IncomingView } from "./hud-incoming.ts";
import type { LockView } from "./hud-lock.ts";
import type { HudMode } from "./hud-modes.ts";
import type { IndustryStats } from "./industry/industry.ts";
import { industryStats, setIndustry, updateIndustry } from "./industry/industry.ts";
import { updateLamps } from "./lamps.ts";
import { looks } from "./looks.ts";
import type { MenuMapState } from "./menu-map.ts";
import { createMenuMap } from "./menu-map.ts";
import type { Setting } from "./menu-settings.ts";
import { createSettingsPanel } from "./menu-settings.ts";
import { nextTask } from "./next-task.ts";
import type { Crew } from "./opponents/encounters.ts";
import { opponentsNow, startFight } from "./opponents/opponents.ts";
import { placeBodies, toScene } from "./origin.ts";
import type { LookName } from "./palette.ts";
import { dressPage, startPause } from "./pause.ts";
import type { PlanetStats } from "./planet.ts";
import { groundShown, planetStats, resetPlanetStats, startPlanets, updatePlanet } from "./planet.ts";
import type { Pixels, Preferences } from "./preferences.ts";
import { loadPreferences, readVisit, savePreferences } from "./preferences.ts";
import { startPromptList } from "./prompt-list.ts";
import type { Approach, PromptId } from "./prompts.ts";
import { createPrompts } from "./prompts.ts";
import { patchBudget, triangleBudget } from "./quadtree.ts";
import type { Backend, PictureSize } from "./renderer.ts";
import { camera, canvas, depthReversed, finishFrame, paceResolution, prepareFrame, resolution, scene, setPictureSize, setResolution, startRenderer, toScreen, viewBearing } from "./renderer.ts";
import { makeMotion, sampleMotion, trafficSpans } from "./routes.ts";
import type { ScatterStats } from "./scatter/scatter.ts";
import { scatterStats, setScatter, startScatter, updateScatter } from "./scatter/scatter.ts";
import type { CoverStats } from "./settlements/ground-cover.ts";
import { coverStats, updateGroundCover } from "./settlements/ground-cover.ts";
import type { PadInfo } from "./settlements/landing-pads.ts";
import { arriveAtPad, listPads, nearestPad, updatePadLights } from "./settlements/landing-pads.ts";
import type { Household } from "./settlements/names.ts";
import type { LightStats } from "./settlements/night-lights.ts";
import { lightStats, updateNightLights } from "./settlements/night-lights.ts";
import type { PlaceInfo, PlacesView } from "./settlements/places.ts";
import { findPlace, listHouseholds, listPlaces, updatePlaces } from "./settlements/places.ts";
import type { SiteStats } from "./settlements/site-overlay.ts";
import { setSites, siteStats, updateSites } from "./settlements/site-overlay.ts";
import type { SiteKind } from "./settlements/sites.ts";
import { updateShadows } from "./shadows.ts";
import { headlightMount, switchHeadlight, updateShipLight } from "./ship-light.ts";
import type { ShipDesignName } from "./ship-model.ts";
import { makeShipModel, shipDesignNames } from "./ship-model.ts";
import { updateShuttles } from "./shuttles.ts";
import { updateSite } from "./site-frame.ts";
import { atmosphereShown, clouds, cloudsShown, setAtmosphere, setCloudDebug, setClouds, setSunAngle, sunAngleNow, updateSky } from "./sky.ts";
import { loadSoil } from "./soil.ts";
import { setSpaceFeel, updateSpaceFeel } from "./space-feel.ts";
import { speedLimit } from "./speed.ts";
import { updateStreaks } from "./streaks.ts";
import { updateSurroundings } from "./surroundings.ts";
import type { Planet } from "./system.ts";
import { chooseReference, groundPoint, home, planets, relative } from "./system.ts";
import { cycleTarget, setTarget, targetBody, targetRange } from "./target.ts";
import type { Contact } from "./traffic.ts";
import { updateTraffic } from "./traffic.ts";
import type { ViewMode } from "./view.ts";
import { placeView, setView, viewMode } from "./view.ts";
import type { OwnVitals } from "./vitals.ts";
import { contactVitals, setVitals, stepVitals } from "./vitals.ts";
import { attendShip, onFoot, onFootState, placeWalkView, player, steerWalk, stepOnFoot, useDoor } from "./walking/on-foot.ts";
import { startWarmUp } from "./warm-up.ts";
import type { WorldVec } from "./world.ts";
import { addBody } from "./world.ts";

// The frame loop: read the controls, step the flight model at a fixed 60 Hz, draw the pose between
// the last two steps, and draw the HUD. The ship starts 2,000 km above the home planet's north
// pole with its nose on the planet; 1-5 jump it to set heights over the spot it is above, 6-8 to
// above Home's, the moon's and the desert planet's north pole, N picks the next target, 9 jumps to it, T moves the sun and K swaps the ship
// for the next design. L, J and U lock onto traffic, follow it and fly alongside (src/follow.ts);
// each step's guidance runs at that step's scene time, and traffic is drawn at the drawn pose's. The
// fight (src/combat/combat.ts) steps after the flight model and is drawn from what it says happened.
// On foot (src/walking/on-foot.ts) the walker steps instead of the ship, which stays as it was left.
// While the menu is open (src/pause.ts) nothing steps, and frames are drawn only for a moment after
// the window has changed size or a setting the picture.

/** What the checks in tools/ and src/checks/ may touch; nothing else reads it. */
interface CheckHandle {
    canvas: HTMLCanvasElement;
    backend: Backend;
    depthReversed: boolean;
    /** Draws the ship's current state with the camera settled behind it. */
    draw: () => void;
    /** Stops or restarts the frame loop's own steps and drawing, so only the check moves and draws. */
    hold: (on: boolean) => void;
    setClock: (time: Partial<SceneClock>) => void;
    /** The scene clock now, in seconds. */
    time: () => number;
    /** The pause menu: whether it is open, and at which entry. */
    menu: () => { open: boolean; entry: string | undefined };
    /** The key prompts that show, top first. */
    prompts: () => readonly PromptId[];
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
    /** Every planet's name, centre and radius. */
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
    /** Turns the settlements' debug dots on or off. */
    setSites: (on: boolean) => void;
    /** What the settlements' debug dots show. */
    sites: () => SiteStats;
    /** What the settlements' night lights have loaded. */
    nightLights: () => LightStats;
    /** What the charts of roads and streets have loaded. */
    roads: () => CoverStats;
    /** What is scattered on the ground: loaded, and drawn in the last frame. */
    scatter: () => Promise<ScatterStats>;
    /** Shows or hides what is scattered on the ground. */
    setScatter: (on: boolean) => void;
    /** The works near the camera: loaded, and what the last frame could draw of them. */
    industry: () => IndustryStats;
    /** Shows or hides everything built on works. */
    setIndustry: (on: boolean) => void;
    /** Lists the settlements within a distance of the ship along the ground, in metres, nearest first; only the given kinds, or all. */
    places: (distance: number, kinds?: readonly SiteKind[]) => Promise<PlaceInfo[]>;
    /** Puts the ship at rest a distance in metres from a listed settlement's middle, or from its landing pad, 15° above it (or another angle), nose on it. */
    goToPlace: (id: number, distance: number, options?: { pad?: boolean; above?: number }) => Promise<void>;
    /** Up to a number of the households of a listed settlement, with their addresses. */
    households: (id: number, most: number) => Promise<Household[]>;
    /** The landing pads round the ship, nearest first. */
    pads: () => PadInfo[];
    /** Every delivery made, one per settlement. */
    deliveries: () => readonly Delivery[];
    /** The settlement and landing pad the HUD showed in the last frame, or null. */
    placeShown: () => PlacesView | null;
    /** The ground map in the last frame: its sheet, the ship on it, how far it shows the ground and where in the window; null while it doesn't show. */
    groundMap: () => GroundMapState | null;
    /** Turns the ground map on or off without remembering it. */
    setGroundMap: (on: boolean) => void;
    /** The map in the pause menu as it is drawn now, or null while it isn't open or has nothing to show yet. */
    menuMap: () => MenuMapState | null;
    /** The top speed at a height above the ground, in m/s. */
    speedLimit: (height: number) => number;
    /** The target's name, the distance to its ground and the time to arrive above it at full throttle, from the ship. */
    target: () => { name: string; distance: number; eta: number };
    /** Makes the planet with a name the target. */
    setTarget: (name: string) => void;
    /** Shows the full HUD, a minimal one or none. */
    setHud: (mode: HudMode) => void;
    /** Dresses the HUD and the menu in a look without remembering it; resolves once its typeface is in or can't be had. */
    setLook: (name: LookName) => Promise<void>;
    /** The HUD's mode and what drawing it took on the main thread since the last reset. */
    hudState: () => ReturnType<typeof hudState>;
    /** Starts hudState's numbers afresh. */
    resetHudState: () => void;
    /** Sets the picture's resolution, without remembering it: a number of device pixels per CSS pixel, 2 at most, "full" or "auto". */
    setResolution: (pixels: Pixels) => void;
    /** Every ship design's name, the player's first. */
    shipDesigns: readonly ShipDesignName[];
    /** Flies the ship of a design. */
    setShipDesign: (name: ShipDesignName) => void;
    /**
     * Holds the loop and poses a fixed cloud view (src/cloud-poses.ts) in the cockpit view, with the
     * clock and sun fixed, then draws until the planet has loaded; resolves to the sun's angle and its
     * height above the spot's horizon in degrees. hold(false) lets the game run on from there. A check
     * may wait for something of its own after each frame, and end the loading by throwing.
     */
    cloudPose: (name: CloudPoseName, options?: CloudPoseOptions) => Promise<{ sunAngle: number; sunElevation: number; frames: number }>;
    /** Every fixed cloud view's name. */
    cloudViews: readonly CloudPoseName[];
    /** Shows a cloud debug view, or "off". */
    setCloudDebug: (mode: CloudDebug) => void;
    /** Resolves once the GPU has finished the frames drawn so far, for timing them. */
    finish: () => Promise<void>;
    /** Resolves in a task of its own, after those already queued; not slowed down in a background tab. */
    nextTask: () => Promise<void>;
    /** Presses lock, follow or formation as the keys do. */
    press: (action: "lock" | "follow" | "formation") => void;
    /** The lock: its route's place in the timetable and kind, what it does, its place in the world and range in metres, the distance to the guidance's station and the speed relative to the contact. */
    lock: () => { id: number; kind: string; state: FollowState; position: WorldVec; range: number; error: number | null; drift: number | null; relative: number } | null;
    /** Getting out and walking: gets out or in as the key does, and tells how the walk goes. */
    onFoot: {
        state: () => ReturnType<typeof onFootState>;
        door: () => void;
        /** Walks by this input instead of the keys, looking along a yaw or at a world position; null hands back to the keys. */
        steer: typeof steerWalk;
    };
    /** Sets the player's shields, hull and heat or a contact's shields and hull by route id, so the combat HUD can be seen as in a fight. */
    setVitals: (change: { own?: Partial<OwnVitals>; contact?: { id: number; vitals: Vitals | null } }) => void;
    /** The fight: the weapons and whether the ship is destroyed, ways to put many shots in flight and set off explosions ahead for timing them, and to start a fight and follow it. */
    combat: {
        weapons: () => WeaponsView & { down: boolean };
        volley: (count: number) => void;
        blasts: (count: number) => void;
        /** Starts a fight against ships of one's choice some metres ahead. */
        fight: (crews: readonly Crew[], distance?: number) => void;
        opponents: typeof opponentsNow;
    };
    /** Gives the picture a fixed size in pixels, or the window's again with null. */
    setPictureSize: (size: PictureSize | null) => void;
    /** The checks that run in this page (src/checks/), fetched with the first one. Start one, then ask for its state until it no longer says "running". */
    checks: {
        start: (name: CheckName) => Promise<CheckState>;
        /** The last check started, or null. */
        state: () => CheckState | null;
        stop: () => void;
    };
}

interface CloudPoseOptions {
    sun?: CloudSun;
    between?: () => Promise<void>;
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

const menuMap = createMenuMap(drawnPlayer, () => looks[hudLook()]);
const preferences = loadPreferences();
const settings: FlightSettings = { mode: "assisted", drive: "cruise", steering: preferences.steering, gravity: true, air: true };
const ship = makeShip(abovePole(home, jumpHeights[4]), noseDown);
const previous = makeShip(ship.position);
copyShip(ship, previous);
const pose = makeShip(ship.position);
const models = new Map(shipDesignNames.map(name => [name, makeShipModel(name)]));
let design: ShipDesignName = "kestrel";
let model = models.get(design) ?? makeShipModel(design);
scene.add(model.object, headlightMount);
const modelBody = addBody(model.object, ship.position);
const headlightBody = addBody(headlightMount, ship.position);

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

/** The ship's drawn pose, or the player's on foot: where the player is, for whatever is told, named or drawn round them. */
function drawnPlayer(): Ship
{
    return onFoot() ? player : pose;
}

// Puts the model at the drawn pose, behind it the camera, and sets the engines and lights.
function placeShip(dt: number): void
{
    modelBody.position = pose.position;
    headlightBody.position = pose.position;
    model.object.quaternion.copy(pose.orientation);
    headlightMount.quaternion.copy(pose.orientation);
    if (onFoot())
    {
        placeWalkView();
        model.object.visible = true;
    }
    else {placeView(pose, model.object, dt);}
    updateShipLight(referenceBody(), pose.position, atmosphereShown());
    if (isDown()) {model.object.visible = false;}
    switchHeadlight(!isDown());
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
    clearCombat();
    markSpot(ship);
}

function clearLock(): void
{
    if (releaseLock()) {announce("LOCK CLEARED");}
}

function jump(height: number): void
{
    clearLock();
    const body = settleReference(ship.position);
    const ground = groundPoint(body, ship.position);
    const up = relative(body, ground);
    const scale = height / Math.hypot(up.x, up.y, up.z);
    ship.position = { x: ground.x + up.x * scale, y: ground.y + up.y * scale, z: ground.z + up.z * scale };
    stop();
    clouds?.reset();
}

function jumpTo(body: Planet, height = orbitRadii * body.radius): void
{
    clearLock();
    ship.position = abovePole(body, height);
    ship.orientation.copy(noseDown);
    settleReference(ship.position);
    stop();
    clouds?.reset();
}

async function goToPlace(id: number, distance: number, { pad = false, above = 15 }: { pad?: boolean; above?: number } = {}): Promise<void>
{
    const found = await findPlace(id);
    const spot = pad ? found.pad : found.middle;
    const { x, y, z } = relative(found.body, spot);
    const up = new Vector3(x, y, z).normalize();
    const back = new Vector3(0, 1, 0).projectOnPlane(up).normalize();
    const angle = above * MathUtils.DEG2RAD;
    const away = back.multiplyScalar(Math.cos(angle)).addScaledVector(up, Math.sin(angle));
    clearLock();
    ship.position = { x: spot.x + away.x * distance, y: spot.y + away.y * distance, z: spot.z + away.z * distance };
    ship.orientation.setFromRotationMatrix(new Matrix4().lookAt(away, new Vector3(), up));
    settleReference(ship.position);
    stop();
    clouds?.reset();
}

/** Takes over settings the player chose; what the address set for this visit is not among them. */
function remember(chosen: Partial<Preferences>): void
{
    Object.assign(preferences, chosen);
    savePreferences(preferences);
}

function chooseSteering(steering: Steering): void
{
    settings.steering = steering;
    remember({ steering });
}

function chooseHud(hud: HudMode): void
{
    setHud(hud);
    remember({ hud });
}

/** Dresses the HUD and the menu in a look; resolves once its typeface is in or can't be had. */
async function wearLook(name: LookName): Promise<void>
{
    dressPage(looks[name]);
    const worn = setHudLook(name);
    menuMap.refresh();
    await worn;
    // Its texts are measured, so the typeface matters.
    menuMap.refresh();
}

function chooseLook(look: LookName): Promise<void>
{
    remember({ look });
    return wearLook(look);
}

function chooseView(view: ViewMode): void
{
    setView(view);
    clouds?.reset();
}

function toggleView(): void
{
    chooseView(viewMode() === "chase" ? "cockpit" : "chase");
}

function togglePitch(): void
{
    remember({ planePitch: !preferences.planePitch });
    announce(preferences.planePitch ? "PITCH PLANE · UP DIVES" : "PITCH DIRECT · UP CLIMBS");
}

function toggleSteering(): void
{
    chooseSteering(settings.steering === "plane" ? "classic" : "plane");
    announce(settings.steering === "plane" ? "STEERING PLANE · BANKS EVERYWHERE" : "STEERING CLASSIC · BANKS IN AIR ONLY");
}

/** The contacts in view, how far each is off the sight and its distance, for the lock. */
function candidates(): Candidate[]
{
    camera.getWorldDirection(sight);
    return contacts.flatMap(({ route, position, distance }) =>
    {
        const { x, y, ahead } = viewBearing(position);
        return ahead && Math.abs(x) < 1 && Math.abs(y) < 1 ? [{ route, angle: position.angleTo(sight), distance }] : [];
    });
}

// Hands the ship back as it flies: the lever goes to the speed it has, so assisted flight neither
// surges nor brakes, and the mouse stick starts centred.
function handBack(): void
{
    setThrottle(leverFor(ship));
    centreMouse();
}

/** The lever position that asks for the speed a ship has along its nose. */
function leverFor(state: Ship): number
{
    const ahead = state.velocity.dot(nose.set(0, 0, -1).applyQuaternion(state.orientation));
    return MathUtils.clamp(ahead / shipTopSpeed(state.position, settings), -1, 1);
}

// Z: the combat drive drops the ship to its cap at once, so a fight never starts at cruise speed;
// it ends following, which flies in the cruise drive.
function toggleDrive(): void
{
    if (!features.combatDrive) {return;}
    settings.drive = settings.drive === "combat" ? "cruise" : "combat";
    if (settings.drive === "cruise")
    {
        announce("CRUISE DRIVE");
        return;
    }
    markSpot(ship);
    if (takeOver()) {handBack();}
    ship.velocity.clampLength(0, shipTopSpeed(ship.position, settings));
    setThrottle(Math.min(throttleLever(), leverFor(ship)));
    announce("COMBAT DRIVE");
}

// The lock's keys, and the keys that end automatic flight; returns whether it took the action.
function actOnLock(action: Action): boolean
{
    const time = clock.play - accumulator;
    if (action === "lock")
    {
        // In a fight there is no need to look for the next pirate first.
        const seen = candidates();
        const pirate = settings.drive === "combat" && seen.length === 0 && !lockedRoute() ? nearestPirate() : null;
        announce(pirate ? lockRoute(pirate) : pressLock(seen));
    }
    else if (action === "follow")
    {
        // Following keeps up with traffic only in the cruise drive.
        if (!guiding()) {settings.drive = "cruise";}
        announce(pressFollow(candidates(), ship, time, settings));
    }
    else if (action === "formation") {announce(pressFormation(ship, time));}
    else if (action === "mode")
    {
        settings.mode = settings.mode === "assisted" ? "newtonian" : "assisted";
        const fa = settings.mode === "assisted" ? "FA ON" : "FA OFF";
        if (!takeOver())
        {
            announce(fa);
            return true;
        }
        handBack();
        announce(`MANUAL · ${fa}`);
    }
    else if (action === "zeroThrottle" && takeOver())
    {
        handBack();
        setThrottle(0);
        announce("MANUAL");
    }
    else {return false;}
    return true;
}

/** What was asked for since the key prompts last looked. */
const asked: Action[] = [];

// Out of the ship or back in: the view cuts, and keys held for one count for the other only once pressed anew.
function changeOver(change: () => string | null): void
{
    const before = onFoot();
    const notice = change();
    if (notice) {announce(notice);}
    if (onFoot() === before) {return;}
    releaseControls();
    setThrottle(0);
    throttle = 0;
    clearCombat();
    copyShip(ship, previous);
    copyShip(ship, pose);
    restHud(onFoot());
    chooseView(viewMode());
}

/** What the keys may still do on foot; those that move the ship put the player back in it first. */
function allowedOnFoot(action: Action): boolean
{
    if (action.startsWith("jump") || action.startsWith("planet"))
    {
        changeOver(() => useDoor(ship, isLanded(), true));
        return true;
    }
    return action === "sun";
}

// The weapons' keys; returns whether it took the action. A destroyed ship takes none but jumps.
function actInFight(action: Action): boolean
{
    if (action === "gun") {announce(switchGun());}
    else if (action === "missile" || action === "flares") {order(action);}
    else if (action === "drone") {callDrone();}
    else {return isDown() && !action.startsWith("jump") && !action.startsWith("planet");}
    return true;
}

// 0: the drone comes with the combat drive on, as that is what it is for.
function callDrone(): void
{
    if (isDown()) {return;}
    const { out, notice } = toggleDrone(ship, clock.play - accumulator);
    if (out && settings.drive !== "combat") {toggleDrive();}
    announce(notice);
}

function act(action: Action): void
{
    if (action === "door")
    {
        changeOver(() => useDoor(ship, isLanded()));
        return;
    }
    if (onFoot() && !allowedOnFoot(action)) {return;}
    asked.push(action);
    if (features.combat && actInFight(action)) {return;}
    if (actOnLock(action)) {return;}
    if (action === "gravity") {settings.gravity = !settings.gravity;}
    else if (action === "air") {settings.air = !settings.air;}
    else if (action === "view") {toggleView();}
    else if (action === "zeroThrottle") {setThrottle(0);}
    else if (action === "drive") {toggleDrive();}
    else if (action === "sun") {setSunAngle(sunAngleNow() + sunStep);}
    else if (action === "target") {cycleTarget();}
    else if (action === "pitch") {togglePitch();}
    else if (action === "steering") {toggleSteering();}
    else if (action === "ship") {nextShipDesign();}
    else if (action === "jumpTarget") {jumpTo(targetBody());}
    else if (action.startsWith("planet")) {jumpTo(planets[Number(action.slice(6)) - 1] ?? home);}
    else {jump(jumpHeights[Number(action.slice(4)) - 1] ?? 0);}
}

/** The throttle of the last simulated step, for the HUD. */
let throttle = 0;
let contacts: readonly Contact[] = [];
let places: PlacesView | null = null;
const sight = new Vector3();
const nose = new Vector3();
const lockMotion = makeMotion();
const lockPosition = new Vector3();
const lockVelocity = new Vector3();
const lockOffset = new Vector3();
const shipScene = new Vector3();
const noIntent = { steer: false, translate: false };

// Puts a destroyed ship back, whole, where it last dropped out.
function comeBack(spot: Ship): void
{
    copyShip(spot, ship);
    settleReference(ship.position);
    ship.velocity.set(0, 0, 0);
    ship.spin.set(0, 0, 0);
    ship.turnRate = 0;
    setThrottle(0);
    copyShip(ship, previous);
    clouds?.reset();
    announce("SHIP RENEWED");
}

// One fixed step at the scene time the ship's state is at; guidance flies it while engaged.
function simulate(input: FlightInput, time: number, intent = noIntent): void
{
    const wasGuided = guiding();
    const { steer, notice } = stepFollow(ship, time, input, intent, settings);
    if (notice) {announce(notice);}
    if (wasGuided && !guiding())
    {
        handBack();
        input.throttle = throttleLever();
    }
    copyShip(ship, previous);
    if (!isDown()) {stepShip(ship, input, settings, fixedStep, steer);}
    throttle = steer ? leverFor(ship) : input.throttle;
    stepVitals(throttle, boostMeter().active, fixedStep);
    if (features.combat) {stepCombat({ ship, previous, input, settings, time: time + fixedStep, announce, comeBack });}
}

/** The locked contact for the HUD, seen from the drawn pose at the drawn time. */
function lockView(time: number): LockView | null
{
    const route = lockedRoute();
    const state = followState();
    if (!route || state === "none") {return null;}
    sampleMotion(route, time, lockMotion);
    toScene(lockMotion.position, lockPosition);
    const distance = lockPosition.length();
    lockVelocity.subVectors(lockMotion.velocity, pose.velocity);
    const way = lockMotion.position;
    const toward = { x: way.x - pose.position.x, y: way.y - pose.position.y, z: way.z - pose.position.z };
    const closing = -(toward.x * lockVelocity.x + toward.y * lockVelocity.y + toward.z * lockVelocity.z) / Math.max(Math.hypot(toward.x, toward.y, toward.z), 1);
    lockOffset.subVectors(lockPosition, toScene(pose.position, shipScene));
    const vitals = features.combatHud ? contactVitals(route.id, route.kind) : null;
    return { route, position: lockPosition, distance, span: trafficSpans[route.kind], closing, relative: lockVelocity.length(), state, offset: lockOffset, velocity: lockVelocity, vitals, seeker: features.combat ? weapons().seeker : 0 };
}

startControls(canvas);
const visit = readVisit(location.search);
startHud(chooseHud);
void wearLook(visit.look ?? preferences.look);
setHud(visit.hud ?? preferences.hud);
setHudScale((visit.hudSize ?? preferences.hudSize) / 100);
setGroundMap(preferences.map);
const backend = await startRenderer();
setResolution(visit.pixels ?? preferences.pixels);
startScatter(backend);
startPlanets(backend);
const debug = document.querySelector<HTMLElement>("#debug");
const status = document.querySelector<HTMLElement>("#status");

/** A setting for the menu whose change shows in the picture, which is still while the menu is open. */
function shown<Value>(get: () => Value, set: (value: Value) => void): Setting<Value>
{
    return {
        get,
        set: value =>
        {
            set(value);
            redraw();
        },
    };
}

const pause = startPause(canvas, createSettingsPanel({
    planePitch: { get: () => preferences.planePitch, set: planePitch => { remember({ planePitch }); } },
    steering: { get: () => settings.steering, set: chooseSteering },
    view: shown(viewMode, chooseView),
    look: {
        get: hudLook,
        set: async look =>
        {
            const worn = chooseLook(look);
            redraw();
            await worn;
            redraw();
        },
    },
    hud: shown(hudMode, chooseHud),
    hudSize: shown(() => Math.round(hudScale() * 100), hudSize =>
    {
        setHudScale(hudSize / 100);
        remember({ hudSize });
    }),
    map: shown(groundMapOn, map =>
    {
        setGroundMap(map);
        remember({ map });
    }),
    sun: shown(sunAngleNow, setSunAngle),
    pixels: shown(resolution, pixels =>
    {
        setResolution(pixels);
        remember({ pixels });
    }),
}), menuMap.entry);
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
        `Speed     ${speed(pose.velocity.length())} / ${speed(shipTopSpeed(pose.position, settings))}`,
        `Height    ${distance(height)} above ${referenceBody().name}${isLanded() ? " · landed" : ""}`,
        `Target    ${targetBody().name} · ${shortDistance(range.distance)} · ${duration(range.eta)} at full throttle`,
        `Throttle  ${(throttle * 100).toFixed(0)} %`,
        `Mode      Flight assist ${settings.mode === "assisted" ? "on" : "off"} · ${settings.drive ?? "cruise"} drive · ${viewMode()} view`,
        `Gravity   ${onOff(settings.gravity)} · air ${onOff(settings.air)}`,
        `Gamepad   ${gamepadName() ?? "none"}`,
        `Backend   ${backendName}${depthReversed() ? "" : " · standard depth"}`,
        `Picture   ${String(canvas.width)} × ${String(canvas.height)} · ${String(resolution())}`,
        `Sun       ${sunAngleNow().toFixed(0)}° from overhead at Home's pole${atmosphereShown() ? "" : " · no air"}${cloudsShown() ? "" : " · no clouds"}`,
        `Terrain   ${String(terrain.patches)} patches · ${(terrain.triangles / 1000).toFixed(0)}k triangles`,
    ].join("\n");
}

const choosePrompts = createPrompts();
const promptList = features.keyPrompts ? startPromptList() : null;

/** Where the ship is over the pad it is nearest to and how fast it moves along the ground, or null with no pad around. */
function overPads(): Approach | null
{
    const away = nearestPad(ship.position);
    if (away === Infinity) {return null;}
    const drift = Math.sqrt(Math.max(0, ship.velocity.lengthSq() - ship.velocity.dot(upAt(ship)) ** 2));
    return { away, height: heightAboveGround(ship.position), drift };
}

/** The missiles coming for the ship as they are drawn. */
function incomingViews(): IncomingView[]
{
    if (!features.combat) {return [];}
    return incoming().map(({ position, velocity }) =>
    {
        const at = toScene(position, new Vector3()).addScaledVector(velocity, accumulator - fixedStep);
        return { position: at, distance: at.distanceTo(toScene(pose.position, shipScene)) };
    });
}

function updatePrompts(dt: number): void
{
    const used = [...asked.splice(0), ...heldControls()];
    if (!promptList) {return;}
    if (onFoot())
    {
        promptList.show([], padInUse());
        return;
    }
    const { steer, translate } = pilotIntent();
    const onPad = padInUse();
    promptList.show(choosePrompts({ mode: hudMode(), captured: mouseCaptured(), onPad, flying: steer || translate, used, landed: isLanded(), approach: overPads(), lock: followState(), armed: features.combat && settings.drive === "combat", threatened: features.combat && incoming().length > 0, step: dt }), onPad);
}

function draw(dt: number, time: number): void
{
    updateShuttles(ship.position, time);
    contacts = updateTraffic(time);
    const drawn = drawnPlayer();
    places = updatePlaces(drawn);
    const arrival = arriveAtPad(ship.position, isLanded());
    if (arrival) {announce(arrival);}
    updatePrompts(dt);
    drawHud(drawn, throttle, settings, contacts, lockView(time), places, time, promptList?.room(), incomingViews());
    drawScene(dt);
}

function drawScene(dt: number): void
{
    const { velocity, position } = drawnPlayer();
    updateStreaks();
    updateSpaceFeel(velocity, heightAboveGround(position), dt);
    updatePlanet();
    updateNightLights();
    updateGroundCover();
    updatePadLights();
    updateLamps();
    updateSite(referenceBody());
    updateSurroundings(referenceBody());
    updateScatter();
    updateIndustry();
    updateAsh();
    if (features.combat) {drawCombat(clock.play - fixedStep, fixedStep - accumulator, takeEvents(), pose);}
    updateGiant();
    updateShadows();
    updateSites();
    updateSky();
    placeBodies();
    drawFrame();
}

let last: number | null = null;
let accumulator = 0;
let held = false;
/** Until when frames are drawn behind the menu, in milliseconds. */
let redrawUntil = 0;
/** Long enough for the clouds' history to settle after a change of size, which wipes the canvas, or of a setting. */
const settleTime = 1000;
function redraw(): void
{
    redrawUntil = performance.now() + settleTime;
}
window.addEventListener("resize", redraw);

function frame(now: number): void
{
    pause.update(now, hudMode() === "off");
    if (held || pause.paused())
    {
        last = null;
        if (!held && now < redrawUntil)
        {
            placeShip(0);
            draw(0, clock.play - fixedStep);
        }
        requestAnimationFrame(frame);
        return;
    }
    // A background tab can hand back seconds at once; motion shouldn't leap.
    const dt = Math.min((now - (last ?? now)) / 1000, 0.1);
    paceResolution(last === null ? null : now - last);
    last = now;
    advanceClock(dt);
    accumulator += dt;
    for (const action of takeActions()) {act(action);}
    if (onFoot()) {walkOn(dt);}
    else {flyOn(dt);}
    placeShip(dt);
    writeDebug();
    draw(dt, clock.play - fixedStep);
    requestAnimationFrame(frame);
}

function walkOn(dt: number): void
{
    accumulator %= fixedStep;
    stepOnFoot(takeLook(), readWalk(), dt);
}

function flyOn(dt: number): void
{
    const input = readInput(dt, bankingShare(), preferences.planePitch, features.combat && settings.drive === "combat");
    const intent = pilotIntent();
    while (accumulator >= fixedStep)
    {
        simulate(input, clock.play - accumulator, intent);
        accumulator -= fixedStep;
    }
    interpolate(previous, ship, accumulator / fixedStep, pose);
    changeOver(() => attendShip(ship, referenceBody(), heightAboveGround(ship.position), isLanded()));
}

function drawShip(): void
{
    copyShip(ship, pose);
    placeShip(Infinity);
    draw(fixedStep, clock.play - accumulator);
}

/** How long a cloud view waits for its ground, in milliseconds. */
const poseWait = 20_000;

async function cloudPose(name: CloudPoseName, { sun = "37", between = nextTask }: CloudPoseOptions = {}): Promise<{ sunAngle: number; sunElevation: number; frames: number }>
{
    held = true;
    accumulator = 0;
    setClock({ play: cloudClock });
    const sunAngle = cloudSunAngle(name, sun);
    setSunAngle(sunAngle);
    const { position, orientation } = cloudPoseFrame(name);
    ship.position = position;
    ship.orientation.copy(orientation);
    settleReference(ship.position);
    stop();
    setView("cockpit");
    clouds?.reset();
    let frames = 0;
    // A few frames first, so the planet has asked for what this pose needs before it can be idle.
    const start = performance.now();
    while (frames < 5 || (planetStats().waiting > 0 && performance.now() - start < poseWait))
    {
        drawShip();
        frames++;
        await finishFrame();
        await between();
    }
    return { sunAngle, sunElevation: cloudSunElevation(name, sunAngle), frames };
}

/** How long the first picture waits for the ground under the ship, in milliseconds. */
const groundWait = 3000;

// Compiles the first picture's shaders in the background, so the page still answers and says that
// it is starting, and waits for the first patches of ground. The rest is compiled in flight, but
// only once a frame is drawn: the last few small shaders are made in it and would wait behind it.
async function prepare(): Promise<void>
{
    const start = performance.now();
    copyShip(ship, pose);
    placeShip(0);
    updateTraffic(clock.play);
    do
    {
        await prepareFrame(() => { drawScene(0); });
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    while (!groundShown() && performance.now() - start < groundWait);
    drawScene(0);
    startWarmUp();
    if (features.scannedSoil) {loadSoil().catch(console.error);}
    if (status) {status.textContent = "";}
}
await prepare();

/** The checks' module once one was asked for. */
let checks: typeof Checks | null = null;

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
    time: () => clock.play,
    menu: pause.state,
    prompts: () => promptList?.shown() ?? [],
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
        for (let i = 0; i < count; i++) {simulate({ ...idle, ...input }, clock.play - accumulator);}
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
    setSites,
    sites: siteStats,
    nightLights: lightStats,
    roads: coverStats,
    scatter: scatterStats,
    setScatter,
    industry: industryStats,
    setIndustry,
    places: (within, kinds) => listPlaces(ship.position, within, kinds),
    goToPlace,
    households: listHouseholds,
    pads: () => listPads(ship.position),
    deliveries,
    placeShown: () => places,
    groundMap: groundMapState,
    setGroundMap,
    menuMap: menuMap.state,
    speedLimit,
    target: () => ({ name: targetBody().name, ...targetRange(ship.position) }),
    setTarget,
    setHud,
    setLook: wearLook,
    hudState,
    resetHudState,
    setResolution,
    shipDesigns: shipDesignNames,
    setShipDesign,
    cloudPose,
    cloudViews: Object.keys(cloudPoses) as CloudPoseName[],
    setCloudDebug,
    finish: finishFrame,
    nextTask,
    press: action => { act(action); },
    lock: () =>
    {
        const route = lockedRoute();
        if (!route) {return null;}
        sampleMotion(route, clock.play - accumulator, lockMotion);
        const { x, y, z } = ship.position;
        const range = Math.hypot(lockMotion.position.x - x, lockMotion.position.y - y, lockMotion.position.z - z);
        return { id: route.id, kind: route.kind, state: followState(), position: lockMotion.position.clone(), range, error: stationError(), drift: stationDrift(), relative: lockMotion.velocity.distanceTo(ship.velocity) };
    },
    onFoot: { state: () => onFootState(ship), door: () => { act("door"); }, steer: steerWalk },
    setVitals,
    combat: { weapons: () => ({ ...weapons(), down: isDown() }), volley: count => { volley(ship, count); }, blasts: count => { blasts(ship, count, clock.play - accumulator); }, fight: (crews, distance) => { startFight(ship, crews, clock.play - accumulator, distance); }, opponents: opponentsNow },
    setPictureSize,
    checks: {
        start: async name =>
        {
            checks ??= await import("./checks/check.ts");
            if (!window.farfall) {throw new Error("The game hasn't started.");}
            return checks.startCheck(window.farfall, name);
        },
        state: () => checks?.checkState() ?? null,
        stop: () => { checks?.stopCheck(); },
    },
};
requestAnimationFrame(frame);
