import assert from "node:assert/strict";
import { test } from "node:test";

import { Quaternion, Vector3 } from "three/webgpu";

import { clearCombat, stepCombat, takeEvents } from "../src/combat/combat.ts";
import { copyShip, fixedStep, heightAboveGround, makeShip, settleReference, stepShip } from "../src/flight.ts";
import { encountersNear } from "../src/opponents/encounters.ts";
import { opponentsNow, opponentTuning, pirates, startFight } from "../src/opponents/opponents.ts";
import { isHostile, sampleRoute } from "../src/routes.ts";
import { shuttleCourse, shuttleTuning } from "../src/shuttle-course.ts";
import { groundHeight, home, moon, planets } from "../src/system.ts";
import { fighterRoutes, flying, roster } from "../src/traffic-roster.ts";
import { ownVitals, renewOwn, stepVitals } from "../src/vitals.ts";

const settings = { mode: "assisted", drive: "combat", steering: "classic", gravity: true, air: true };
const crew = (kind, skill) => ({ kind, skill });
let time = 1000;

function above(body, height, aside = 0)
{
    return { x: body.position.x + aside, y: body.position.y + body.radius + height, z: body.position.z };
}

/** Flies a ship straight on through a fight and calls back after each step until that returns true or the time is up. */
function fly(ship, seconds, after, throttle = 0.4)
{
    const previous = makeShip(ship.position);
    const input = { pitch: 0, yaw: 0, roll: 0, strafe: 0, lift: 0, throttle };
    settleReference(ship.position);
    for (let t = 0; t < seconds; t += fixedStep)
    {
        time += fixedStep;
        copyShip(ship, previous);
        stepShip(ship, input, settings);
        stepVitals(0, false, fixedStep);
        const said = [];
        stepCombat({ ship, previous, input, settings, time, announce: text => { said.push(text); }, comeBack: () => {} });
        if (after(t, said)) {return t;}
    }
    return seconds;
}

function begin(crews, height = 300_000, distance = 3000)
{
    clearCombat();
    renewOwn();
    takeEvents();
    const ship = makeShip(above(home, height));
    startFight(ship, crews, time, distance);
    return ship;
}

test("groups wait in the same places on every visit, and none where the game begins", () =>
{
    const spots = planets.flatMap(body => [1e5, 10 / 3 * body.radius].map(height => above(body, height)));
    const seen = spots.map(spot => encountersNear(spot, opponentTuning.wake));
    assert.deepEqual(spots.map(spot => encountersNear(spot, opponentTuning.wake)), seen);
    assert.equal(encountersNear(above(home, 2_000_000), opponentTuning.wake).length, 0);
    assert.ok(encountersNear(above(home, 100_000), opponentTuning.wake).length > 0);
    assert.ok(encountersNear(above(moon, 10 / 3 * moon.radius), opponentTuning.wake).length > 0);
    for (const { crews } of seen.flat())
    {
        assert.ok(crews.some(({ kind }) => isHostile(kind)));
        for (const { kind } of crews) {assert.ok(crews.filter(other => other.kind === kind).length <= fighterRoutes.filter(route => route.kind === kind).length);}
    }
    // The scattered ones are found from wherever one looks.
    const spot = { x: home.position.x + home.radius + 150_000, y: home.position.y, z: home.position.z };
    const wide = encountersNear(spot, 200_000);
    assert.ok(wide.length > 2);
    for (const { id, position } of wide) {assert.ok(encountersNear(position, 10_000).some(other => other.id === id));}
});

test("pirates keep to their place until the player comes near or is seen to shoot", () =>
{
    const ship = begin([crew("Wasp", "ace"), crew("Raider", "ace")], 300_000, 9000);
    fly(ship, 20, () => false, 0);
    assert.equal(pirates().fighting, false);
    assert.ok(opponentsNow().every(({ mode }) => mode === "patrol"));
    assert.ok(opponentsNow().every(({ position }) => new Vector3().copy(position).distanceTo(ship.position) > 6000));
    assert.equal(takeEvents().length, 0);
});

test("a group beats a ship that only flies straight on, aces much sooner than rookies, and holds back afterwards", () =>
{
    const times = ["rookie", "ace"].map(skill =>
    {
        const ship = begin([crew("Wasp", skill), crew("Wasp", skill), crew("Raider", skill)]);
        const end = fly(ship, 240, () => ownVitals().hull <= 0);
        assert.ok(end < 240, `${skill} never won`);
        // The step after, the player is known to be gone.
        fly(ship, 1, () => false);
        assert.equal(pirates().fighting, false);
        // Until it is back and can be harmed again.
        fly(ship, 7, () => false);
        return end;
    });
    assert.ok(times[1] * 1.5 < times[0], times.join(" "));
});

test("the same fight goes the same way each time", () =>
{
    const runs = [0, 1].map(() =>
    {
        time = 5000;
        const ship = begin([crew("Raider", "seasoned"), crew("Wasp", "rookie"), crew("Patrol", "seasoned")]);
        fly(ship, 30, () => false);
        return opponentsNow().map(({ position, hull, mode }) => [position.x, position.y, position.z, hull, mode]);
    });
    assert.deepEqual(runs[0], runs[1]);
});

test("patrols and pirates fight each other to an end, and the lost don't come back with the next look", () =>
{
    const ship = begin([crew("Wasp", "rookie"), crew("Patrol", "ace"), crew("Patrol", "ace")], 300_000, 4000);
    const said = [];
    const end = fly(ship, 240, (_, words) => { said.push(...words); return pirates().left === 0; }, 0);
    assert.ok(end < 240);
    assert.ok(said.some(text => text.includes("ALL CLEAR") || text.includes("GOT AWAY")));
    assert.equal(fighterRoutes.filter(route => isHostile(route.kind) && flying(route, time + 1e6)).length, 0);
});

test("six ships keep off each other and off the ground", () =>
{
    const crews = [crew("Raider", "ace"), crew("Raider", "seasoned"), crew("Wasp", "seasoned"), crew("Wasp", "rookie"), crew("Patrol", "ace"), crew("Patrol", "seasoned")];
    const ship = begin(crews, 6000);
    let knocks = 0;
    let lowest = Infinity;
    fly(ship, 60, () =>
    {
        for (const event of takeEvents()) {if (event.type === "hit" && event.harm === "crash") {knocks++;}}
        for (const { position } of opponentsNow()) {lowest = Math.min(lowest, heightAboveGround(position));}
        renewOwn();
        return false;
    });
    assert.ok(knocks <= 2, `${knocks} knocks`);
    assert.ok(lowest > 50, `${lowest} m`);
    clearCombat();
    assert.equal(opponentsNow().length, 0);
    assert.ok(roster.every(route => route.id < roster.length));
});

test("a shuttle comes down on its pad without a jump, stands there, and keeps clear of the ground", () =>
{
    const up = new Vector3(0.3, 0.8, 0.5).normalize();
    const { x, y, z } = home.position;
    const at = up.clone().multiplyScalar(home.radius);
    const pad = up.clone().multiplyScalar(home.radius + groundHeight(home, { x: x + at.x, y: y + at.y, z: z + at.z }));
    const course = shuttleCourse(home, pad, 0.3);
    const [position, velocity, before, orientation, turned] = [new Vector3(), new Vector3(), new Vector3(), new Quaternion(), new Quaternion()];
    const route = { ...fighterRoutes[0], kind: "Shuttle", course };
    let standing = 0;
    let was = false;
    const dt = 0.1;
    for (let t = 0; t < 2 * shuttleTuning.every; t += dt)
    {
        const here = course.here(t);
        course.sample(t, position, velocity, orientation);
        if (here && was)
        {
            assert.ok(position.distanceTo(before) <= Math.max(velocity.length() * dt * 1.5, 1.5), `jumps at ${t}`);
            assert.ok(orientation.angleTo(turned) < 0.06, `turns too fast at ${t}`);
        }
        if (here)
        {
            const height = position.distanceTo(home.position) - home.radius - groundHeight(home, position);
            assert.ok(height > 3, `${height} m at ${t}`);
            if (velocity.length() < 0.01 && Math.abs(position.distanceTo(home.position) - pad.length() - shuttleTuning.stands) < 0.01) {standing += dt;}
        }
        sampleRoute(route, t, before);
        assert.ok(before.equals(position));
        turned.copy(orientation);
        was = here;
    }
    assert.ok(standing > shuttleTuning.stay);
});
