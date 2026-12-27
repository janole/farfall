import type { CheckRun } from "./check.ts";
import type { Body, Flight } from "./flying.ts";
import { bodyNamed, takeOff } from "./flying.ts";

// Flies from 2,000 km above the home planet's north pole down to 50 m above the ground. Fails on a
// position or velocity that is not a number, a hole in the ground, patches or triangles over the
// budget, ground that never finishes loading, or a ground point near the resting ship that moves
// more than half a pixel. At 100 km, 10 km, 1 km and 50 m it lets the planet finish loading before
// it counts, and at 50 m it also looks level in four headings, where the most patches show.

/** Where the descent ends, in metres above the ground. */
const target = 50;
/** The heights it stops drawing on to count the settled patches at. */
const marks = [100_000, 10_000, 1000];
/** Steps after which it is given up. */
const mostSteps = 60 * 600;

/** Checks the way down from space to the ground. */
export async function checkDescent(run: CheckRun): Promise<void>
{
    const { game } = run;
    const home = bodyNamed(game, "Home");
    const { name, centre, radius } = home;
    const flight = await takeOff(run, () =>
    {
        const ground = game.ground({ x: centre.x, y: centre.y + radius, z: centre.z });
        game.jumpTo(name, ground.y - centre.y - radius + 2_000_000);
    });
    await flyDown(run, flight, home);
    await lookRound(run, flight, home);
    run.doing("resting at 50 m");
    const drift = await flight.rest("while resting");
    run.report(`ground point ahead held to ${drift.toFixed(3)} px`);
    flight.sumUp();
}

// Full throttle nose down, easing off so the height closes on the target with a 3 s time constant.
async function flyDown(run: CheckRun, { frame, settle, finite, height }: Flight, home: Body): Promise<void>
{
    const { game } = run;
    const ahead = [...marks];
    let steps = 0;
    let h = height(home);
    while (h > target + 0.5 && steps < mostSteps)
    {
        run.doing(`falling, ${h.toFixed(0)} m up`);
        const chunk = h > 2000 ? 60 : 15;
        game.step(chunk, { throttle: Math.min(1, (h - target) / 3 / game.speedLimit(h)) });
        steps += chunk;
        finite(`after ${(steps / 60).toFixed(1)} s`);
        h = height(home);
        const [mark = 0] = ahead;
        if (h >= mark) {await frame(`at ${h.toFixed(0)} m`);}
        else
        {
            ahead.shift();
            const { patches, frames } = await settle(`at ${String(mark)} m`);
            run.report(`${String(mark / 1000)} km nose down: ${String(patches)} patches after ${String(frames)} frames`);
        }
    }
    const time = (steps / 60).toFixed(0);
    if (!(h <= target + 0.5)) {throw new Error(`still ${h.toFixed(0)} m up after ${time} s`);}
    run.report(`2,000 km to 50 m in ${time} s of simulation`);
}

// Rests, levels the nose (the descent ran straight down the pole, so level is the ship's own axes)
// and turns round in four headings.
async function lookRound(run: CheckRun, { settle }: Flight, { centre }: Body): Promise<void>
{
    const { game } = run;
    game.step(300);
    const level = game.ship();
    level.orientation.identity();
    level.spin.set(0, 0, 0);
    game.poseShip(level);
    game.step(60);
    const { position, orientation, velocity } = game.ship();
    const up = velocity.clone().set(position.x - centre.x, position.y - centre.y, position.z - centre.z).normalize();
    const tilt = Math.asin(velocity.clone().set(0, 0, -1).applyQuaternion(orientation).dot(up)) * 180 / Math.PI;
    if (!(Math.abs(tilt) <= 2)) {run.fail(`the nose ended ${tilt.toFixed(1)}° from level`);}
    for (const heading of [0, 90, 180, 270])
    {
        run.doing(`looking round at 50 m, heading ${String(heading)}°`);
        if (heading > 0)
        {
            game.step(Math.round(60 * Math.PI / 2 / 0.6), { yaw: 1 });
            game.step(120);
        }
        const { patches, frames } = await settle(`at 50 m level, heading ${String(heading)}°`);
        run.report(`50 m level, heading ${String(heading)}°: ${String(patches)} patches after ${String(frames)} frames`);
    }
}
