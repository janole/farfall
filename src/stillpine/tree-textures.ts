import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from "three/webgpu";

import { createRandom } from "./random.ts";

// Original procedural textures. The same fissures drive the colour and relief so a plate
// catches light on the right edge even when walking around the trunk. From Stillpine; see README.md.

/** A periodic field with a whole number of cells around and along the trunk. */
function field(seed: number, columns: number, rows: number)
{
    const random = createRandom(seed);
    const grid = Float32Array.from({ length: columns * rows }, () => random() - 0.5);
    const at = (i: number, j: number): number => grid[((j + rows) % rows) * columns + (i + columns) % columns] ?? 0;
    return (u: number, v: number): number =>
    {
        const x = u * columns;
        const y = v * rows;
        const i = Math.floor(x);
        const j = Math.floor(y);
        const a = x - i;
        const b = y - j;
        return (1 - b) * ((1 - a) * at(i, j) + a * at(i + 1, j)) + b * ((1 - a) * at(i, j + 1) + a * at(i + 1, j + 1));
    };
}

/** Chalky bark with lenticels or broken pine scales, tiled over about four metres, twice as high as it is wide. */
export function barkTexture(birch: boolean, width: number): DataTexture
{
    const height = 2 * width;
    const pixels = new Uint8Array(width * height * 4);
    const warp = field(1, 8, 14);
    const grain = field(2, 135, 205);
    const plate = field(3, 22, 16);
    const cracks = field(4, 52, 33);
    const fibre = field(8, 166, 72);
    const stripes = field(5, 14, 380);
    const fleck = field(6, 48, 96);
    const random = createRandom(7);
    for (let y = 0; y < height; y++)
    {
        for (let x = 0; x < width; x++)
        {
            const u = x / width;
            const v = y / height;
            const detail = grain(u, v);
            const chip = fleck(u, v);
            const s = u + warp(u, v) * 0.064 + chip * 0.016 + detail * 0.006;
            const t = v + 0.025 * plate(u, v) + 0.006 * chip;
            const large = plate(s, t);
            const fine = cracks(s, t);
            const grit = detail * 0.32 + (random() - 0.5) * 0.13;
            let value: number;
            if (birch)
            {
                const line = stripes(u, v + 0.007 * warp(u, v) + 0.002 * detail);
                const scar = Math.max(line - 0.21, large + 0.28 * chip - 0.29);
                value = 0.91 - Math.max(0, scar) * 5 + line * 0.23 + fine * 0.12 + grit * 0.5;
            }
            else
            {
                // Split large scales along the grain, leaving a pale lip beside the split.
                const split = fibre(s, t) + chip * 0.18;
                const ridge = Math.min(1, Math.abs(large) * 9, Math.abs(fine) * 13 + 0.14);
                const lip = Math.max(0, 1 - Math.abs(fine - 0.072) * 31);
                value = 0.24 + 0.52 * ridge + lip * 0.21 + split * 0.48 + chip * 0.29 + grit * 1.4;
            }
            const i = 4 * (y * width + x);
            const shade = Math.min(255, Math.max(28, 255 * value));
            pixels[i] = shade;
            pixels[i + 1] = shade;
            pixels[i + 2] = shade;
            pixels[i + 3] = 255;
        }
    }
    const texture = new DataTexture(pixels, width, height);
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.magFilter = LinearFilter;
    texture.generateMipmaps = true;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.needsUpdate = true;
    return texture;
}

/** One forked spray rooted at bottom centre, with hanging leaves or fans of needles. */
export function sprayTexture(birch: boolean): CanvasTexture
{
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext("2d");
    if (!ctx) { throw new Error("Cannot draw the foliage texture."); }
    const random = createRandom(birch ? 24 : 93);
    const stroke = (x: number, y: number, ex: number, ey: number, width: number, colour: string): void =>
    {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(ex, ey);
        ctx.lineWidth = width;
        ctx.strokeStyle = colour;
        ctx.stroke();
    };
    for (let i = 0; i < 18; i++)
    {
        const a = (i % 2 ? 1 : -1) * (0.12 + random() * 0.99);
        const reach = 200 + random() * 208;
        const x = 256 + Math.sin(a) * reach * 0.51;
        const y = 510 - Math.cos(a) * reach;
        stroke(256, 510, x, y, 3, "#514537");
        for (let j = 0; j < 9; j++)
        {
            const f = 0.42 + random() * 0.58;
            const bx = 256 + (x - 256) * f;
            const by = 510 + (y - 510) * f;
            const angle = a + random() * 1.7 - 0.85;
            // Broad leaves sit loosely on longer twigs, so that a spray ends in leaves and not in lobes.
            const twig = birch ? 0.7 + random() * 0.9 : 1;
            const dx = Math.sin(angle) * 57 * twig;
            const dy = -Math.cos(angle) * 64 * twig;
            stroke(bx, by, bx + dx, by + dy, 2, "#615435");
            // What is drawn first lies underneath, in the shade of the rest.
            const light = (24 + random() * 20 + (1 - by / 512) * 13) * (0.5 + 0.65 * i / 17);
            for (let k = 0; k < (birch ? 10 : 46); k++)
            {
                const along = random();
                const px = bx + dx * along;
                const py = by + dy * along;
                const tilt = angle + (random() - 0.5) * 2.7;
                const length = 11 + random() * (birch ? 26 : 20);
                const ex = px + Math.sin(tilt) * length;
                const ey = py - Math.cos(tilt) * length;
                const colour = "hsl(" + (birch ? 76 : 99) + "," + (birch ? 46 : 26) + "%," + (light + random() * 12) + "%)";
                if (birch)
                {
                    ctx.beginPath();
                    ctx.ellipse(ex, ey, 4.6, 8.4, tilt, 0, Math.PI * 2);
                    ctx.fillStyle = colour;
                    ctx.fill();
                }
                else { stroke(px, py, ex, ey, 2.4, colour); }
            }
        }
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}
