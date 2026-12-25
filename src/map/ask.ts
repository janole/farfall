import { askWorker } from "../ask-worker.ts";
import type { SheetAnswer, SheetQuestion } from "./map-worker.ts";
import MapWorker from "./map-worker.ts?worker";

// The main thread's end of src/map/map-worker.ts, which starts with the first question.

/** Asks the worker for the sheet of some ground. */
export const askSheet = askWorker(() => new MapWorker({ name: location.search })) as (question: SheetQuestion) => Promise<SheetAnswer>;
