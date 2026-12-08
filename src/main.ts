import type { SceneClock } from "./clock.ts";
import { advanceClock, setClock } from "./clock.ts";
import { placeBodies, toScene } from "./origin.ts";
import type { Backend } from "./renderer.ts";
import { canvas, depthReversed, render, startRenderer, toScreen } from "./renderer.ts";
import type { View } from "./test-scene.ts";
import { altitudes, currentView, nearMarkerPosition, setView } from "./test-scene.ts";
import type { WorldVec } from "./world.ts";

// The world-frame test scene with debug keys: 1-5 jump between the ground and 2,000 km up, the
// arrow keys turn the camera. The flight model replaces the keys.

/** What the checks in tools/ may touch; nothing else reads it. */
interface CheckHandle {
    canvas: HTMLCanvasElement;
    backend: Backend;
    depthReversed: boolean;
    draw: () => void;
    setClock: (time: Partial<SceneClock>) => void;
    setView: (view: Partial<View>) => void;
    nearMarker: () => WorldVec;
    screenOf: (position: WorldVec) => { x: number; y: number };
}

declare global
{
    interface Window {
        farfall?: CheckHandle;
    }
}

// Radians per second while an arrow key is held.
const turnRate = 0.5;
const held = new Set<string>();

window.addEventListener("keydown", event =>
{
    const preset = /^Digit([1-5])$/.exec(event.code)?.[1];
    if (preset) {setView({ altitude: altitudes[Number(preset) - 1] });}
    else if (event.code.startsWith("Arrow")) {held.add(event.code); event.preventDefault();}
});
window.addEventListener("keyup", event => held.delete(event.code));
window.addEventListener("blur", () => { held.clear(); });

function turn(dt: number): void
{
    const step = turnRate * dt;
    const { yaw, pitch } = currentView();
    const right = Number(held.has("ArrowRight")) - Number(held.has("ArrowLeft"));
    const upward = Number(held.has("ArrowUp")) - Number(held.has("ArrowDown"));
    if (right || upward) {setView({ yaw: yaw - right * step, pitch: pitch + upward * step });}
}

const backend = await startRenderer();
const status = document.querySelector("#status");
const backendName = backend === "webgpu" ? "WebGPU" : "WebGL 2";
const depthName = depthReversed() ? "reversed depth" : "standard depth";

function formatAltitude(metres: number): string
{
    return metres < 1000 ? `${metres.toFixed(0)} m` : `${(metres / 1000).toLocaleString("en")} km`;
}

function draw(): void
{
    placeBodies();
    render();
    if (status) {status.textContent = `Altitude ${formatAltitude(currentView().altitude)} · ${backendName} · ${depthName} · 1–5 height, arrows look`;}
}

let previous: number | null = null;

function frame(now: number): void
{
    // A background tab can hand back seconds at once; motion shouldn't leap.
    const dt = Math.min((now - (previous ?? now)) / 1000, 0.1);
    previous = now;
    advanceClock(dt);
    turn(dt);
    draw();
    requestAnimationFrame(frame);
}

window.farfall = { canvas, backend, depthReversed: depthReversed(), draw, setClock, setView, nearMarker: nearMarkerPosition, screenOf: position => toScreen(toScene(position)) };
requestAnimationFrame(frame);
