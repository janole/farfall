import { attribute, cameraProjectionMatrix, cameraViewMatrix, cameraWorldMatrix, clamp, dot, exp, float, Fn, max, mix, normalView, positionViewDirection, smoothstep, uniform, varying, vec3, vec4 } from "three/tsl";
import type { Matrix4 } from "three/webgpu";
import { AdditiveBlending, BoxGeometry, BufferAttribute, Color, CustomBlending, DoubleSide, DynamicDrawUsage, IcosahedronGeometry, InstancedBufferAttribute, InstancedBufferGeometry, InstancedMesh, Mesh, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, PointLight } from "three/webgpu";

import type { Role } from "../palette.ts";
import { color } from "../palette.ts";
import { valueNoise } from "../pixel-noise.ts";
import { scene } from "../renderer.ts";
import { trafficFinish } from "../ship-light.ts";
import { additive, corner, pixelRatio, streak } from "../streaks.ts";
import { ready } from "../warm-up.ts";

// What a fight is drawn with: four meshes, each a single draw however much is going on, and one
// light. Glowing streaks are shots, beams and sparks; puffs that face the camera are fire, smoke,
// glows and shock rings; bubbles are shields lit up where they were hit; chunks are debris and the
// missiles themselves. src/combat/effects.ts fills them afresh each frame with places relative to the
// camera. Whatever has no room left is not drawn.

/** A mesh filled afresh each frame. */
interface Batch {
    /** Empties it. */
    begin: () => void;
    /** Shows what was put in since. */
    end: () => void;
}

/** Colours by role, made once. */
const colours = new Map<Role, Color>();

/** A role's colour as light. */
export function lightOf(role: Role): Color
{
    const known = colours.get(role);
    if (known) {return known;}
    const made = new Color(color(role));
    colours.set(role, made);
    return made;
}

interface Point {
    x: number;
    y: number;
    z: number;
}

/** Quads drawn once per item, each item with a few vec4s of its own. */
function quadBatch(names: readonly string[], room: number, corners: readonly number[]): { geometry: InstancedBufferGeometry; put: (values: readonly number[]) => void; count: () => number } & Batch
{
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute("corner", new BufferAttribute(new Float32Array(corners), 2));
    geometry.setIndex([0, 2, 1, 1, 2, 3]);
    const attributes = names.map(name =>
    {
        const made = new InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(DynamicDrawUsage);
        geometry.setAttribute(name, made);
        return made;
    });
    let count = 0;
    geometry.instanceCount = 0;
    return {
        geometry,
        count: () => count,
        begin: () => { count = 0; },
        put: values =>
        {
            if (count >= room) {return;}
            attributes.forEach(({ array }, i) => { for (let k = 0; k < 4; k++) {array[count * 4 + k] = values[i * 4 + k] ?? 0;} });
            count++;
        },
        end: () =>
        {
            geometry.instanceCount = count;
            for (const each of attributes)
            {
                each.clearUpdateRanges();
                each.addUpdateRange(0, count * 4);
                each.needsUpdate = count > 0;
            }
        },
    };
}

/** Shows a mesh once its shader is there and there is something to draw. */
function show(mesh: Mesh, count: number): void
{
    mesh.visible = ready(mesh) && count > 0;
}

const streakRoom = 1200;
const streakBatch = quadBatch(["head", "tail", "light"], streakRoom, [0, -1, 0, 1, 1, -1, 1, 1]);
const [head, tail, light] = [attribute<"vec4">("head", "vec4"), attribute<"vec4">("tail", "vec4"), attribute<"vec4">("light", "vec4")];
const band = streak(head.xyz, tail.xyz, head.w.mul(pixelRatio));
const across = varying(corner.y);
// White hot along the middle, the colour towards the sides.
const heart = across.mul(across).oneMinus();
const glow = varying(light.rgb).mul(heart.pow(1.5)).add(vec3(heart.pow(12)).mul(varying(light.w)));
const streaks = additive(4, band.position, vec4(glow.mul(mix(float(1), varying(tail.w), band.along)), 1));
streaks.geometry = streakBatch.geometry;

/** The streaks. */
export const streakLights = {
    begin: streakBatch.begin,
    /** A streak between two places relative to the camera, `width` CSS pixels wide, with how bright its tail is against its head and how white its middle. */
    put: (from: Point, to: Point, width: number, tint: Color, strength: number, fade = 0, white = 0.5): void =>
    {
        streakBatch.put([from.x, from.y, from.z, width, to.x, to.y, to.z, fade, tint.r * strength, tint.g * strength, tint.b * strength, white * strength]);
    },
    end: (): void =>
    {
        streakBatch.end();
        show(streaks, streakBatch.count());
    },
};

/** What a puff looks like: burning gas that cools to smoke, a soft glow, or a thin ring that spreads. */
export const puffShape = { fire: 0, glow: 1, ring: 2 } as const;

const puffRoom = 1400;
const puffBatch = quadBatch(["place", "look", "paint"], puffRoom, [-1, -1, 1, -1, -1, 1, 1, 1]);
const [place, look, paint] = [attribute<"vec4">("place", "vec4"), attribute<"vec4">("look", "vec4"), attribute<"vec4">("paint", "vec4")];

function puffMaterial(): MeshBasicNodeMaterial
{
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: DoubleSide, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor });
    const [right, up] = [cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz, cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz];
    material.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(place.xyz.add(right.mul(corner.x).add(up.mul(corner.y)).mul(place.w)), 1));
    const [at, lookAt, tint] = [varying(corner), varying(look), varying(paint)];
    const [hot, deep, middle] = [uniform(lightOf("fireHot")), uniform(lightOf("fireDeep")), uniform(lightOf("fire"))];
    material.colorNode = Fn(() =>
    {
        const [shape, heat, dense, seed] = [lookAt.x, lookAt.y, lookAt.z, lookAt.w];
        const away = at.length().toVar();
        const edge = smoothstep(1, 0.8, away);
        const flow = vec3(at.mul(1.6), seed.mul(37).add(heat.mul(1.5))).add(20);
        const ragged = valueNoise(flow, 1024).value.mul(0.33).add(valueNoise(flow.mul(2.9), 1024).value.mul(0.17)).add(0.5).toVar();
        // Fire: brightest in the middle and where the noise is high, cooling to smoke from the rim in.
        const cover = smoothstep(0.05, 0.65, away.oneMinus().add(ragged.sub(0.5).mul(0.9))).mul(edge).mul(dense);
        const burning = clamp(heat.mul(1.5).add(ragged.sub(0.5).mul(1.1)).sub(away.mul(0.55)), 0, 1).toVar();
        const flame = mix(mix(deep, middle, smoothstep(0.05, 0.4, burning)), hot, smoothstep(0.45, 1, burning)).mul(burning.pow(1.5)).mul(2.8);
        const shade = tint.rgb.mul(ragged.mul(0.6).add(0.5)).mul(burning.oneMinus());
        const fire = vec4(flame.add(shade).mul(cover), cover.mul(mix(float(1), float(0.35), burning)));
        const soft = exp(away.mul(away).mul(-7)).sub(exp(-7)).mul(edge);
        const shine = vec4(tint.rgb.mul(soft.mul(dense)), 0);
        const rim = smoothstep(0.78, 0.97, away).pow(2).mul(smoothstep(1, 0.975, away)).mul(ragged.mul(0.7).add(0.5));
        const ring = vec4(tint.rgb.mul(rim.mul(dense)), 0);
        return shape.lessThan(0.5).select(fire, shape.lessThan(1.5).select(shine, ring));
    })();
    return material;
}

const puffMesh = Object.assign(new Mesh(puffBatch.geometry, puffMaterial()), { frustumCulled: false, renderOrder: 5 });

/** The puffs. */
export const puffs = {
    begin: puffBatch.begin,
    /** A puff of a radius in metres round a place relative to the camera: its heat for fire, how dense or bright it is, a seed for its shape and its colour, which for fire is the smoke's. */
    put: (at: Point, radius: number, shape: number, heat: number, dense: number, seed: number, tint: Color): void =>
    {
        // One that the camera flies through would fill the whole picture.
        const distance = Math.hypot(at.x, at.y, at.z);
        const clear = Math.min(1, distance / (2.5 * radius)) ** 2;
        // Fire is drawn nearer and as much smaller, so the ground doesn't cut its flat picture off in a line.
        const nearer = shape === puffShape.fire ? 1 - Math.min(0.6, radius / Math.max(distance, 0.1)) : 1;
        puffBatch.put([at.x * nearer, at.y * nearer, at.z * nearer, radius * nearer, shape, heat, dense * clear, seed, tint.r, tint.g, tint.b, 0]);
    },
    end: (): void =>
    {
        puffBatch.end();
        show(puffMesh, puffBatch.count());
    },
};

/** Meshes placed by a matrix each. */
function instances(geometry: InstancedMesh["geometry"], material: InstancedMesh["material"], room: number, order: number): InstancedMesh
{
    const mesh = Object.assign(new InstancedMesh(geometry, material, room), { frustumCulled: false, renderOrder: order });
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.count = 0;
    return mesh;
}

const bubbleRoom = 12;
const touches = new InstancedBufferAttribute(new Float32Array(bubbleRoom * 4), 4).setUsage(DynamicDrawUsage);

function bubbleMaterial(): MeshBasicNodeMaterial
{
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: AdditiveBlending, side: DoubleSide });
    const touch = varying(attribute<"vec4">("touch", "vec4"));
    const where = varying(attribute<"vec3">("way", "vec3"));
    const tint = uniform(lightOf("shieldLight"));
    material.colorNode = Fn(() =>
    {
        const age = touch.w;
        const strength = touch.xyz.length().toVar();
        // How far round the bubble from the hit, 0 there and 1 opposite it.
        const round = dot(where, touch.xyz.div(strength)).oneMinus().mul(0.5).sqrt().toVar();
        const rim = max(float(1).sub(dot(normalView, positionViewDirection).abs()), 0).pow(2.5);
        const spot = exp(round.mul(round).mul(-26)).mul(1.6);
        const wave = exp(round.sub(age.mul(1.1)).mul(13).pow(2).negate()).mul(0.9);
        // The light is a little uneven.
        const weave = valueNoise(where.mul(9).add(vec3(20, 20, age.mul(2).add(20))), 1024).value.mul(0.4).add(0.9);
        const fade = age.oneMinus().max(0).pow(1.6);
        const lit = spot.add(wave).mul(weave).add(rim.mul(exp(round.mul(-2.2)))).mul(fade).mul(strength);
        return vec4(mix(tint, vec3(1), smoothstep(0.8, 2.2, lit)).mul(lit.mul(1.5)), 1);
    })();
    return material;
}

function bubbleShape(): IcosahedronGeometry
{
    const geometry = new IcosahedronGeometry(1, 7);
    geometry.setAttribute("way", geometry.getAttribute("position").clone());
    geometry.setAttribute("touch", touches);
    return geometry;
}

const bubbles = instances(bubbleShape(), bubbleMaterial(), bubbleRoom, 6);

/** The shields that light up. */
export const shields = {
    begin: (): void => { bubbles.count = 0; },
    /** A bubble by its matrix, the way to where it was hit in its own frame, as long as the light is strong, and how much of its time is over, from 0 to 1. */
    put: (matrix: Matrix4, touch: Point, age: number): void =>
    {
        if (bubbles.count >= bubbleRoom) {return;}
        touches.setXYZW(bubbles.count, touch.x, touch.y, touch.z, age);
        bubbles.setMatrixAt(bubbles.count++, matrix);
    },
    end: (): void =>
    {
        touches.needsUpdate = true;
        bubbles.instanceMatrix.needsUpdate = true;
        show(bubbles, bubbles.count);
    },
};

/** A block with its corners knocked about, so no debris looks like a box. */
function chunkShape(): BoxGeometry
{
    const geometry = new BoxGeometry(1, 1, 1);
    const at = geometry.getAttribute("position");
    for (let i = 0; i < at.count; i++)
    {
        const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
        // The same for every face that shares the corner.
        const n = Math.sign(x) + 2 * Math.sign(y) + 4 * Math.sign(z);
        at.setXYZ(i, x * (1 + 0.35 * Math.sin(n * 2.1)), y * (1 + 0.35 * Math.sin(n * 3.7 + 1)), z * (1 + 0.35 * Math.sin(n * 5.3 + 2)));
    }
    geometry.computeVertexNormals();
    return geometry;
}

const chunkRoom = 220;
const chunkMesh = instances(chunkShape(), trafficFinish(0.55, 0.6), chunkRoom, 0);
for (let i = 0; i < chunkRoom; i++) {chunkMesh.setColorAt(i, lightOf("shipMetal"));}
chunkMesh.instanceColor?.setUsage(DynamicDrawUsage);

/** Debris and missiles. */
export const chunks = {
    begin: (): void => { chunkMesh.count = 0; },
    put: (matrix: Matrix4, tint: Color): void =>
    {
        if (chunkMesh.count >= chunkRoom) {return;}
        chunkMesh.setColorAt(chunkMesh.count, tint);
        chunkMesh.setMatrixAt(chunkMesh.count++, matrix);
    },
    end: (): void =>
    {
        chunkMesh.instanceMatrix.needsUpdate = true;
        if (chunkMesh.instanceColor) {chunkMesh.instanceColor.needsUpdate = true;}
        show(chunkMesh, chunkMesh.count);
    },
};

// In the scene from the start, as another light would have every material compiled anew.
const flash = new PointLight(color("fire"), 0, 0, 2);

/** The light of the brightest explosion, at a place relative to the camera; how strong is what it gives a metre away. */
export function lightUp(at: Point, strength: number): void
{
    flash.position.set(at.x, at.y, at.z);
    flash.intensity = strength;
}

/** Puts what a fight is drawn with into the scene, so its shaders are compiled before the first shot. */
export function startEffectLook(): void
{
    const meshes = [streaks, puffMesh, bubbles, chunkMesh];
    for (const mesh of meshes)
    {
        mesh.visible = false;
        ready(mesh, undefined, "soon");
    }
    scene.add(...meshes, flash);
}

