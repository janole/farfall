import { attribute, luminance, mix, step, texture, uv, varying } from "three/tsl";
import type { BufferGeometry } from "three/webgpu";
import { Color, MathUtils, Vector3 } from "three/webgpu";

import { tone } from "../ground-colour.ts";
import type { Role } from "../palette.ts";
import { color } from "../palette.ts";
import type { TreeForm } from "../stillpine/tree-shape.ts";
import { birch, pine, treeShape } from "../stillpine/tree-shape.ts";
import { barkTexture, sprayTexture } from "../stillpine/tree-textures.ts";
import type { Skin } from "./cards.ts";
import type { LayerLook } from "./look.ts";
import type { PlantShape } from "./plant-look.ts";
import { makePlantLook } from "./plant-look.ts";
import type { TreeKind } from "./trees.ts";
import { treeKinds, trees } from "./trees.ts";

// The trees' shapes and skins. Stillpine's generator grows them all: its own pine and birch, and
// three more kinds given here as forms of the same generator, with needles or broad leaves in a
// colour of their own.

/** A cone of drooping boughs down to the ground. */
const spruce: TreeForm = {
    height: 20,
    radius: 0.22,
    bark: { dark: color("spruceBark"), light: color("spruceBark"), branch: color("spruceBark") },
    turned: () => 0,
    crown: [0.07, 0.05],
    stubs: { count: 4, reach: 1 },
    limbs: { count: 64, spread: 3.4, outline: f => (1 - f) ** 0.85 + 0.03, rise: -0.16, headroom: 1 },
    sprays: { size: 2.1, lift: -0.12, hanging: false },
};

/** A broad round crown on a stout stem. */
const oak: TreeForm = {
    height: 16,
    radius: 0.42,
    bark: { dark: color("oakBark"), light: color("oakBark"), branch: color("oakBark") },
    turned: () => 0,
    crown: [0.2, 0.08],
    stubs: { count: 3, reach: 1 },
    limbs: { count: 52, spread: 5.8, outline: f => Math.sqrt(Math.max(0, 1 - (1.7 * f - 0.6) ** 2 * 0.8)), rise: 0.5, headroom: 0.8 },
    sprays: { size: 3.3, lift: 0.35, hanging: true },
};

/** A flat crown spread over a bare stem. */
const acacia: TreeForm = {
    height: 9,
    radius: 0.24,
    bark: { dark: color("acaciaBark"), light: color("acaciaBark"), branch: color("acaciaBark") },
    turned: () => 0,
    crown: [0.6, 0.06],
    stubs: { count: 3, reach: 1 },
    limbs: { count: 30, spread: 5.6, outline: f => 1 - 0.75 * f, rise: 0.4, headroom: 0.75 },
    sprays: { size: 2.5, lift: 0.12, hanging: false },
};

/** Each kind's form, whether its leaves are broad and its bark a birch's, and its leaves' colour. */
const kinds: Record<TreeKind, { form: TreeForm; broad: boolean; chalky: boolean; leaves: Role }> = {
    pine: { form: pine, broad: false, chalky: false, leaves: "pineLeaves" },
    spruce: { form: spruce, broad: false, chalky: false, leaves: "spruceLeaves" },
    birch: { form: birch, broad: true, chalky: true, leaves: "birchLeaves" },
    oak: { form: oak, broad: true, chalky: false, leaves: "oakLeaves" },
    acacia: { form: acacia, broad: true, chalky: false, leaves: "acaciaLeaves" },
};

/** About the mean brightness of the spray textures, needles and broad leaves, which then only vary a kind's own colour. */
const sprayMean = { needles: 0.096, broad: 0.141 } as const;
/** And the bark textures'. */
const barkMean = 0.6;

// Scales a tree in metres into the unit sphere, its foot `rest` below the middle.
function fitted(meshes: readonly BufferGeometry[]): void
{
    const { rest } = trees;
    const share = 1 - rest * rest;
    let radius = 0;
    for (const mesh of meshes)
    {
        const at = mesh.getAttribute("position");
        for (let n = 0; n < at.count; n++)
        {
            const y = Math.max(0, at.getY(n));
            // The least sphere through the point that keeps the foot where it is.
            radius = Math.max(radius, (Math.sqrt((rest * y) ** 2 + share * (at.getX(n) ** 2 + at.getZ(n) ** 2 + y * y)) - rest * y) / share);
        }
    }
    for (const mesh of meshes) {mesh.scale(1 / radius, 1 / radius, 1 / radius).translate(0, -rest, 0);}
}

/** How dark leaves get in the middle of a crown and at its bottom, and how much lighter all are for it, so that the crown as a whole stays as bright. */
const shades = { inside: 0.55, below: 0.88, lift: 1.08 } as const;

// Darkens leaves and branches towards the crown's middle and its underside, where the leaves round
// them take the light. It is part of the vertex colours, so the cards baked from them have it too.
function shadeCrown(meshes: readonly BufferGeometry[]): void
{
    const [low, high, at] = [new Vector3().setScalar(Infinity), new Vector3().setScalar(-Infinity), new Vector3()];
    for (const mesh of meshes)
    {
        const [position, leaf] = [mesh.getAttribute("position"), mesh.getAttribute("leaf")];
        for (let n = 0; n < position.count; n++)
        {
            if (!leaf.getX(n)) {continue;}
            at.fromBufferAttribute(position, n);
            low.min(at);
            high.max(at);
        }
    }
    const middle = low.clone().add(high).multiplyScalar(0.5);
    const half = high.clone().sub(low).multiplyScalar(0.5);
    for (const mesh of meshes)
    {
        const [position, colour] = [mesh.getAttribute("position"), mesh.getAttribute("color")];
        for (let n = 0; n < position.count; n++)
        {
            at.fromBufferAttribute(position, n);
            // The bare stem stands in what light there is.
            if (at.y < low.y) {continue;}
            at.sub(middle).divide(half);
            const out = MathUtils.lerp(shades.inside, 1, MathUtils.smoothstep(at.length(), 0.2, 0.95));
            const above = MathUtils.lerp(shades.below, 1, MathUtils.smoothstep(at.y, -0.9, 0.5));
            const shade = out * above * shades.lift;
            colour.setXYZ(n, colour.getX(n) * shade, colour.getY(n) * shade, colour.getZ(n) * shade);
        }
    }
}

/** How far up a stem soil and moss colour it, in metres, and how much at its foot. */
const soiled = { height: 0.8, share: 0.85 } as const;

// Takes a stem's foot over into the colour of the ground, so that it grows out of it; the tree is still in metres.
function soilFoot(meshes: readonly BufferGeometry[]): void
{
    const soil = new Color(color("humus"));
    const own = new Color();
    for (const mesh of meshes)
    {
        const [position, colour, leaf] = [mesh.getAttribute("position"), mesh.getAttribute("color"), mesh.getAttribute("leaf")];
        for (let n = 0; n < position.count; n++)
        {
            if (leaf.getX(n)) {continue;}
            own.fromBufferAttribute(colour, n).lerp(soil, soiled.share * Math.exp(-Math.max(0, position.getY(n)) / soiled.height));
            colour.setXYZ(n, own.r, own.g, own.b);
        }
    }
}

/** The trees' look; needs the renderer to have started. */
export function makeTreeLook(): LayerLook
{
    const sprays = { needles: sprayTexture(false), broad: sprayTexture(true) };
    const barks = { rough: barkTexture(false, 256), chalky: barkTexture(true, 256) };
    const shapes = treeKinds.flatMap(([kind, count]) =>
    {
        const { form, broad, chalky, leaves } = kinds[kind];
        const leafColour = tone(leaves);
        const [spray, mean, bark] = [broad ? sprays.broad : sprays.needles, broad ? sprayMean.broad : sprayMean.needles, chalky ? barks.chalky : barks.rough];
        const skin = (): Skin =>
        {
            const leaf = step(0.5, varying(attribute<"float">("leaf", "float"))).toVar();
            const shade = varying(attribute<"vec3">("color", "vec3"));
            const read = texture(spray, uv()).toVar();
            // Beside the leaves the texture is black, so dividing by the cover takes that out.
            const bright = luminance(read.rgb).div(read.a.max(0.05)).div(mean);
            return {
                colour: mix(shade.mul(texture(bark, uv()).r.div(barkMean)), leafColour.mul(shade).mul(bright), leaf),
                cover: mix(1, read.a, leaf),
                leaf,
            };
        };
        return Array.from({ length: count }, (_, n): PlantShape =>
        {
            const seed = 11 + 37 * n;
            const [near, mid, cast] = [treeShape(form, seed, "near"), treeShape(form, seed, "mid"), treeShape(form, seed, "far")];
            soilFoot([near, mid]);
            fitted([near, mid, cast]);
            shadeCrown([near, mid]);
            return { near, mid, cast, skin };
        });
    });
    return makePlantLook({ layer: trees, shapes, wind: { size: 14, bend: 0.025 }, transmission: 0.4, texels: 96, flat: false });
}
