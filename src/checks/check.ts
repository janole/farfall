import { checkClouds } from "./clouds.ts";
import { checkDescent } from "./descent.ts";
import { checkTravel } from "./travel.ts";
import { takeTurn } from "./turn.ts";

// The checks that fly and look at the built game inside its own page, on the real GPU. This module
// is fetched when the first one is asked for; it takes the game's own values from the handle, not by
// importing them, or the build would split the game's script in two for everyone. A check runs on its own once started, and whoever
// started it asks for its state. It holds the frame loop, steps and draws by itself, and paces
// itself by the GPU and by messages, which a tab in the background gets as well. It ends by itself:
// when it is through, at the first page error, when stopped or at its time limit. After that
// nothing is drawn until `farfall.hold(false)`.

/** What a check may touch: the page's `window.farfall`. */
export type Game = NonNullable<Window["farfall"]>;

const checks = { descent: checkDescent, travel: checkTravel, clouds: checkClouds };

/** A check's name. */
export type CheckName = keyof typeof checks;

/** How a check goes, or how it went. */
export interface CheckState {
    name: CheckName;
    status: "running" | "passed" | "failed" | "stopped";
    /** What it is at. */
    doing: string;
    /** How long it has been running, or took. */
    seconds: number;
    /** What is wrong; empty unless it failed. */
    failures: string[];
    /** What it measured, line by line. */
    report: string[];
}

/** What a check is given to work with. */
export interface CheckRun {
    game: Game;
    /** Notes something wrong and goes on; a check throws what it can't go on from. */
    fail: (what: string) => void;
    report: (line: string) => void;
    /** Says what the check is at. */
    doing: (what: string) => void;
    /** Waits for the GPU and for the page's other tasks; throws once the check is over. */
    next: () => Promise<void>;
}

/** The picture's size in every check, so its numbers don't depend on the window. */
const pictureSize = { width: 960, height: 540 };
/** When a check is given up, in seconds. */
const timeLimit = 180;

/** Thrown to end a check early. */
class Over extends Error {}

let state: CheckState | null = null;
let starting = false;
let end: (reason: Over) => void = () => undefined;

/** The last check started on this page, or null. */
export function checkState(): CheckState | null
{
    return state && { ...state, failures: [...state.failures], report: [...state.report] };
}

/** Ends the running check, if there is one. */
export function stopCheck(): void
{
    if (state?.status !== "running") {return;}
    state.status = "stopped";
    end(new Over());
}

/** Starts a check and returns once it runs; refuses while another one does, here or in another tab served from this machine. */
export async function startCheck(game: Game, name: CheckName): Promise<CheckState>
{
    if (!(name in checks)) {throw new Error(`No check named ${name}; there are ${Object.keys(checks).join(", ")}.`);}
    if (starting || state?.status === "running") {throw new Error("A check is already running on this page.");}
    starting = true;
    try
    {
        const giveBack = await takeTurn();
        state = { name, status: "running", doing: "starting", seconds: 0, failures: [], report: [`${name} on ${game.backend}, ${String(pictureSize.width)} × ${String(pictureSize.height)}`] };
        void carryOut(game, state).finally(giveBack);
        return { ...state };
    }
    finally {starting = false;}
}

function message(reason: unknown): string
{
    return reason instanceof Error ? reason.message : String(reason);
}

// Reports what goes wrong anywhere in the page until the returned function is called.
function watchErrors(report: (what: string) => void): () => void
{
    const onError = (event: ErrorEvent): void => { report(event.message); };
    const onRejection = (event: PromiseRejectionEvent): void => { report(message(event.reason)); };
    const log = console.error.bind(console);
    console.error = (...what: unknown[]) =>
    {
        log(...what);
        report(what.map(message).join(" "));
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () =>
    {
        console.error = log;
        window.removeEventListener("error", onError);
        window.removeEventListener("unhandledrejection", onRejection);
    };
}

// Three.js asks for animation frames to see whether a shader is compiled, and a tab in the
// background gets none. So for the check's time they come with its own frames.
function ownAnimationFrames(): { run: () => void; giveBack: () => void }
{
    const original = window.requestAnimationFrame.bind(window);
    let asked: FrameRequestCallback[] = [];
    window.requestAnimationFrame = callback => asked.push(callback);
    return {
        run: () =>
        {
            const now = performance.now();
            for (const callback of asked.splice(0)) {callback(now);}
        },
        giveBack: () =>
        {
            window.requestAnimationFrame = original;
            for (const callback of asked) {requestAnimationFrame(callback);}
            asked = [];
        },
    };
}

async function carryOut(game: Game, now: CheckState): Promise<void>
{
    const start = performance.now();
    const seconds = (): number => (performance.now() - start) / 1000;
    const ended = new Promise<never>((_, reject) => { end = reject; });
    const fail = (what: string): void => { if (now.status === "running") {now.failures.push(what);} };
    const giveUp = (what: string): void =>
    {
        fail(what);
        end(new Over());
    };
    let over = false;
    const late = `not done after ${String(timeLimit)} s, at: `;
    const timer = setTimeout(() => { giveUp(late + now.doing); }, timeLimit * 1000);
    const forgetErrors = watchErrors(what => { giveUp(`page error: ${what}`); });
    const frames = ownAnimationFrames();
    const next = async (): Promise<void> =>
    {
        await game.finish();
        await game.nextTask();
        if (over) {throw new Over();}
        now.seconds = seconds();
        frames.run();
    };
    const run: CheckRun = { game, fail, report: line => { now.report.push(line); }, doing: what => { now.doing = what; }, next };
    game.hold(true);
    game.setPictureSize(pictureSize);
    try {await Promise.race([checks[now.name](run), ended]);}
    catch (error)
    {
        if (!(error instanceof Over)) {fail(message(error));}
    }
    over = true;
    clearTimeout(timer);
    try
    {
        // The window's size again, with a last picture in it.
        game.setPictureSize(null);
        game.draw();
    }
    catch (error) {fail(message(error));}
    frames.giveBack();
    forgetErrors();
    now.seconds = seconds();
    if (now.status === "running") {now.status = now.failures.length > 0 ? "failed" : "passed";}
}
