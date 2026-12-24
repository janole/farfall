import type { PlaceAnswers, PlaceQuery, PlaceQuestion } from "./place-worker.ts";
import PlaceWorker from "./place-worker.ts?worker";

// The main thread's end of src/settlements/place-worker.ts, which starts with the first question.

let worker: Worker | null = null;
let nextId = 0;
const open = new Map<number, (answer: unknown) => void>();

/** Asks the worker about a body's settlements. */
export function ask<Q extends PlaceQuestion>(question: Q): Promise<PlaceAnswers[Q["ask"]]>
{
    if (!worker)
    {
        worker = new PlaceWorker({ name: location.search });
        worker.addEventListener("message", ({ data }: MessageEvent<{ id: number; answer: unknown }>) =>
        {
            open.get(data.id)?.(data.answer);
            open.delete(data.id);
        });
    }
    const id = nextId++;
    const answered = new Promise<PlaceAnswers[Q["ask"]]>(resolve => { open.set(id, resolve as (answer: unknown) => void); });
    worker.postMessage({ ...question, id } satisfies PlaceQuery);
    return answered;
}
