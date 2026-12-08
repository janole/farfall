import { Color, PerspectiveCamera, Scene, WebGPURenderer } from "three/webgpu";

import { color } from "./palette.ts";

// The one place that talks to the GPU. three.js's WebGPURenderer draws with WebGPU where the
// browser has it and falls back to WebGL 2 where it doesn't; `?renderer=webgl` forces the
// fallback, so both paths can be compared on one machine.

const view = document.querySelector("canvas");
if (!view) {throw new Error("Farfall needs its <canvas> in the page.");}
/** The page's game canvas; it fills the window. */
export const canvas: HTMLCanvasElement = view;

/** Which GPU API draws the frame. */
export type Backend = "webgpu" | "webgl";

const forceWebGL = new URLSearchParams(location.search).get("renderer") === "webgl";
const renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL, powerPreference: "high-performance" });

/** The scene everything is added to. */
export const scene = new Scene();
scene.background = new Color(color("space"));

/** The camera the frame is drawn from. */
export const camera = new PerspectiveCamera(60, 1, 0.1, 10_000);

// Above two device pixels per CSS pixel the extra fill cost buys nothing visible.
const maxPixelRatio = 2;

function resize(): void
{
    renderer.setPixelRatio(Math.min(devicePixelRatio, maxPixelRatio));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
}

/** Starts the GPU backend and reports which one it got; nothing can be drawn before this resolves. */
export async function startRenderer(): Promise<Backend>
{
    await renderer.init();
    resize();
    window.addEventListener("resize", resize);
    return "isWebGPUBackend" in renderer.backend ? "webgpu" : "webgl";
}

/** Draws the scene. */
export function render(): void
{
    renderer.render(scene, camera);
}
