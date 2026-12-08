import type { Object3D } from "three/webgpu";
import { BoxGeometry, BufferAttribute, BufferGeometry, DirectionalLight, HemisphereLight, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Points, PointsMaterial, Quaternion, Vector3 } from "three/webgpu";

import { color } from "./palette.ts";
import { makePlanet, planetRadius } from "./planet.ts";
import { scene } from "./renderer.ts";
import type { WorldVec } from "./world.ts";
import { addBody, worldVec } from "./world.ts";

// What there is to fly over until the quadtree planet lands: the planet as a plain sphere, a field
// of rock pillars within 20 km of the north pole to judge speed and height by near the ground, and
// marker boxes half sunk into the ground 2 km, 50 km and 500 km from the pole, big enough to aim
// at from orbit. Stars and the sun are fixed to the camera.

// A cheap deterministic hash to [0, 1), so the stars and rocks sit in the same place on every machine.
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

function add(object: Object3D, position: WorldVec): void
{
    scene.add(object);
    addBody(object, position);
}

// The point on the ground a surface distance from the north pole at a bearing, relative to the
// pole, and the rotation that stands an object upright there.
function groundSpot(distance: number, bearing: number, position: Vector3, upright: Quaternion): void
{
    const angle = distance / planetRadius;
    const ring = planetRadius * Math.sin(angle);
    position.set(ring * Math.sin(bearing), planetRadius * (Math.cos(angle) - 1), -ring * Math.cos(bearing));
    upright.setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(position.x, position.y + planetRadius, position.z).normalize());
}

// Pillars of rock scattered evenly over a disc around the pole, as one instanced mesh placed at
// the pole; 20 km from its centre a 32-bit float still holds a millimetre.
function makeRocks(count: number, radius: number): InstancedMesh
{
    const rocks = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: color("rock"), flatShading: true, roughness: 1 }), count);
    const [position, upright, scale, lift, matrix] = [new Vector3(), new Quaternion(), new Vector3(), new Vector3(), new Matrix4()];
    for (let i = 0; i < count; i++)
    {
        groundSpot(radius * Math.sqrt(hash(i * 4 + 7000)), 2 * Math.PI * hash(i * 4 + 7001), position, upright);
        const width = 4 + 16 * hash(i * 4 + 7002);
        const height = width * (1 + 3 * hash(i * 4 + 7003));
        scale.set(width, height, width);
        position.add(lift.set(0, height / 2, 0).applyQuaternion(upright));
        rocks.setMatrixAt(i, matrix.compose(position, upright, scale));
    }
    return rocks;
}

const pole = worldVec(0, planetRadius, 0);
const markerMaterial = new MeshBasicMaterial({ color: color("marker") });

add(makePlanet(), worldVec(0, 0, 0));
add(makeRocks(4000, 20_000), pole);
for (const [distance, size] of [[2000, 200], [50_000, 5000], [500_000, 50_000]] as const)
{
    const probe = new Mesh(new BoxGeometry(size, size, size), markerMaterial);
    const spot = new Vector3();
    groundSpot(distance, 0, spot, probe.quaternion);
    add(probe, worldVec(spot.x, spot.y + planetRadius, spot.z));
}

const sun = new DirectionalLight(color("sunlight"), 3);
sun.position.set(0.4, 0.8, 0.45);
scene.add(makeStars(3000, 5_000_000), sun, new HemisphereLight(color("spaceFill"), color("space"), 0.6));
