import { Data3DTexture, LinearFilter, RedFormat, RepeatWrapping } from "three/webgpu";

// The clouds' noise, baked in code when first asked for; every texture tiles on its side.
//
// - Weather: four independent channels of smooth value noise, read in octaves for the coverage.
// - Shape: Perlin noise whose low values are filled up by Worley cells (Perlin-Worley), the billows
//   a cloud's edge is carved into.
// - Detail: two octaves of Worley cells, the same in every direction, for the finest erosion.
//
// The generator is seeded, so the clouds are the same on every load.

/** Voxels along each side of the weather and the shape texture, and of the detail texture. */
const side = 64;
const detailSide = 32;
/** Lattice cells along a side, for the weather's broad and fine baked octave. */
const lattice = [8, 16] as const;

function random(seed: number): () => number
{
    let state = seed;
    return () =>
    {
        state = (state + 0x6d_2b_79_f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
}

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

// One weather channel: two octaves of value noise, quintic between lattice points.
function bakeChannel(next: () => number, out: Uint8Array, channel: number): void
{
    const grids = lattice.map(cells => Float32Array.from({ length: cells ** 3 }, next));
    for (let z = 0; z < side; z++)
    {
        for (let y = 0; y < side; y++)
        {
            for (let x = 0; x < side; x++)
            {
                let sum = 0;
                for (const [o, cells] of lattice.entries())
                {
                    const grid = grids[o] ?? new Float32Array(1);
                    const step = side / cells;
                    const [ix, iy, iz] = [Math.floor(x / step), Math.floor(y / step), Math.floor(z / step)];
                    const [u, v, w] = [fade(x / step - ix), fade(y / step - iy), fade(z / step - iz)];
                    const at = (dx: number, dy: number, dz: number): number =>
                        grid[(ix + dx) % cells + ((iy + dy) % cells) * cells + ((iz + dz) % cells) * cells * cells] ?? 0;
                    const value = lerp(
                        lerp(lerp(at(0, 0, 0), at(1, 0, 0), u), lerp(at(0, 1, 0), at(1, 1, 0), u), v),
                        lerp(lerp(at(0, 0, 1), at(1, 0, 1), u), lerp(at(0, 1, 1), at(1, 1, 1), u), v),
                        w,
                    );
                    sum += value * (o === 0 ? 0.65 : 0.35);
                }
                out[(x + y * side + z * side * side) * 4 + channel] = Math.round(sum * 255);
            }
        }
    }
}

/** A noise over the unit cube that tiles: a value at each point, x, y and z from 0 to 1. */
type Field = (x: number, y: number, z: number) => number;

// Perlin's gradient noise on a lattice of `cells` a side, about -1 to 1.
function perlin(next: () => number, cells: number): Field
{
    const gradients = new Float32Array(cells ** 3 * 3);
    for (let i = 0; i < cells ** 3; i++)
    {
        const [z, angle] = [next() * 2 - 1, next() * Math.PI * 2];
        const flat = Math.sqrt(1 - z * z);
        gradients.set([flat * Math.cos(angle), flat * Math.sin(angle), z], i * 3);
    }
    return (x, y, z) =>
    {
        const [px, py, pz] = [x * cells, y * cells, z * cells];
        const [ix, iy, iz] = [Math.floor(px), Math.floor(py), Math.floor(pz)];
        const [fx, fy, fz] = [px - ix, py - iy, pz - iz];
        const corner = (dx: number, dy: number, dz: number): number =>
        {
            const i = ((ix + dx) % cells + ((iy + dy) % cells) * cells + ((iz + dz) % cells) * cells * cells) * 3;
            return (gradients[i] ?? 0) * (fx - dx) + (gradients[i + 1] ?? 0) * (fy - dy) + (gradients[i + 2] ?? 0) * (fz - dz);
        };
        const [u, v, w] = [fade(fx), fade(fy), fade(fz)];
        return 1.6 * lerp(
            lerp(lerp(corner(0, 0, 0), corner(1, 0, 0), u), lerp(corner(0, 1, 0), corner(1, 1, 0), u), v),
            lerp(lerp(corner(0, 0, 1), corner(1, 0, 1), u), lerp(corner(0, 1, 1), corner(1, 1, 1), u), v),
            w,
        );
    };
}

// Worley's cell noise on `cells` a side: 1 at a cell's point, falling to 0 a cell's width away.
function worley(next: () => number, cells: number): Field
{
    const points = Float32Array.from({ length: cells ** 3 * 3 }, next);
    return (x, y, z) =>
    {
        const [px, py, pz] = [x * cells, y * cells, z * cells];
        const [ix, iy, iz] = [Math.floor(px), Math.floor(py), Math.floor(pz)];
        let nearest = 1;
        for (let dz = -1; dz <= 1; dz++)
        {
            for (let dy = -1; dy <= 1; dy++)
            {
                for (let dx = -1; dx <= 1; dx++)
                {
                    const [cx, cy, cz] = [ix + dx, iy + dy, iz + dz];
                    const wrap = (c: number): number => (c + cells) % cells;
                    const i = (wrap(cx) + wrap(cy) * cells + wrap(cz) * cells * cells) * 3;
                    const [ox, oy, oz] = [cx + (points[i] ?? 0) - px, cy + (points[i + 1] ?? 0) - py, cz + (points[i + 2] ?? 0) - pz];
                    nearest = Math.min(nearest, ox * ox + oy * oy + oz * oz);
                }
            }
        }
        return 1 - Math.sqrt(nearest);
    };
}

// One channel of a field's values over a cube of voxels, stretched to the full range of a byte.
function bake(field: Field, size: number): Uint8Array
{
    const values = new Float32Array(size ** 3);
    let [low, high] = [Infinity, -Infinity];
    for (let z = 0; z < size; z++)
    {
        for (let y = 0; y < size; y++)
        {
            for (let x = 0; x < size; x++)
            {
                const value = field(x / size, y / size, z / size);
                values[x + y * size + z * size * size] = value;
                low = Math.min(low, value);
                high = Math.max(high, value);
            }
        }
    }
    return Uint8Array.from(values, value => Math.round((value - low) / (high - low) * 255));
}

function volume(data: Uint8Array, size: number, channels: 1 | 4): Data3DTexture
{
    const made = new Data3DTexture(data, size, size, size);
    if (channels === 1) {made.format = RedFormat;}
    made.magFilter = LinearFilter;
    made.minFilter = LinearFilter;
    made.wrapS = made.wrapT = made.wrapR = RepeatWrapping;
    made.unpackAlignment = 1;
    made.needsUpdate = true;
    return made;
}

/** The clouds' noise textures. */
export interface CloudNoise {
    /** The weather's noise: four channels of value noise, 64 voxels a side. */
    weather: Data3DTexture;
    /** The clouds' shape: Perlin-Worley in one channel, 64 voxels a side with four billows across; 1 is full cloud. */
    shape: Data3DTexture;
    /** The clouds' detail: Worley cells in one channel, 32 voxels a side with four and eight cells across; 1 is a cell's middle. */
    detail: Data3DTexture;
}

function bakeNoise(): CloudNoise
{
    const next = random(48_271);
    const weatherVoxels = new Uint8Array(side ** 3 * 4);
    for (let channel = 0; channel < 4; channel++) {bakeChannel(next, weatherVoxels, channel);}

    const billows = [perlin(next, 4), perlin(next, 8), perlin(next, 16)] as const;
    const cells = [worley(next, 4), worley(next, 8), worley(next, 16)] as const;
    const fine = [worley(next, 4), worley(next, 8)] as const;

    return {
        weather: volume(weatherVoxels, side, 4),
        shape: volume(bake((x, y, z) =>
        {
            const smooth = 0.5 + 0.5 * (billows[0](x, y, z) * 0.55 + billows[1](x, y, z) * 0.3 + billows[2](x, y, z) * 0.15);
            const cellular = cells[0](x, y, z) * 0.6 + cells[1](x, y, z) * 0.27 + cells[2](x, y, z) * 0.13;
            // Perlin's values lifted to at least the cells' (Schneider's Perlin-Worley): round billows with creases between.
            return cellular + Math.min(Math.max(smooth, 0), 1) * (1 - cellular);
        }, side), side, 1),
        detail: volume(bake((x, y, z) => fine[0](x, y, z) * 0.6 + fine[1](x, y, z) * 0.4, detailSide), detailSide, 1),
    };
}

let baked: CloudNoise | null = null;

/** The clouds' noise, baked when the first shader asks for it, so a game without these clouds never does. */
export function cloudNoise(): CloudNoise
{
    baked ??= bakeNoise();
    return baked;
}
