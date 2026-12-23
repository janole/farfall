import { BufferGeometry, Color, Float32BufferAttribute, Vector3 } from "three/webgpu";

import { createRandom } from "./random.ts";

// Build in metres around one buried pivot. Leaves have a raised midrib and grass bends
// outwards in progressively narrower sections, so both keep a silhouette from above. Both spread
// wider than they stand tall, so neighbouring clumps overlap into low cover instead of tufts. A
// patch lays many clumps out on a disc in one mesh. From Stillpine; see README.md.

/** What grows on the floor. */
export type FloorKind = "grass" | "bilberry";

/** How finely a clump is built. */
export interface ClumpDetail {
    /** Blades of grass or shoots of bilberry. */
    stems: number;
    /** Sections of a blade, or leaves on a shoot. */
    parts: number;
    /** How much wider than life blades and leaves are, to cover as much with fewer. */
    broad: number;
}

class Clump
{
    readonly positions: number[] = [];
    readonly colours: number[] = [];
    readonly indices: number[] = [];

    point(p: Vector3, colour: Color, strength: number): number
    {
        this.positions.push(p.x, p.y, p.z);
        this.colours.push(colour.r * strength, colour.g * strength, colour.b * strength);
        return this.positions.length / 3 - 1;
    }

    stick(a: Vector3, b: Vector3, width: number, colour: Color): void
    {
        const axis = b.clone().sub(a).normalize();
        const side = axis.clone().cross(new Vector3(0, 0, 1)).normalize().multiplyScalar(width);
        const first = this.positions.length / 3;
        for (let i = 0; i < 3; i++)
        {
            this.point(a.clone().add(side), colour, 0.46);
            this.point(b.clone().addScaledVector(side, 0.53), colour, 0.94);
            const j = first + i * 2;
            const next = first + (i + 1) % 3 * 2;
            this.indices.push(j, next, j + 1, next, next + 1, j + 1);
            side.applyAxisAngle(axis, Math.PI * 2 / 3);
        }
    }
}

function radial(angle: number, radius: number, y: number): Vector3
{
    return new Vector3(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
}

function grass(clump: Clump, random: () => number, { stems, parts, broad }: ClumpDetail): void
{
    for (let i = 0; i < stems; i++)
    {
        const angle = random() * Math.PI * 2;
        const reach = 0.06 + random() * 0.17;
        // The outer blades lie flatter, so the clump arches out from a taller centre.
        const height = (0.09 + random() * 0.18) * (1.15 - reach * 2.2);
        const blade = new Color(random() < 0.14 ? 0xb69b58 : 0xa2ad54);
        const width = (0.0025 + random() * 0.002) * broad;
        const root = radial(angle, random() * 0.026, -0.024);
        const first = clump.positions.length / 3;
        for (let k = 0; k <= parts; k++)
        {
            const t = k / parts;
            const p = root.clone().add(radial(angle, reach * t ** 2, height * t * (1.5 - t * 0.5)));
            const side = radial(angle + Math.PI / 2 + t * 0.55, width * (1 - 0.95 * t), 0);
            const j = clump.point(p.clone().sub(side), blade, 0.16 + t);
            clump.point(p.add(side), blade, 0.26 + t);
            if (j > first) {clump.indices.push(j - 2, j - 1, j, j, j - 1, j + 1);}
        }
    }
}

function bilberry(clump: Clump, random: () => number, { stems, parts, broad }: ClumpDetail): void
{
    for (let i = 0; i < stems; i++)
    {
        const angle = i * 2.4 + random() * 0.6;
        const root = radial(angle, 0.04 + random() * 0.06, -0.025);
        const tip = radial(angle, 0.12 + random() * 0.14, 0.12 + random() * 0.17);
        if (parts > 6) {clump.stick(root, tip, 0.0038, new Color(0x786339));}
        for (let j = 0; j < parts; j++)
        {
            const t = 0.27 + j * 0.8 / parts;
            const base = root.clone().lerp(tip, t);
            const yaw = angle + j * 2.67;
            const length = (0.031 + random() * 0.027) * broad;
            const axis = radial(yaw, length, length * (random() - 0.24));
            const side = radial(yaw + Math.PI / 2, length * 0.34, 0.004 * random());
            const mid = base.clone().addScaledVector(axis, 0.52);
            const leaf = new Color(0x396530).lerp(new Color(0x789642), random() * t);
            const a = clump.point(base, leaf, t * 0.54);
            const b = clump.point(mid.clone().sub(side), leaf, t);
            const c = clump.point(base.add(axis), leaf, t + 0.23);
            const d = clump.point(mid.clone().add(side), leaf, t + 0.14);
            const e = clump.point(mid.add(new Vector3(0, 0.004, 0)), leaf, t + 0.35);
            clump.indices.push(a, d, e, e, d, c, a, e, b, b, e, c);
        }
    }
}

/** A disc of `clumps` clumps, `radius` metres wide and thinner towards its rim, with shaded bases and lighter new growth. */
export function floorPatch(kind: FloorKind, seed: number, radius: number, clumps: number, detail: ClumpDetail): BufferGeometry
{
    const lay = createRandom(seed);
    const all = new Clump();
    for (let n = 0; n < clumps; n++)
    {
        // The golden angle spreads them evenly; the jitter hides the spiral.
        const [away, turn] = [radius * Math.sqrt((n + lay()) / clumps) * 0.94, n * 2.399_96 + lay() * 0.7];
        const middle = radial(turn, away, 0);
        const size = 0.7 + lay() * 0.75;
        const clump = new Clump();
        (kind === "grass" ? grass : bilberry)(clump, createRandom(seed + 31 * n), detail);
        const first = all.positions.length / 3;
        for (let i = 0; i < clump.positions.length; i += 3)
        {
            all.positions.push(middle.x + size * (clump.positions[i] ?? 0), size * (clump.positions[i + 1] ?? 0), middle.z + size * (clump.positions[i + 2] ?? 0));
        }
        all.colours.push(...clump.colours);
        all.indices.push(...clump.indices.map(index => first + index));
    }
    const shape = new BufferGeometry();
    shape.setAttribute("position", new Float32BufferAttribute(all.positions, 3));
    shape.setAttribute("color", new Float32BufferAttribute(all.colours, 3));
    shape.setIndex(all.indices);
    shape.computeVertexNormals();
    return shape;
}
