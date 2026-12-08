import type { Object3D } from "three/webgpu";
import { BoxGeometry, BufferAttribute, BufferGeometry, DirectionalLight, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, Points, PointsMaterial } from "three/webgpu";

import { eye, setEye } from "./origin.ts";
import { color } from "./palette.ts";
import { makePlanet, planetRadius } from "./planet.ts";
import { camera, scene } from "./renderer.ts";
import type { Body, WorldVec } from "./world.ts";
import { addBody, addScaled, worldVec } from "./world.ts";

// A test scene at real scale for the world frame: the planet as a plain sphere, a 10 m box "ship"
// and a 1 m marker 5 m from the camera that follow the camera when it changes height, 1 m markers
// 100 m, 10 km and 1,000 km from the spot the camera stands over, and probe boxes half sunk into
// the ground, whose edge with the ground shows z-fighting if the depth buffer runs out of
// precision. The camera stands over the north pole, so up is +y, north -z and east +x everywhere
// it goes.

/** Where the camera is: its height above the north pole and where it looks, in radians. */
export interface View {
    altitude: number;
    yaw: number;
    pitch: number;
}

/** The heights the debug keys jump between, in metres above the ground. */
export const altitudes = [2, 100, 10_000, 100_000, 2_000_000] as const;

const view: View = { altitude: altitudes[0], yaw: 0, pitch: 0 };

const ground = worldVec(0, planetRadius, 0);
const up = worldVec(0, 1, 0);

// Offsets from the camera, along the fixed local axes.
const shipOffset = worldVec(9, 2, -24);
const nearMarkerOffset = scaleTo(worldVec(-2, -1, -4.5), 5);

function scaleTo(v: WorldVec, length: number): WorldVec
{
    return addScaled(worldVec(0, 0, 0), v, length / Math.hypot(v.x, v.y, v.z));
}

// A cheap deterministic hash to [0, 1), so the stars sit in the same place on every machine.
function hash(n: number): number
{
    const s = Math.sin(n * 127.1 + 311.7) * 43_758.5453;
    return s - Math.floor(s);
}

// The stars are directions, not places: they sit around the camera at the scene's origin and never
// move, so they are not bodies.
function makeStars(count: number, radius: number): Points
{
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++)
    {
        // Uniform on a sphere: an even height and an even angle around it.
        const y = 2 * hash(i * 2) - 1;
        const angle = 2 * Math.PI * hash(i * 2 + 1);
        const ring = Math.sqrt(1 - y * y);
        positions.set([radius * ring * Math.cos(angle), radius * y, radius * ring * Math.sin(angle)], i * 3);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(positions, 3));
    return new Points(geometry, new PointsMaterial({ color: color("star"), sizeAttenuation: false }));
}

const markerMaterial = new MeshBasicMaterial({ color: color("marker") });

function marker(size: number): Mesh
{
    return new Mesh(new BoxGeometry(size, size, size), markerMaterial);
}

function add(object: Object3D, position: WorldVec): Body
{
    scene.add(object);
    return addBody(object, position);
}

// A box of the given size centred on the ground, the given distance north of the pole along the
// surface, standing upright.
function addProbe(distance: number, size: number): void
{
    const angle = distance / planetRadius;
    const probe = marker(size);
    probe.rotation.x = -angle;
    add(probe, worldVec(0, planetRadius * Math.cos(angle), -planetRadius * Math.sin(angle)));
}

add(makePlanet(), worldVec(0, 0, 0));
const ship = add(new Mesh(new BoxGeometry(10, 10, 10), new MeshStandardMaterial({ color: color("ship"), flatShading: true })), worldVec(0, 0, 0));
const nearMarker = add(marker(1), worldVec(0, 0, 0));
for (const distance of [100, 10_000, 1_000_000])
{
    add(marker(1), worldVec(0.1 * distance, planetRadius + 2, -distance));
}
addProbe(2000, 200);
addProbe(50_000, 5000);
addProbe(500_000, 50_000);

const sun = new DirectionalLight(color("sunlight"), 3);
sun.position.set(0.4, 0.8, 0.45);
scene.add(makeStars(3000, 5_000_000), sun, new HemisphereLight(color("spaceFill"), color("space"), 0.6));

/** The current view. */
export function currentView(): Readonly<View>
{
    return view;
}

/** The world position of the 1 m marker 5 m from the camera. */
export function nearMarkerPosition(): WorldVec
{
    return { ...nearMarker.position };
}

/** Moves and turns the camera; fields left out keep their value. A new height brings the ship and the near marker along. */
export function setView(next: Partial<View>): void
{
    Object.assign(view, next);
    view.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, view.pitch));
    if (next.altitude !== undefined) {rise(view.altitude);}
    camera.rotation.set(view.pitch, view.yaw, 0, "YXZ");
}

function rise(altitude: number): void
{
    setEye(addScaled(ground, up, altitude));
    ship.position = addScaled(eye, shipOffset);
    nearMarker.position = addScaled(eye, nearMarkerOffset);
}

rise(view.altitude);
