import { askWorker } from "../ask-worker.ts";
import type { SheetAnswer, SheetQuestion } from "./map-worker.ts";
import MapWorker from "./map-worker.ts?worker";
import type { GroundPicture } from "./paint.ts";
import type { PictureAnswer } from "./paint-worker.ts";
import PaintWorker from "./paint-worker.ts?worker";

// The main thread's ends of the maps' workers, src/map/map-worker.ts and src/map/paint-worker.ts;
// each starts with its first question.

/** Asks the worker for the sheet of some ground. */
export const askSheet = askWorker(() => new MapWorker({ name: location.search })) as (question: SheetQuestion) => Promise<SheetAnswer>;

/** Asks the worker for a picture of a sheet's ground. */
export const askPicture = askWorker(() => new PaintWorker()) as (picture: GroundPicture) => Promise<PictureAnswer>;
