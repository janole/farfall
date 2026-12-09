import type { Frustum } from "three/webgpu";
import { Color, Matrix4, PerspectiveCamera, Scene, Vector3, WebGPURenderer } from "three/webgpu";

import { color } from "./palette.ts";

// The one place that talks to the GPU. three.js's WebGPURenderer draws with WebGPU where the
// browser has it and falls back to WebGL 2 where it doesn't; `?renderer=webgl` forces the
// fallback, so both paths can be compared on one machine.
//
// Depth: one frame holds a ship a couple of metres away and planets millions of kilometres off, so
// the near plane is 1 m and the far plane, at ten billion kilometres beyond the sun and the stars,
// is as good as infinite. A reversed depth buffer (a 32-bit float depth target, 1 at the near plane
// falling towards 0 as near / distance) keeps about the same relative precision at every distance,
// which is enough for that range on both backends. On WebGL 2 it needs EXT_clip_control; without it
// three.js falls back to an ordinary depth buffer and warns.

const view = document.querySelector("canvas");
if (!view) {throw new Error("Farfall needs its <canvas> in the page.");}
/** The page's game canvas; it fills the window. */
export const canvas: HTMLCanvasElement = view;

/** Which GPU API draws the frame. */
export type Backend = "webgpu" | "webgl";

const forceWebGL = new URLSearchParams(location.search).get("renderer") === "webgl";
const renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL, powerPreference: "high-performance", reversedDepthBuffer: true });

/** The scene everything is added to. */
export const scene = new Scene();
scene.background = new Color(color("space"));

/** The camera the frame is drawn from. It stays at the scene's origin and only rotates. */
export const camera = new PerspectiveCamera(60, 1, 1, 1e13);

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

/** Whether the depth buffer really is reversed; WebGL 2 without EXT_clip_control can't do it. */
export function depthReversed(): boolean
{
    return renderer.reversedDepthBuffer;
}

/** Where a scene position lands on the canvas, in device pixels from the top left. */
export function toScreen(position: Vector3): { x: number; y: number }
{
    camera.updateMatrixWorld();
    const ndc = position.clone().project(camera);
    return { x: (ndc.x + 1) / 2 * canvas.width, y: (1 - ndc.y) / 2 * canvas.height };
}

const inView = new Vector3();

/** Where a scene position is seen from the camera: from -1 to 1 across the canvas (y up) when it is ahead, or only its direction on the screen when it is behind. */
export function viewBearing(position: Vector3): { x: number; y: number; ahead: boolean }
{
    camera.updateMatrixWorld();
    inView.copy(position).applyMatrix4(camera.matrixWorldInverse);
    if (inView.z >= 0) {return { x: inView.x, y: inView.y, ahead: false };}
    inView.applyMatrix4(camera.projectionMatrix);
    return { x: inView.x, y: inView.y, ahead: true };
}

const viewProjection = new Matrix4();

/** The camera's view volume in scene space, written into target. */
export function viewFrustum(target: Frustum): Frustum
{
    camera.updateMatrixWorld();
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    return target.setFromProjectionMatrix(viewProjection, camera.coordinateSystem, camera.reversedDepth);
}

const syncPixel = new Uint8Array(4);

/**
 * Waits until the GPU has finished what was drawn, so a check can time a frame's GPU work: WebGPU
 * reports its queue done, WebGL 2 blocks on reading back one pixel.
 */
export async function finishFrame(): Promise<void>
{
    const backend = renderer.backend as unknown as { device?: { queue: { onSubmittedWorkDone: () => Promise<void> } }; gl?: WebGL2RenderingContext };
    if (backend.device) {await backend.device.queue.onSubmittedWorkDone();}
    else if (backend.gl)
    {
        // From the canvas, whatever three.js has bound, and put back as it was.
        const gl = backend.gl;
        const bound = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPixel);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, bound);
    }
}

/** Draws the scene. */
export function render(): void
{
    renderer.render(scene, camera);
}
