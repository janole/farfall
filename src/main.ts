import { BufferAttribute, BufferGeometry, DirectionalLight, HemisphereLight, IcosahedronGeometry, Mesh, MeshStandardMaterial, Points, PointsMaterial } from "three/webgpu";

import type { SceneClock } from "./clock.ts";
import { advanceClock, clock, setClock } from "./clock.ts";
import { color } from "./palette.ts";
import type { Backend } from "./renderer.ts";
import { camera, canvas, render, scene, startRenderer } from "./renderer.ts";

// Placeholder scene: a faceted planet turning in front of a starfield proves the page, the
// renderer on either backend, the palette and the frame loop. The flight spike replaces it.

/** What the checks in tools/ may touch; nothing else reads it. */
interface CheckHandle {
    canvas: HTMLCanvasElement;
    backend: Backend;
    draw: () => void;
    setClock: (time: Partial<SceneClock>) => void;
}

declare global
{
    interface Window {
        farfall?: CheckHandle;
    }
}

// A cheap deterministic hash to [0, 1), so the stars sit in the same place on every machine.
function hash(n: number): number
{
    const s = Math.sin(n * 127.1 + 311.7) * 43_758.5453;
    return s - Math.floor(s);
}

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

const planet = new Mesh(new IcosahedronGeometry(1, 3), new MeshStandardMaterial({ color: color("planetLand"), flatShading: true, roughness: 1 }));
const sun = new DirectionalLight(color("sunlight"), 3);
sun.position.set(5, 2, 4);
scene.add(makeStars(3000, 5000), planet, sun, new HemisphereLight(color("spaceFill"), color("space"), 0.6));
camera.position.set(0, 0.4, 3.2);
camera.lookAt(0, 0, 0);

function draw(): void
{
    planet.rotation.y = clock.play * 0.05;
    render();
}

const backend = await startRenderer();
const hint = document.querySelector("#renderer");
if (hint) {hint.textContent = backend === "webgpu" ? "WebGPU" : "WebGL 2";}

let previous: number | null = null;

function frame(now: number): void
{
    // A background tab can hand back seconds at once; ambient motion shouldn't leap.
    advanceClock(Math.min((now - (previous ?? now)) / 1000, 0.1));
    previous = now;
    draw();
    requestAnimationFrame(frame);
}

window.farfall = { canvas, backend, draw, setClock };
requestAnimationFrame(frame);
