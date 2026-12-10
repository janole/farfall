import { Matrix4, Quaternion, Vector3 } from "three/webgpu";

import { groundHeight, home, startSunAngle, sunBearing } from "./system.ts";
import type { WorldVec } from "./world.ts";

// Fixed views of the home planet's clouds for comparing looks and the checks: each a spot given as
// latitude and longitude on Home (from its spin axis, longitude 0 through the world's +x), a height,
// and a compass heading and pitch for the camera. The clock and the sun are fixed with them, and
// the clouds' noise and the planet are seeded, so a pose draws the same picture on every load.

/** A fixed cloud view's name. */
export type CloudPoseName = "far" | "distant" | "orbit" | "hundred" | "limb" | "high" | "descent" | "tops" | "inside" | "under" | "ground";

/** Where the sun stands for a cloud view: the game's start (37° from overhead at the pole) or low over the spot. */
export type CloudSun = "37" | "sunset";

interface CloudPose {
    lat: number;
    lon: number;
    /** Metres above the radius, where the cloud layer is measured from, or above the ground. */
    height: number;
    over: "radius" | "ground";
    /** Compass heading, degrees from north towards east, and pitch, degrees up from level. */
    heading: number;
    pitch: number;
}

/** The scene clock every cloud view uses, in seconds; it sets how far the wind has blown the clouds. */
export const cloudClock = 1000;
/** The sun's height above the spot's horizon for the sunset views, in degrees. */
const sunsetElevation = 2;

// Each spot is chosen so its view has something to show; heights over the sea (250 m above the
// radius) keep the camera's place among the clouds (bases from 2.4 km above the radius) exact.
/** The fixed cloud views. */
export const cloudPoses: Record<CloudPoseName, CloudPose> = {
    // The planet as a small disc and as a large one, where the clouds are finer than a pixel.
    far: { lat: 20, lon: 10, height: 30_000_000, over: "radius", heading: 0, pitch: -90 },
    distant: { lat: 20, lon: 10, height: 6_000_000, over: "radius", heading: 0, pitch: -90 },
    // The whole planet: the day side's weather bands, the limb and the night beyond the terminator.
    orbit: { lat: 20, lon: 10, height: 2_000_000, over: "radius", heading: 0, pitch: -90 },
    // Straight down from 100 km: the painted clouds at their finest, a pixel about 80 m of them.
    hundred: { lat: 20, lon: 10, height: 100_000, over: "radius", heading: 0, pitch: -90 },
    // The planet's edge across the screen over broken cloud, so the limb crosses cloud.
    limb: { lat: 20, lon: 10, height: 65_000, over: "radius", heading: 0, pitch: -18 },
    // Broken cloud and a coast under a 40° look, the volume below, the painting it fades into towards the horizon.
    high: { lat: 20, lon: 10, height: 40_000, over: "radius", heading: 0, pitch: -40 },
    // The equator south of a broken deck: heaps below and ahead, towers and the hand-over to the painting beyond.
    descent: { lat: 0, lon: -20, height: 10_000, over: "radius", heading: 180, pitch: -30 },
    // Same spot, just above the heaps' tops: a broken deck below, towers and an overcast bank further off.
    tops: { lat: 0, lon: -20, height: 4800, over: "radius", heading: 180, pitch: -20 },
    // In the top of a sheet over high ground, its edge and the sky showing through.
    inside: { lat: 15, lon: -5, height: 3050, over: "radius", heading: 0, pitch: 0 },
    // Same spot as descent, 1 km above the sea (250 m), looking up at broken cloud.
    under: { lat: 0, lon: -20, height: 1250, over: "radius", heading: 180, pitch: 30 },
    // 60 m over the sea under a broken layer, clouds from overhead to the horizon.
    ground: { lat: 10, lon: 20, height: 60, over: "ground", heading: 0, pitch: 5 },
};

const axis = new Vector3(...home.terrain.axis);
const meridian = new Vector3(1, 0, 0);
const sideways = new Vector3().crossVectors(axis, meridian);

// The spot's up, and its level direction along the view's heading.
function spotFrame(pose: CloudPose): { up: Vector3; east: Vector3; north: Vector3; level: Vector3 }
{
    const [lat, lon] = [pose.lat * Math.PI / 180, pose.lon * Math.PI / 180];
    const up = meridian.clone().multiplyScalar(Math.cos(lat) * Math.cos(lon))
        .addScaledVector(sideways, Math.cos(lat) * Math.sin(lon))
        .addScaledVector(axis, Math.sin(lat));
    const east = new Vector3().crossVectors(axis, up).normalize();
    const north = new Vector3().crossVectors(up, east);
    const heading = pose.heading * Math.PI / 180;
    const level = north.clone().multiplyScalar(Math.cos(heading)).addScaledVector(east, Math.sin(heading));
    return { up, east, north, level };
}

/** A cloud view's world position and the ship's orientation, nose along the view. */
export function cloudPoseFrame(name: CloudPoseName): { position: WorldVec; orientation: Quaternion }
{
    const body = home;
    const pose = cloudPoses[name];
    const { up, east, north, level } = spotFrame(pose);
    const [heading, pitch] = [pose.heading * Math.PI / 180, pose.pitch * Math.PI / 180];
    const forward = level.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(up, Math.sin(pitch));
    const right = east.clone().multiplyScalar(Math.cos(heading)).addScaledVector(north, -Math.sin(heading));
    const cameraUp = new Vector3().crossVectors(right, forward);
    const orientation = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right, cameraUp, forward.negate()));
    const surface = { x: body.position.x + up.x, y: body.position.y + up.y, z: body.position.z + up.z };
    const r = body.radius + pose.height + (pose.over === "ground" ? groundHeight(body, surface) : 0);
    return { position: { x: body.position.x + up.x * r, y: body.position.y + up.y * r, z: body.position.z + up.z * r }, orientation };
}

/**
 * The sun angle (degrees from overhead at Home's north pole) for a cloud view: the game's start, or
 * low over the spot, choosing the sunset of the two that lies nearer the view's heading.
 */
export function cloudSunAngle(name: CloudPoseName, sun: CloudSun): number
{
    if (sun === "37") {return startSunAngle;}
    const { up, level } = spotFrame(cloudPoses[name]);
    // up · bearing(a) = A sin a + B cos a = C cos(a - phase), from sunBearing's form.
    const setting = sunBearing(90);
    const a = up.x * setting.x + up.z * setting.z;
    const b = up.y;
    const c = Math.hypot(a, b);
    const phase = Math.atan2(a, b);
    const spread = Math.acos(Math.min(1, Math.sin(sunsetElevation * Math.PI / 180) / c));
    const facing = (angle: number): number =>
    {
        const s = sunBearing(angle * 180 / Math.PI);
        return s.x * level.x + s.y * level.y + s.z * level.z;
    };
    const [one, other] = [phase + spread, phase - spread];
    const best = facing(one) >= facing(other) ? one : other;
    return ((best * 180 / Math.PI) % 360 + 360) % 360;
}

/** The sun's height above a cloud view's horizon at a sun angle, in degrees. */
export function cloudSunElevation(name: CloudPoseName, angle: number): number
{
    const { up } = spotFrame(cloudPoses[name]);
    const s = sunBearing(angle);
    return Math.asin(up.x * s.x + up.y * s.y + up.z * s.z) * 180 / Math.PI;
}
