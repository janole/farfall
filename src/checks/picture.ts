// Reads the canvas back and measures the picture, for the cloud check.

/** A picture's channels and luminance, linear from 0 to 1, row by row from the top. */
export interface Picture {
    width: number;
    height: number;
    red: Float32Array;
    green: Float32Array;
    blue: Float32Array;
    luminance: Float32Array;
}

const linear = Float32Array.from({ length: 256 }, (_, v) =>
{
    const s = v / 255;
    return s <= 0.040_45 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});

let scratch: CanvasRenderingContext2D | null = null;

/** Reads a canvas back; it must have been drawn in the same task. */
export function readPicture(canvas: HTMLCanvasElement): Picture
{
    const { width, height } = canvas;
    scratch ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!scratch) {throw new Error("No 2D canvas to read the picture with.");}
    Object.assign(scratch.canvas, { width, height });
    scratch.drawImage(canvas, 0, 0);
    const { data } = scratch.getImageData(0, 0, width, height);
    const size = width * height;
    const [red, green, blue, luminance] = [new Float32Array(size), new Float32Array(size), new Float32Array(size), new Float32Array(size)];
    for (let i = 0; i < size; i++)
    {
        const r = red[i] = linear[data[i * 4] ?? 0] ?? 0;
        const g = green[i] = linear[data[i * 4 + 1] ?? 0] ?? 0;
        const b = blue[i] = linear[data[i * 4 + 2] ?? 0] ?? 0;
        luminance[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    return { width, height, red, green, blue, luminance };
}

/** The mean of some numbers, 0 for none. */
export function mean(values: ArrayLike<number>): number
{
    let sum = 0;
    for (let i = 0; i < values.length; i++) {sum += values[i] ?? 0;}
    return sum / Math.max(values.length, 1);
}

/** The mean difference between two pictures' values, pixel by pixel. */
export function difference(a: Float32Array, b: Float32Array): number
{
    let sum = 0;
    for (let i = 0; i < a.length; i++) {sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));}
    return sum / Math.max(a.length, 1);
}

/** In each column, the first vertical edge between two kinds of pixel: the pixels a gap to either side of it, the first kind's before the second's. */
export function acrossEdges({ width, height }: { width: number; height: number }, gap: number, kind: (pixel: number) => "first" | "second" | null): [number, number][]
{
    const pairs: [number, number][] = [];
    for (let x = 0; x < width; x++)
    {
        for (let y = gap; y + gap + 1 < height; y++)
        {
            const [a, b] = [kind(y * width + x), kind((y + 1) * width + x)];
            if (!a || !b || a === b) {continue;}
            const [i, j] = [(y - gap) * width + x, (y + 1 + gap) * width + x];
            if (kind(i) !== a || kind(j) !== b) {continue;}
            pairs.push(a === "first" ? [i, j] : [j, i]);
            break;
        }
    }
    return pairs;
}
