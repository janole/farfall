import type { WorldVec } from "../world.ts";
import type { CheckRun, Game } from "./check.ts";

// What the checks that fly have in common: every frame they draw is looked at for holes and for the
// budget, and a resting ship must see the ground stand still.

type Stats = ReturnType<Game["planet"]>;
/** A planet as the checks see it. */
export type Body = Game["bodies"][number];

/** How long the planets may take to load what a place needs, in seconds. */
const settleLimit = 20;
/** Frames the ground is watched for while the ship rests. */
const restFrames = 120;
/** The most a ground point may move meanwhile, in pixels. */
const restLimit = 0.5;

/** A flight through the game, watched frame by frame. */
export interface Flight {
    /** Draws a frame and looks at it; throws on a hole or when it is over the budget. */
    frame: (where: string) => Promise<Stats>;
    /** Draws until the planets have asked for nothing more, so their numbers are the settled ones; throws if that takes too long. */
    settle: (where: string) => Promise<Stats & { frames: number }>;
    /** Throws if the ship's state is not a number. */
    finite: (where: string) => void;
    /** Follows a ground point 150 m ahead of the resting ship and returns how far it moved, in pixels. */
    rest: (where: string) => Promise<number>;
    /** Metres above a planet's ground. */
    height: (body: Body) => number;
    /** Reports the peaks and the frame times. */
    sumUp: () => void;
}

/** Puts the ship on the cruise drive at rest above the home planet, loads the ground and starts the numbers afresh once the check has posed it. */
export async function takeOff(run: CheckRun, pose: () => void): Promise<Flight>
{
    const { game } = run;
    const flight = makeFlight(run);
    Object.assign(game.settings, { mode: "assisted", drive: "cruise", steering: "plane", gravity: true, air: true });
    game.jumpTo("Home", 1000);
    pose();
    run.doing("loading the ground");
    // Until the first patches are there the ground may have holes, so nothing is looked at yet.
    const start = performance.now();
    do
    {
        game.draw();
        await run.next();
    }
    while (game.planet().waiting > 0 && performance.now() - start < settleLimit * 1000);
    await flight.settle("at the start");
    game.resetPlanet();
    return flight;
}

function makeFlight(run: CheckRun): Flight
{
    const { game, fail } = run;
    const { budget } = game;
    const times: number[] = [];

    const frame = async (where: string): Promise<Stats> =>
    {
        const start = performance.now();
        game.draw();
        const stats = game.planet();
        await run.next();
        times.push(performance.now() - start);
        if (stats.holes > 0) {throw new Error(`${String(stats.holes)} holes ${where}`);}
        if (stats.patches > budget.patches) {throw new Error(`${String(stats.patches)} patches ${where}`);}
        if (stats.triangles > budget.triangles) {throw new Error(`${String(stats.triangles)} triangles ${where}`);}
        return stats;
    };

    const settle = async (where: string): Promise<Stats & { frames: number }> =>
    {
        const start = performance.now();
        for (let frames = 1; ; frames++)
        {
            const stats = await frame(where);
            if (stats.waiting === 0) {return { ...stats, frames };}
            if (performance.now() - start > settleLimit * 1000) {throw new Error(`${String(stats.waiting)} patches or shaders still missing after ${String(settleLimit)} s ${where}`);}
        }
    };

    const finite = (where: string): void =>
    {
        const { position, velocity } = game.ship();
        const numbers = [position.x, position.y, position.z, velocity.x, velocity.y, velocity.z];
        if (!numbers.every(Number.isFinite)) {throw new Error(`the ship's state is not a number ${where}`);}
    };

    const rest = async (where: string): Promise<number> =>
    {
        const { position, orientation, velocity } = game.ship();
        const ahead = velocity.clone().set(0, 0, -150).applyQuaternion(orientation);
        const point = game.ground({ x: position.x + ahead.x, y: position.y + ahead.y, z: position.z + ahead.z });
        let first: { x: number; y: number } | null = null;
        let drift = 0;
        for (let i = 0; i < restFrames; i++)
        {
            game.step(1);
            await frame(where);
            const seen = game.screenOf(point);
            first ??= seen;
            drift = Math.max(drift, Math.hypot(seen.x - first.x, seen.y - first.y));
        }
        finite(where);
        if (!(drift <= restLimit)) {fail(`the ground point ahead moved ${drift.toFixed(2)} px over ${String(restFrames)} frames ${where}`);}
        const { width, height } = game.canvas;
        if (!first || first.x < 0 || first.x > width || first.y < 0 || first.y > height) {fail(`the ground point ahead is off screen ${where}`);}
        return drift;
    };

    return {
        frame,
        settle,
        finite,
        rest,
        height: body =>
        {
            const { position } = game.ship();
            return distanceBetween(position, body.centre) - distanceBetween(game.ground(position), body.centre);
        },
        sumUp: () =>
        {
            const { peakPatches, peakTriangles, meanBuildMs } = game.planet();
            const sorted = [...times].sort((a, b) => a - b);
            const [median = 0, worst = 0] = [sorted[Math.floor(sorted.length / 2)], sorted.at(-1)];
            run.report(`peak ${String(peakPatches)} patches / ${String(peakTriangles)} triangles (budget ${String(budget.patches)} / ${String(budget.triangles)}), worker ${meanBuildMs.toFixed(1)} ms per patch`);
            run.report(`${String(times.length)} frames drawn, each until the GPU was done: median ${median.toFixed(1)} ms, worst ${worst.toFixed(1)} ms (not budgeted)`);
        },
    };
}

/** The planet with a name. */
export function bodyNamed(game: Game, name: string): Body
{
    const found = game.bodies.find(body => body.name === name);
    if (!found) {throw new Error(`No planet named ${name}.`);}
    return found;
}

/** The distance between two world positions, in metres. */
export function distanceBetween(a: WorldVec, b: WorldVec): number
{
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}
