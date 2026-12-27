// Gives way to whatever else the page has to do, such as patches coming in from the worker. A tab
// in the background still gets its messages at once, where timers wait a second and animation
// frames never come.

const channel = new MessageChannel();
const waiting: (() => void)[] = [];
channel.port1.onmessage = () => waiting.shift()?.();

/** Resolves in a task of its own, after those already queued. */
export function nextTask(): Promise<void>
{
    return new Promise(resolve =>
    {
        waiting.push(resolve);
        channel.port2.postMessage(null);
    });
}
