import assert from "node:assert/strict";
import { test } from "node:test";
import { Euler, Quaternion, Vector3 } from "three/webgpu";

import { bankTuning } from "../src/bank.ts";
import { bankAngle, fixedStep, heightAboveGround, makeShip, settleReference, stepShip } from "../src/flight.ts";
import { speedLimit } from "../src/speed.ts";
import { desert, groundPoint, home, moon, relative } from "../src/system.ts";

// Assisted flight's left/right: in air it banks and the bank turns the ship, level and without
// skidding; let go, the wings level; pulled, the turn tightens. Without air and above it the plane
// style goes on banking and the classic style yaws flat, as both do at a hover. Every flight starts
// over a planet's north pole, level unless it says otherwise.

const degrees = 180 / Math.PI;
const assisted = { mode: "assisted", steering: "plane", gravity: true, air: true };
const classic = { ...assisted, steering: "classic" };

function level(body, height, speed = speedLimit(height))
{
    const ground = groundPoint(body, { x: body.position.x, y: body.position.y + body.radius, z: body.position.z });
    const ship = makeShip({ x: ground.x, y: ground.y + height, z: ground.z });
    settleReference(ship.position);
    ship.velocity.set(0, 0, -speed);
    return ship;
}

function fly(ship, seconds, input, settings = assisted, each = () => false)
{
    const steps = Math.round(seconds / fixedStep);
    for (let i = 1; i <= steps; i++)
    {
        stepShip(ship, { pitch: 0, yaw: 0, roll: 0, strafe: 0, lift: 0, throttle: 1, ...input }, settings);
        if (each()) {return i * fixedStep;}
    }
    return seconds;
}

const nose = ship => new Vector3(0, 0, -1).applyQuaternion(ship.orientation);
const bank = ship => bankAngle(ship) * degrees;

function altitude(body, ship)
{
    const { x, y, z } = relative(body, ship.position);
    return Math.hypot(x, y, z) - body.radius;
}

/** Flies a full turn and returns its time, the height gained, the steepest bank and the largest angle between nose and velocity. */
function fullTurn(body, height, input, settings = assisted)
{
    const ship = level(body, height);
    const start = altitude(body, ship);
    let turned = 0;
    let steepest = 0;
    let slip = 0;
    let last = nose(ship);
    const time = fly(ship, 60, input, settings, () =>
    {
        const next = nose(ship);
        // The pole is straight up, so headings are angles in the x-z plane.
        turned += Math.atan2(last.z * next.x - last.x * next.z, last.x * next.x + last.z * next.z);
        last = next;
        steepest = Math.max(steepest, Math.abs(bank(ship)));
        slip = Math.max(slip, next.angleTo(ship.velocity) * degrees);
        return Math.abs(turned) >= 2 * Math.PI;
    });
    return { time, gained: altitude(body, ship) - start, steepest, slip, right: turned < 0 };
}

test("in air, left/right banks and turns level, without skidding, at 50 m and 3 km", () =>
{
    for (const [height, fastest, slowest, settings] of [[50, 10, 15, assisted], [3000, 18, 25, assisted], [50, 10, 15, classic], [3000, 18, 25, classic]])
    {
        for (const yaw of [1, -1])
        {
            const { time, gained, steepest, slip, right } = fullTurn(home, height, { yaw }, settings);
            assert.equal(right, yaw > 0, "it turns the way it banks");
            assert.ok(time > fastest && time < slowest, `a turn at ${height} m takes ${time.toFixed(1)} s`);
            assert.ok(Math.abs(steepest - bankTuning.bank * degrees) < 2, `it banks ${steepest.toFixed(1)}°`);
            assert.ok(Math.abs(gained) < Math.max(5, height * 0.03), `it gains ${gained.toFixed(1)} m at ${height} m`);
            assert.ok(slip < 2, `it skids by ${slip.toFixed(1)}°`);
        }
    }
});

test("pulling up in a bank tightens the turn", () =>
{
    for (const height of [50, 3000])
    {
        const plain = fullTurn(home, height, { yaw: 1 });
        const pulled = fullTurn(home, height, { yaw: 1, pitch: 1 });
        assert.ok(pulled.time < plain.time / 2, `${pulled.time.toFixed(1)} s pulled, ${plain.time.toFixed(1)} s not`);
        assert.ok(pulled.steepest > plain.steepest + 15 && pulled.steepest < 95, `it banks ${pulled.steepest.toFixed(1)}°`);
    }
});

test("the roll into a bank is quick, and let go the wings level from 60° without overshoot", () =>
{
    const ship = level(home, 1000);
    const into = fly(ship, 3, { yaw: 1 }, assisted, () => bank(ship) > 50);
    assert.ok(into < 0.8, `it takes ${into.toFixed(2)} s to bank 50°`);
    fly(ship, 2, { yaw: 1 });
    let lowest = Infinity;
    let levelled = 0;
    fly(ship, 2, {}, assisted, () =>
    {
        lowest = Math.min(lowest, bank(ship));
        if (Math.abs(bank(ship)) > 2) {levelled += fixedStep;}
        return false;
    });
    assert.ok(levelled < 1.2, `the wings take ${levelled.toFixed(2)} s to level`);
    assert.ok(lowest > -2, `they overshoot to ${lowest.toFixed(1)}°`);
    assert.ok(Math.abs(ship.turnRate) < 0.001, "and the turn stops");
});

test("in the classic style without air, and in both at a hover and in Newtonian flight, left/right doesn't bank", () =>
{
    const flights = [
        ["on the Moon", level(moon, 1000), {}, classic],
        ["above the air", level(home, 70_000), {}, classic],
        ["above the desert planet's air", level(desert, 70_000), {}, classic],
        ["with the air off", level(home, 1000), {}, { ...classic, air: false }],
        ["at a hover in the classic style", level(home, 200, 0), { throttle: 0 }, classic],
        ["at a hover over the Moon", level(moon, 200, 0), { throttle: 0 }],
        ["at a hover", level(home, 200, 0), { throttle: 0 }],
        ["in Newtonian flight", level(home, 1000), {}, { ...assisted, mode: "newtonian" }],
    ];
    for (const [where, ship, input, settings] of flights)
    {
        settleReference(ship.position);
        fly(ship, 2, { yaw: 1, ...input }, settings);
        // Fast and high up, the horizon itself leans a little along the way.
        assert.ok(Math.abs(bank(ship)) < 3, `it banks ${bank(ship).toFixed(1)}° ${where}`);
        assert.equal(ship.turnRate, 0, where);
        assert.ok(ship.spin.y < -0.55, `it yaws at ${ship.spin.y.toFixed(2)} rad/s ${where}`);
    }
});

test("in the plane style the ship banks to turn without air too, at the same rate at every speed", () =>
{
    for (const [body, height] of [[moon, 50], [moon, 3000], [home, 40_000]])
    {
        const { time, steepest, slip, right } = fullTurn(body, height, { yaw: 1 });
        assert.ok(right && time > 11 && time < 14, `a turn over ${body.name} at ${height} m takes ${time.toFixed(1)} s`);
        assert.ok(Math.abs(steepest - bankTuning.bank * degrees) < 2, `it banks ${steepest.toFixed(1)}°`);
        assert.ok(slip < 2, `it skids by ${slip.toFixed(1)}°`);
        assert.ok(fullTurn(body, height, { yaw: 1, pitch: 1 }).time < time / 2, "pulling tightens it");
    }
});

test("in space the plane style banks against the ship's own level, whichever way it points", () =>
{
    for (const pitch of [0, -90, 90, 40])
    {
        const ship = level(home, 2_000_000);
        ship.orientation.setFromEuler(new Euler(pitch / degrees, 0, 0.7));
        ship.velocity.applyQuaternion(ship.orientation);
        const top = () => new Vector3(0, 1, 0).applyQuaternion(ship.orientation);
        const [nose0, top0] = [nose(ship), top()];
        fly(ship, 3, { yaw: 1 });
        assert.ok(Math.abs(top().angleTo(top0) * degrees - 60) < 1, "it banks 60° from where it was level");
        assert.ok(nose(ship).angleTo(nose0) > 1, "and turns");
        fly(ship, 2, {});
        assert.ok(top().angleTo(top0) < 0.02, "let go, it rolls back to its level");

        // A free roll takes the level along: the ship stays where it is let go.
        const nose1 = nose(ship);
        fly(ship, 1.5, { roll: 1 });
        const let1 = top();
        fly(ship, 2, {});
        assert.ok(top().angleTo(top0) > 1.5, "a free roll isn't undone");
        assert.ok(top().angleTo(let1) * degrees < 25, "it only coasts out");
        assert.ok(nose(ship).angleTo(nose1) * degrees < 2, "and keeps its aim");
    }
});

test("a full barrel roll let go near the ground just stops level", () =>
{
    for (const body of [home, moon])
    {
        const ship = level(body, 1500);
        fly(ship, 4.7, { roll: 1 });
        fly(ship, 1.5, {});
        assert.ok(Math.abs(bank(ship)) < 2, `it ends banked ${bank(ship).toFixed(1)}° over ${body.name}`);
    }
});

test("a barrel roll keeps its heading and a loop comes back round", () =>
{
    for (const [name, input] of [["roll", { roll: 1 }], ["loop", { pitch: 1 }]])
    {
        const ship = level(home, 1500);
        let upsideDown = false;
        fly(ship, 4, input, assisted, () =>
        {
            upsideDown ||= Math.abs(bank(ship)) > 170;
            return false;
        });
        assert.ok(upsideDown, `the ${name} goes upside down`);
        fly(ship, 3.2, input);
        assert.ok(Math.abs(nose(ship).x) < 0.05, `the ${name} keeps its plane`);
    }
});

test("turning hard low over the ground never touches it", () =>
{
    const ship = level(home, 50);
    ship.orientation.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.15));
    let lowest = Infinity;
    for (let i = 0; i < 20; i++)
    {
        fly(ship, 2, { yaw: i % 2 ? 1 : -1 }, assisted, () =>
        {
            lowest = Math.min(lowest, heightAboveGround(ship.position));
            return false;
        });
    }
    assert.ok(lowest > 4, `it comes down to ${lowest.toFixed(1)} m`);
});
