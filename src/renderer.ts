import { Fn, outputStruct, property } from "three/tsl";
import type { BufferAttribute, Camera, ComputeNode, Frustum, Material, Mesh, Node, Object3D } from "three/webgpu";
import { Color, DepthTexture, FloatType, Group, HalfFloatType, Matrix4, NodeMaterial, PerspectiveCamera, QuadMesh, RenderPipeline, RenderTarget, Scene, Vector3, WebGPURenderer } from "three/webgpu";

import type { FullPicture } from "./auto-resolution.ts";
import { createAutoResolution } from "./auto-resolution.ts";
import { color } from "./palette.ts";
import type { Pixels } from "./preferences.ts";

// The one place that talks to the GPU. three.js's WebGPURenderer draws with WebGPU where the
// browser has it and falls back to WebGL 2 where it doesn't; `?renderer=webgl` forces the
// fallback, so both paths can be compared on one machine.
//
// Depth: one frame holds a ship a couple of metres away and planets millions of kilometres off, so
// the near plane is 1 m (0.1 m on foot) and the far plane, at ten billion kilometres beyond the sun and the stars,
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

renderer.shadowMap.enabled = true;

/** The scene everything is added to. */
export const scene = new Scene();
scene.background = new Color(color("space"));

/** The camera the frame is drawn from. It stays at the scene's origin and only rotates. */
export const camera = new PerspectiveCamera(60, 1, 1, 1e13);

/** What the camera sees through: its vertical angle in degrees and the nearest it shows, in metres. */
export interface Lens {
    fov: number;
    near: number;
}

/** The lens in flight. */
export const flightLens: Lens = { fov: camera.fov, near: camera.near };

/** Changes the camera's lens. */
export function setLens({ fov, near }: Lens): void
{
    if (camera.fov === fov && camera.near === near) {return;}
    Object.assign(camera, { fov, near });
    camera.updateProjectionMatrix();
}

// Above two device pixels per CSS pixel the extra fill cost buys nothing visible.
const maxPixelRatio = 2;
let chosen: Pixels = "auto";

/** The picture's size in CSS pixels. */
export interface PictureSize {
    width: number;
    height: number;
}

let fixedSize: PictureSize | null = null;

/** Gives the picture a size of its own, at one device pixel per CSS pixel, or lets it fill the window again with null; wipes the canvas. For the checks. */
export function setPictureSize(size: PictureSize | null): void
{
    fixedSize = size;
    canvas.style.width = size ? `${String(size.width)}px` : "";
    canvas.style.height = size ? `${String(size.height)}px` : "";
    resize();
}

function pictureSize(): PictureSize
{
    return fixedSize ?? { width: innerWidth, height: innerHeight };
}

function fullPicture(): FullPicture
{
    return { width: innerWidth, height: innerHeight, ratio: Math.min(devicePixelRatio, maxPixelRatio) };
}

const auto = createAutoResolution(fullPicture());

/** How many device pixels the frame has per CSS pixel. */
export function framePixelRatio(): number
{
    if (fixedSize) {return 1;}
    if (chosen === "auto") {return auto.ratio();}
    return Math.min(devicePixelRatio, chosen === "full" ? maxPixelRatio : chosen, maxPixelRatio);
}

/** The picture's resolution as it was set. */
export function resolution(): Pixels
{
    return chosen;
}

/** Sets the picture's resolution; wipes the canvas, so draw a frame after it. */
export function setResolution(next: Pixels): void
{
    chosen = next;
    auto.rest();
    resize();
}

/** Tells the resolution set to "auto" how long the last frame took, in milliseconds, or null after a break. To be called before a frame is drawn, as it may wipe the canvas. */
export function paceResolution(ms: number | null): void
{
    if (ms === null || fixedSize || chosen !== "auto") {auto.rest();}
    else if (auto.frame(ms)) {resize();}
}

function resize(): void
{
    auto.fit(fullPicture());
    renderer.setPixelRatio(framePixelRatio());
    const { width, height } = pictureSize();
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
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

/** How far from the picture's centre a direction is seen, in CSS pixels per unit of the tangent of its angle from the view's. */
export function focalLength(): number
{
    return pictureSize().height / 2 / Math.tan(camera.getEffectiveFOV() * Math.PI / 360);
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

/**
 * A target the size of the canvas for drawing the scene into, with its depth as a texture and the
 * canvas's anti-aliasing; colours stay linear in it.
 */
export function makeSceneTarget(): RenderTarget
{
    const depthTexture = new DepthTexture(1, 1);
    // As three.js's own passes do: a reversed depth buffer is a 32-bit float one.
    if (renderer.reversedDepthBuffer) {depthTexture.type = FloatType;}
    return new RenderTarget(1, 1, { type: HalfFloatType, samples: renderer.samples, depthTexture });
}

/** What the frame being prepared would have drawn: whether the scene, and the quads with the target of each. */
let preparing: { scene: RenderTarget | null; quads: [QuadMesh, RenderTarget][] } | null = null;
let compiling: Promise<void> = Promise.resolve();

// One call at a time, as three.js keeps what it is compiling for in one place.
function compileNext(begin: () => Promise<void>): Promise<void>
{
    const done = compiling.then(begin);
    compiling = done.catch(() => undefined);
    return done;
}

// Shaders depend on a target's format, not on which target it is.
function compileFor(target: RenderTarget, object: Object3D, from: Camera, lit: Scene | null): Promise<void>
{
    const { depth } = renderer;
    renderer.setRenderTarget(target);
    // Compiling goes by the renderer's depth buffer where drawing goes by the target's, and a
    // pipeline made for the wrong one is made again when drawn.
    renderer.depth = target.depthBuffer;
    // Three.js notes what to compile, and with what, before this returns.
    const done = renderer.compileAsync(object, from, lit);
    renderer.depth = depth;
    renderer.setRenderTarget(null);
    return done;
}

// A quad sets its vertex shader only while it is drawn, and compiled without it, it would be
// compiled again when drawn. So it is read there and stays set.
function keepVertexShader(quad: QuadMesh): void
{
    const material = quad.material as NodeMaterial;
    let { vertexNode } = material;
    quad.render({ render: () => { ({ vertexNode } = material); } } as unknown as WebGPURenderer);
    material.vertexNode = vertexNode;
}

/** Compiles the shaders of a frame in the background: `draw` draws it as usual, but nothing is drawn. */
export async function prepareFrame(draw: () => void): Promise<void>
{
    const frame: NonNullable<typeof preparing> = { scene: null, quads: [] };
    preparing = frame;
    try {draw();}
    finally {preparing = null;}
    // In one call the driver compiles several at once, so the quads go together by their target's format.
    const byFormat = new Map<string, [[QuadMesh, RenderTarget], ...[QuadMesh, RenderTarget][]]>();
    for (const [quad, target] of frame.quads)
    {
        keepVertexShader(quad);
        const { texture, textures, samples, depthBuffer } = target;
        const format = [texture.format, texture.type, textures.length, samples, depthBuffer].join();
        const others = byFormat.get(format);
        if (others) {others.push([quad, target]);}
        else {byFormat.set(format, [[quad, target]]);}
    }
    const work = [...byFormat.values()].map(quads => compileNext(async () =>
    {
        const [[{ camera: from }, target]] = quads;
        const group = new Group();
        group.add(...quads.map(([quad]) => quad));
        await compileFor(target, group, from, null);
        group.clear();
    }));
    const { scene: target } = frame;
    if (target) {work.push(compileNext(() => compileFor(target, scene, camera, null)));}
    await Promise.all(work);
}

/** Draws the scene into a target. */
export function renderInto(target: RenderTarget): void
{
    if (preparing)
    {
        preparing.scene = target;
        return;
    }
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
}

let compileTarget: RenderTarget | null = null;

/** Compiles the shaders that a mesh of the scene is drawn with in a material, without holding up the frames drawn meanwhile. */
export function compileMesh(mesh: Mesh, material: Material): Promise<void>
{
    const target = compileTarget ??= makeSceneTarget();
    return compileNext(() =>
    {
        const { visible, frustumCulled, material: before } = mesh;
        Object.assign(mesh, { visible: true, frustumCulled: false, material });
        const done = compileFor(target, mesh, camera, scene);
        Object.assign(mesh, { visible, frustumCulled, material: before });
        return done;
    });
}

/** Draws a scene of its own into a target, for what is baked once. */
export function bakeInto(target: RenderTarget, baked: Scene, from: Camera): void
{
    renderer.setRenderTarget(target);
    renderer.render(baked, from);
    renderer.setRenderTarget(null);
}

/** Runs a compute shader over a number of items; WebGPU only. */
export function runCompute(kernel: ComputeNode, items: number): void
{
    if (!preparing) {void renderer.compute(kernel, items);}
}

/** A copy of what the GPU has in a buffer; WebGPU only. */
export function readBuffer(buffer: BufferAttribute): Promise<ArrayBuffer>
{
    return renderer.getArrayBufferAsync(buffer);
}

/** A screen-filling quad that a colour node, or a struct of several, is drawn with. */
export function screenQuad(colour: Node): QuadMesh
{
    const material = new NodeMaterial();
    material.fragmentNode = colour;
    return new QuadMesh(material);
}

/** Draws a screen-filling quad into a target; with `keep`, what the target's scissor leaves out stays as it was. False if the frame is only being prepared. */
export function drawQuad(quad: QuadMesh, target: RenderTarget, keep = false): boolean
{
    if (preparing)
    {
        preparing.quads.push([quad, target]);
        return false;
    }
    renderer.setRenderTarget(target);
    renderer.autoClear = !keep;
    quad.render(renderer);
    renderer.autoClear = true;
    renderer.setRenderTarget(null);
    return true;
}

/** A pass's two outputs: the function gives the first and assigns the second on its way. */
export function twoOutputs(build: (second: Node<"vec4">) => Node<"vec4">): Node
{
    const second = property("vec4");
    // A material only takes the struct itself as its two outputs, not a function that returns one.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- three's nodes are typed apart from their classes.
    return outputStruct(Fn(() => build(second))(), second);
}

/** Something that fills the canvas with a colour node, converted to the display's colours. */
export function makeScreenOutput(colour: Node): { show: (colour: Node) => void; render: () => void }
{
    const pipeline = new RenderPipeline(renderer, colour);
    return {
        show: next =>
        {
            pipeline.outputNode = next;
            pipeline.needsUpdate = true;
        },
        render: () =>
        {
            if (!preparing) {pipeline.render();}
        },
    };
}
