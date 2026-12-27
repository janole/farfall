import type { WorldVec } from "../world.ts";
import type { CheckRun, Game } from "./check.ts";
import type { Body, Flight } from "./flying.ts";
import { bodyNamed, distanceBetween, takeOff } from "./flying.ts";

// Flies from 50 m above the home planet to 50 m above the desert planet and back. Each leg leaves
// straight up from the side of one planet that faces the other and arrives straight down on the
// other's near side, at full throttle with the nose on the destination, easing off over its last
// seconds. Fails as the descent does, with the ground watched at the end of each leg, and when the
// reference body doesn't hand over exactly once per leg.

/** Steps after which a leg is given up. */
const mostSteps = 60 * 600;

/** Checks the trip to another planet and back. */
export async function checkTravel(run: CheckRun): Promise<void>
{
    const { game } = run;
    const [home, desert] = [bodyNamed(game, "Home"), bodyNamed(game, "Desert")];
    const flight = await takeOff(run, () =>
    {
        game.setTarget("Desert");
        game.poseShip({ position: facing(game, home, desert) });
        aim(game, desert.centre);
    });
    for (const [from, to] of [[home, desert], [desert, home]] as const)
    {
        aim(game, to.centre);
        await fly(run, flight, from, to);
        await restOver(run, flight, to);
    }
    flight.sumUp();
}

/** 50 m above the ground of a planet's side that faces another. */
function facing(game: Game, from: Body, to: Body): WorldVec
{
    const direction = towards(from.centre, to.centre);
    return along(game.ground(along(from.centre, direction, from.radius)), direction, 50);
}

function along(p: WorldVec, v: WorldVec, s: number): WorldVec
{
    return { x: p.x + v.x * s, y: p.y + v.y * s, z: p.z + v.z * s };
}

/** The direction from one world position to another. */
function towards(from: WorldVec, to: WorldVec): WorldVec
{
    const way = distanceBetween(from, to);
    return { x: (to.x - from.x) / way, y: (to.y - from.y) / way, z: (to.z - from.z) / way };
}

// Points the nose at a world position with no spin.
function aim(game: Game, position: WorldVec): void
{
    const ship = game.ship();
    const { x, y, z } = towards(ship.position, position);
    const nose = ship.velocity.clone().set(0, 0, -1);
    ship.orientation.setFromUnitVectors(nose, nose.clone().set(x, y, z));
    ship.spin.set(0, 0, 0);
    game.poseShip(ship);
}

// Full throttle at the destination, easing off so the distance closes with a 3 s time constant.
async function fly(run: CheckRun, { frame, finite, height }: Flight, from: Body, to: Body): Promise<void>
{
    const { game } = run;
    const goal = facing(game, to, from);
    const references = [game.reference()];
    let steps = 0;
    let top = 0;
    let distance = distanceBetween(goal, game.ship().position);
    while (distance > 1 && steps < mostSteps)
    {
        aim(game, goal);
        const h = Math.min(height(from), height(to));
        const chunk = h > 2000 ? 60 : 15;
        game.step(chunk, { throttle: Math.min(1, distance / 3 / game.speedLimit(h)) });
        steps += chunk;
        const where = `${(steps / 60).toFixed(0)} s out from ${from.name}`;
        run.doing(where);
        finite(where);
        const { position, velocity } = game.ship();
        top = Math.max(top, velocity.length());
        if (game.reference() !== references.at(-1)) {references.push(game.reference());}
        distance = distanceBetween(goal, position);
        await frame(where);
    }
    const time = steps / 60;
    if (!(distance <= 1)) {throw new Error(`still ${distance.toFixed(0)} m from 50 m above ${to.name} after ${time.toFixed(0)} s`);}
    const handed = references.join(" → ");
    if (handed !== `${from.name} → ${to.name}`) {run.fail(`the reference went ${handed} on the way to ${to.name}`);}
    run.report(`${from.name} to ${to.name}, 50 m to 50 m, in ${time.toFixed(1)} s of simulation, top speed ${(top / 1000).toFixed(0)} km/s`);
}

// Rests level over a planet and watches the ground.
async function restOver(run: CheckRun, { settle, rest }: Flight, planet: Body): Promise<void>
{
    const { game } = run;
    const where = `resting above ${planet.name}`;
    run.doing(where);
    const ship = game.ship();
    const { x, y, z } = towards(planet.centre, ship.position);
    const up = ship.velocity.clone().set(0, 1, 0);
    ship.orientation.setFromUnitVectors(up, up.clone().set(x, y, z));
    ship.velocity.set(0, 0, 0);
    ship.spin.set(0, 0, 0);
    game.poseShip(ship);
    game.step(120);
    await settle(where);
    const drift = await rest(where);
    run.report(`${where}: ground point ahead held to ${drift.toFixed(3)} px`);
}
