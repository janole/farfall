import type { Object3D } from "three/webgpu";
import { BoxGeometry, BufferAttribute, BufferGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Points, PointsMaterial, Quaternion, Vector3 } from "three/webgpu";

import { color } from "./palette.ts";
import { scene } from "./renderer.ts";
import { groundPoint, home } from "./system.ts";
import type { WorldVec } from "./world.ts";
import { addBody, worldVec } from "./world.ts";

// What there is to fly over besides the planets themselves: a field of rock pillars within 20 km of
// the home planet's north pole to judge speed and height by near the ground, and marker boxes half
// sunk into the ground 2 km, 50 km and 500 km from the pole, big enough to aim at from orbit, and
// the stars. The sun and the atmosphere are in src/sky.ts.

// A cheap deterministic hash to [0, 1), so the stars and rocks sit in the same place on every machine.
function hash(n: number): number
{
    const s = Math.sin(n * 127.1 + 311.7) * 43_758.5453;
    return s - Math.floor(s);
}

// The stars are directions, not places: they sit around the camera at the scene's origin and never
// move, so they are not bodies. They sit beyond the sun, so every body is drawn in front of them. They take no haze: the sky's shell, drawn over them, fades them.
function starField(count: number, radius: number): Float32Array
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
    return positions;
}

/** Every star's scene position, three numbers each; src/space-feel.ts streaks them at cruise speed. */
export const starPositions = starField(3000, 1e12);

function makeStars(positions: Float32Array): Points
{
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(positions, 3));
    return new Points(geometry, new PointsMaterial({ color: color("star"), sizeAttenuation: false, fog: false }));
}

function add(object: Object3D, position: WorldVec): void
{
    scene.add(object);
    addBody(object, position);
}

// The world position of the home planet's ground a surface distance from its north pole at a
// bearing, and the rotation that stands an object upright there.
function groundSpot(distance: number, bearing: number, upright: Quaternion): WorldVec
{
    const angle = distance / home.radius;
    const up = new Vector3(Math.sin(angle) * Math.sin(bearing), Math.cos(angle), -Math.sin(angle) * Math.cos(bearing));
    upright.setFromUnitVectors(new Vector3(0, 1, 0), up);
    const c = home.position;
    const r = home.radius;
    return groundPoint(home, worldVec(c.x + up.x * r, c.y + up.y * r, c.z + up.z * r));
}

// Pillars of rock scattered evenly over a disc around the pole, as one instanced mesh placed at
// the pole; 20 km from its centre a 32-bit float still holds a millimetre. Their feet are sunk a
// little so they stand on slopes too.
function makeRocks(count: number, radius: number): InstancedMesh
{
    const rocks = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: color("rock"), flatShading: true, roughness: 1 }), count);
    const [position, upright, scale, lift, matrix] = [new Vector3(), new Quaternion(), new Vector3(), new Vector3(), new Matrix4()];
    for (let i = 0; i < count; i++)
    {
        const spot = groundSpot(radius * Math.sqrt(hash(i * 4 + 7000)), 2 * Math.PI * hash(i * 4 + 7001), upright);
        position.set(spot.x - pole.x, spot.y - pole.y, spot.z - pole.z);
        const width = 4 + 16 * hash(i * 4 + 7002);
        const height = width * (1 + 3 * hash(i * 4 + 7003));
        scale.set(width, height, width);
        position.add(lift.set(0, height / 2 - width / 2, 0).applyQuaternion(upright));
        rocks.setMatrixAt(i, matrix.compose(position, upright, scale));
    }
    return rocks;
}

const pole = groundSpot(0, 0, new Quaternion());
const markerMaterial = new MeshBasicMaterial({ color: color("marker") });

add(makeRocks(4000, 20_000), pole);
for (const [distance, size] of [[2000, 200], [50_000, 5000], [500_000, 50_000]] as const)
{
    const probe = new Mesh(new BoxGeometry(size, size, size), markerMaterial);
    add(probe, groundSpot(distance, 0, probe.quaternion));
}

scene.add(makeStars(starPositions));
