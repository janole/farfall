// The main thread's end of a worker that answers questions one after another: each goes out with a
// number that comes back with its answer.

/** A question on its way; `id` comes back with the answer. */
export type Numbered<Question> = Question & { id: number };

/** An answer on its way back. */
export interface Answered<Answer> {
    id: number;
    answer: Answer;
}

/** Makes the function that asks a worker, which starts with the first question; whoever makes it says which answer belongs to which question. */
export function askWorker(start: () => Worker): (question: object) => Promise<unknown>
{
    let worker: Worker | null = null;
    let nextId = 0;
    const open = new Map<number, (answer: unknown) => void>();
    return question =>
    {
        if (!worker)
        {
            worker = start();
            worker.addEventListener("message", ({ data }: MessageEvent<Answered<unknown>>) =>
            {
                open.get(data.id)?.(data.answer);
                open.delete(data.id);
            });
        }
        const id = nextId++;
        const answered = new Promise(resolve => { open.set(id, resolve); });
        worker.postMessage({ ...question, id });
        return answered;
    };
}
