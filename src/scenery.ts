import { BufferAttribute, BufferGeometry, Points, PointsMaterial } from "three/webgpu";

import { color } from "./palette.ts";
import { scene } from "./renderer.ts";

// The stars. The sun and the atmosphere are in src/sky.ts.

// A cheap deterministic hash to [0, 1), so the stars sit in the same place on every machine.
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

scene.add(makeStars(starPositions));
