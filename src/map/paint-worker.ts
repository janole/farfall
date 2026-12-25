import type { Answered, Numbered } from "../ask-worker.ts";
import type { GroundPicture } from "./paint.ts";
import { paintGround } from "./paint.ts";

// Paints the ground of maps (src/map/paint.ts) off the main thread. It has a worker of its own,
// since src/map/map-worker.ts may be busy with the next sheet while the one shown needs painting.

/** A picture of a sheet's ground, and how long it took, in milliseconds. */
export interface PictureAnswer {
    image: ImageBitmap;
    milliseconds: number;
}

addEventListener("message", ({ data: { id, ...picture } }: MessageEvent<Numbered<GroundPicture>>) =>
{
    const start = performance.now();
    const canvas = new OffscreenCanvas(picture.side, picture.side);
    const context = canvas.getContext("2d");
    if (!context) {throw new Error("The map needs a 2D canvas in its worker.");}
    paintGround(context, picture);
    const image = canvas.transferToImageBitmap();
    postMessage({ id, answer: { image, milliseconds: performance.now() - start } } satisfies Answered<PictureAnswer>, { transfer: [image] });
});
