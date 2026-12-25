import { askWorker } from "../ask-worker.ts";
import type { PlaceAnswers, PlaceQuestion } from "./place-worker.ts";
import PlaceWorker from "./place-worker.ts?worker";

// The main thread's end of src/settlements/place-worker.ts, which starts with the first question.

/** Asks the worker about a body's settlements. */
export const ask = askWorker(() => new PlaceWorker({ name: location.search })) as <Q extends PlaceQuestion>(question: Q) => Promise<PlaceAnswers[Q["ask"]]>;
