import { BufferGeometry, Color, Float32BufferAttribute, Vector3 } from "three/webgpu";

import type { Random } from "./random.ts";
import { createRandom } from "./random.ts";

// Grow wood and foliage together, in one mesh whose `leaf` attribute tells them apart. Detail
// changes only the tessellation and fine forks, never the random stream, branch endpoints or
// broad silhouette. Leaf normals point mostly out of the crown, so it is lit as a mass, and lean a
// little to their own spray's side, so that one spray stands out from the next. From Stillpine; see README.md.

const tau = Math.PI * 2;
const up = new Vector3(0, 1, 0);
/** How much of a spray's own side its leaves' normals keep, against the crown's. */
const ownSide = 0.7;
/** A spray is a square of its own. */
const sprayCorners = 4;

/** How finely a tree is built: everything, without the fine forks, or a post and its leaves for shadows. */
export type TreeDetail = "near" | "mid" | "far";

/** What makes a species: its proportions in metres and shares of its height. */
export interface TreeForm {
    height: number;
    /** The trunk's radius above the root flare. */
    radius: number;
    /** The trunk's colour at the foot and up the stem, and the branches'. */
    bark: { dark: number; light: number; branch: number };
    /** How far the trunk has turned to the light colour, by metres and share of its height up; clamped to 0 to 1. */
    turned: (metres: number, share: number) => number;
    /** Where the live crown starts, and how much that varies. */
    crown: readonly [least: number, range: number];
    /** Dead branches below the crown, and how much their length varies. */
    stubs: { count: number; reach: number };
    limbs: {
        count: number;
        /** The longest limb's length. */
        spread: number;
        /** A limb's share of that by its place in the crown, 0 at the bottom to 1. */
        outline: (place: number) => number;
        /** How much limbs climb per metre out. */
        rise: number;
        /** What of the tree's height above a limb it may climb. */
        headroom: number;
    };
    sprays: {
        /** How wide and long a spray of leaves is. */
        size: number;
        /** How much it climbs per metre out. */
        lift: number;
        /** Whether more hang from the limbs' ends. */
        hanging: boolean;
    };
}

/** Scots pine: a tall bare stem, orange higher up, and a loose crown. */
export const pine: TreeForm = {
    height: 20,
    radius: 0.24,
    bark: { dark: 0x856451, light: 0xcc8050, branch: 0x865538 },
    turned: (_, share) => share * 2 - 0.28,
    crown: [0.49, 0.16],
    stubs: { count: 16, reach: 4.3 },
    limbs: { count: 30, spread: 3.1, outline: f => Math.sqrt(1 - f), rise: 0.4, headroom: 0.7 },
    sprays: { size: 2.1, lift: 0.46, hanging: false },
};

/** Silver birch: a chalky stem, dark at the foot, and hanging twigs. */
export const birch: TreeForm = {
    height: 14,
    radius: 0.15,
    bark: { dark: 0x564738, light: 0xe7e3d8, branch: 0x675342 },
    turned: metres => metres * 0.82,
    crown: [0.22, 0.16],
    stubs: { count: 6, reach: 1 },
    limbs: { count: 30, spread: 3.1, outline: f => Math.sqrt(1 - f), rise: 1.15, headroom: 0.7 },
    sprays: { size: 2.45, lift: 0.75, hanging: true },
};

function radial(angle: number, length: number, rise: number): Vector3
{
    return new Vector3(Math.cos(angle) * length, rise, Math.sin(angle) * length);
}

class Surface
{
    positions: number[] = [];
    colours: number[] = [];
    coords: number[] = [];
    leaves: number[] = [];
    indices: number[] = [];
    seams: [number, number][] = [];

    vertex(p: Vector3, c: Color, u: number, v: number, leaf = 0): void
    {
        this.positions.push(p.x, p.y, p.z);
        this.colours.push(c.r, c.g, c.b);
        this.coords.push(u, v);
        this.leaves.push(leaf);
    }

    geometry(): BufferGeometry
    {
        const g = new BufferGeometry();
        g.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
        g.setAttribute("color", new Float32BufferAttribute(this.colours, 3));
        g.setAttribute("uv", new Float32BufferAttribute(this.coords, 2));
        g.setAttribute("leaf", new Float32BufferAttribute(this.leaves, 1));
        g.setIndex(this.indices);
        g.computeVertexNormals();
        // Smooth across the duplicated UV seam.
        const normal = g.getAttribute("normal");
        for (const [a, b] of this.seams)
        {
            const n = new Vector3().fromBufferAttribute(normal, a).add(new Vector3().fromBufferAttribute(normal, b)).normalize();
            normal.setXYZ(a, n.x, n.y, n.z);
            normal.setXYZ(b, n.x, n.y, n.z);
        }
        this.roundCrown(g);
        return g;
    }

    // Turns the leaves' normals out of the ellipsoid the crown fills, all but a share of their own.
    private roundCrown(g: BufferGeometry): void
    {
        const [position, normal] = [g.getAttribute("position"), g.getAttribute("normal")];
        const [low, high] = [new Vector3().setScalar(Infinity), new Vector3().setScalar(-Infinity)];
        const [p, own, corner] = [new Vector3(), new Vector3(), new Vector3()];
        const leaves = this.leaves.flatMap((leaf, i) => leaf ? [i] : []);
        for (const i of leaves)
        {
            p.fromBufferAttribute(position, i);
            low.min(p);
            high.max(p);
        }
        const middle = low.clone().add(high).multiplyScalar(0.5);
        const half = high.clone().sub(low).multiplyScalar(0.5);
        const outwards = (from: Vector3): Vector3 =>
        {
            from.sub(middle).divide(half).divide(half).normalize();
            from.y += 0.25;
            return from.normalize();
        };
        let side = 0;
        for (const [n, i] of leaves.entries())
        {
            own.fromBufferAttribute(normal, i);
            if (n % sprayCorners === 0)
            {
                // A spray has two sides; the outer one counts, for the whole of it.
                p.setScalar(0);
                for (let c = 0; c < sprayCorners; c++) {p.add(corner.fromBufferAttribute(position, i + c));}
                side = own.dot(outwards(p.divideScalar(sprayCorners))) < 0 ? -ownSide : ownSide;
            }
            outwards(p.fromBufferAttribute(position, i));
            p.addScaledVector(own, side).normalize();
            normal.setXYZ(i, p.x, p.y, p.z);
        }
    }

    // Tapered limbs with the axis chosen perpendicular to the branch.
    limb(start: Vector3, end: Vector3, r: number, tip: number, c: Color, sides: number): void
    {
        const axis = end.clone().sub(start);
        const right = axis.clone().cross(up).normalize();
        const back = right.clone().cross(axis).normalize();
        for (let i = 0; i <= sides; i++)
        {
            const a = i * tau / sides;
            const d = right.clone().multiplyScalar(Math.cos(a)).addScaledVector(back, Math.sin(a));
            const j = this.positions.length / 3;
            this.vertex(start.clone().addScaledVector(d, r), c, i / sides, 0);
            this.vertex(end.clone().addScaledVector(d, tip), c, i / sides, axis.length() / 4);
            if (i < sides) { this.indices.push(j, j + 1, j + 2, j + 2, j + 1, j + 3); }
        }
    }

    spray(base: Vector3, angle: number, width: number, reach: number, rise: number, c: Color): void
    {
        const across = radial(angle + Math.PI / 2, width / 2, 0);
        const top = base.clone().add(radial(angle, reach, rise));
        const j = this.positions.length / 3;
        for (const [p, v] of [[base, 0], [top, 1]] as const)
        {
            this.vertex(p.clone().sub(across), c, 0, v, 1);
            this.vertex(p.clone().add(across), c, 1, v, 1);
        }
        this.indices.push(j, j + 1, j + 2, j + 2, j + 1, j + 3);
    }
}

interface Tree
{
    surface: Surface;
    stem: (y: number) => Vector3;
    form: TreeForm;
    phase: number;
    crown: number;
    detail: TreeDetail;
    random: Random;
}

/** Builds one reusable tree in metres, with its origin on the soil and its roots just under it. */
export function treeShape(form: TreeForm, seed: number, detail: TreeDetail): BufferGeometry
{
    const random = createRandom(seed);
    const { height } = form;
    const surface = new Surface();
    const lean = random() * 0.06;
    const phase = random() * tau;
    const stem = (y: number): Vector3 =>
    {
        const t = Math.max(0, y / height);
        return new Vector3(lean * y * t, y, 0.023 * y * Math.sin(phase + t * 6) * t);
    };
    const crown = form.crown[0] + random() * form.crown[1];
    const tree = { surface, form, stem, phase, crown, detail, random };
    trunk(tree);
    branches(tree);
    return surface.geometry();
}

/** The trunk's sides, and the heights of the rings round its flare, by detail. */
const trunkDetail: Record<TreeDetail, { sides: number; foot: readonly number[]; every: number }> = {
    near: { sides: 24, foot: [-0.46, 0, 0.17, 0.44, 0.78], every: 1 },
    mid: { sides: 6, foot: [-0.46, 0.44], every: 1 },
    far: { sides: 4, foot: [-0.46], every: 4 },
};

function trunk({ surface, stem, form: { height, radius, bark, turned }, phase, detail }: Tree): void
{
    const { sides, foot, every } = trunkDetail[detail];
    const [dark, light] = [new Color(bark.dark), new Color(bark.light)];
    const rings = [...foot];
    for (let i = every; i <= 8; i += every) { rings.push(height * i * 0.124); }
    rings.sort((a, b) => a - b);
    for (const y of rings)
    {
        const t = Math.max(0, y / height);
        const flare = Math.exp(-Math.max(0, y) / (radius * 1.6));
        for (let i = 0; i <= sides; i++)
        {
            const a = i * tau / sides;
            const rib = Math.pow(0.5 + 0.5 * Math.cos(a * 5 + phase + Math.sin(3 * a)), 3);
            const r = radius * (1 - 0.96 * t + flare * (0.26 + rib * 1.02) + 0.04 * Math.sin(7 * a + 3 * t) * (1 - t));
            const colour = dark.clone().lerp(light, Math.min(1, Math.max(0, turned(y, t) + 0.12 * Math.sin(5 * a + phase + y))));
            colour.multiplyScalar((1 - flare * 0.57) * (0.92 + 0.08 * Math.sin(9 * a + phase)));
            const j = surface.positions.length / 3;
            surface.vertex(stem(y).add(radial(a, r, 0)), colour, i / sides + phase, y / 4 + phase);
            if (i === sides) { surface.seams.push([j - sides, j]); }
            const k = j - sides - 1;
            if (k >= 0 && i < sides) { surface.indices.push(k, j, k + 1, k + 1, j, j + 1); }
        }
    }
}

function branches(tree: Tree): void
{
    const { surface, stem, form: { height, radius, bark, stubs }, crown, detail, random } = tree;
    const wood = new Color(bark.branch);
    const near = detail === "near";
    for (let i = 0; i < stubs.count; i++)
    {
        const y = (0.09 + random() * (crown - 0.09)) * height;
        const a = i * 2.4 + random();
        const p = stem(y);
        const length = radius * (1.25 + random() ** 2 * stubs.reach);
        const q = p.clone().add(radial(a, length, length * (random() - 0.35)));
        if (near || detail === "mid" && length > 0.56) { surface.limb(p, q, radius * 0.18, 0.005, wood, near ? 5 : 3); }
        const fork = q.clone().add(radial(a + 0.8, length * 0.29, random() * 0.25));
        if (near && length > 0.6) { surface.limb(p.clone().lerp(q, 0.7), fork, 0.019, 0.003, wood, 3); }
    }
    liveCrown(tree, wood);
}

function liveCrown({ surface, stem, form: { height, radius, limbs, sprays }, crown, detail, random }: Tree, wood: Color): void
{
    const near = detail === "near";
    for (let i = 0; i < limbs.count; i++)
    {
        const f = i / limbs.count;
        const t = crown + (1 - crown) * f;
        const a = i * 2.4 + random() * 0.94;
        const base = stem(t * height);
        const spread = limbs.spread * (0.55 + random() * 0.55) * limbs.outline(f);
        const rise = Math.min(height * (1 - t) * limbs.headroom, spread * limbs.rise * (0.55 + random()));
        const elbow = base.clone().add(radial(a, spread * 0.53, rise * 0.29));
        const end = base.clone().add(radial(a + 0.19, spread, rise));
        const thick = radius * (0.34 - f * 0.23);
        if (detail !== "far")
        {
            surface.limb(base, elbow, thick, thick * 0.62, wood, near ? 5 : 3);
            surface.limb(elbow, end, thick * 0.65, 0.007, wood, near ? 4 : 3);
        }
        const size = sprays.size * (0.76 + random() * 0.48) * (1 - f * 0.4);
        const shade = new Color().setScalar((0.55 + random() * 0.45) * (0.7 + 0.4 * f));
        for (const side of [-1, 1])
        {
            const direction = a + side * (0.48 + random() * 0.6);
            const fork = elbow.clone().add(radial(direction, size * 0.38, 0.16 * size));
            if (near) { surface.limb(elbow, fork, thick * 0.48, 0.006, wood, 3); }
            surface.spray(elbow, direction, size, size * 0.74, size * sprays.lift, shade);
            if (sprays.hanging) { surface.spray(end, direction, size * 0.67, size * 0.51, -size * 0.76, shade); }
        }
        surface.spray(end, a, size, size * 0.33, size * (sprays.lift - 0.02 + random() * 0.43), shade);
    }
}
