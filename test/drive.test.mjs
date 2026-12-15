import assert from "node:assert/strict";
import { test } from "node:test";
import { Vector3 } from "three/webgpu";

import { driveTuning, makeBoost, stepBoost, thrusters, topSpeed } from "../src/drive.ts";
import { boostMeter, fixedStep, makeShip, settleReference, stepShip } from "../src/flight.ts";
import { speedLimit, thrustAcceleration } from "../src/speed.ts";
import { home } from "../src/system.ts";

// The combat drive and flight assist: FA on brings drift to zero, FA off keeps momentum, the cap
// holds and the boost lifts it for a while, then cools down. Every flight starts in space, 1,000 km
// over the home planet's north pole.

const combat = { mode: "assisted", drive: "combat", steering: "classic", gravity: true, air: true };
const unassisted = { ...combat, mode: "newtonian" };
const idle = { pitch: 0, yaw: 0, roll: 0, strafe: 0, lift: 0, throttle: 0 };

function inSpace(velocity = new Vector3())
{
    const ship = makeShip({ x: home.position.x, y: home.position.y + home.radius + 1_000_000, z: home.position.z });
    settleReference(ship.position);
    ship.velocity.copy(velocity);
    return ship;
}

function fly(ship, seconds, input, settings)
{
    for (let i = 0; i < Math.round(seconds / fixedStep); i++) {stepShip(ship, { ...idle, ...input }, settings);}
}

const nose = ship => new Vector3(0, 0, -1).applyQuaternion(ship.orientation);

test("with flight assist on, drift dies away: a sideways slide and the speed kept from before a turn", () =>
{
    const sliding = inSpace(new Vector3(250, 0, 0));
    fly(sliding, 10, {}, combat);
    assert.ok(sliding.velocity.length() < 0.5, `it still drifts at ${sliding.velocity.length().toFixed(2)} m/s`);

    // Flying ahead at the cap, then turned a quarter: the old speed is now all sideways.
    const turned = inSpace(new Vector3(0, 0, -driveTuning.cap));
    turned.orientation.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
    fly(turned, 12, { throttle: 0.5 }, combat);
    const ahead = turned.velocity.dot(nose(turned));
    const drift = turned.velocity.clone().addScaledVector(nose(turned), -ahead).length();
    assert.ok(drift < 0.5, `it drifts sideways at ${drift.toFixed(2)} m/s`);
    assert.ok(Math.abs(ahead - driveTuning.cap / 2) < 1, `it flies ${ahead.toFixed(1)} m/s ahead`);
});

test("with flight assist off, momentum is kept: coasting, turning and after a burn", () =>
{
    const coasting = { ...unassisted, gravity: false, air: false };
    const ship = inSpace(new Vector3(120, -40, -200));
    const start = ship.velocity.clone();
    const from = { ...ship.position };
    fly(ship, 10, { pitch: 1, yaw: 0.5 }, coasting);
    assert.ok(ship.velocity.distanceTo(start) < 1e-9, "turning doesn't change the velocity");
    const moved = new Vector3(ship.position.x - from.x, ship.position.y - from.y, ship.position.z - from.z);
    assert.ok(moved.distanceTo(start.clone().multiplyScalar(10)) < 1e-3, "it moves on in a straight line");

    // A one-second burn ahead adds the main engines' push along the nose, and then it stays.
    const burning = inSpace();
    fly(burning, 1, { throttle: 1 }, coasting);
    const gained = burning.velocity.length();
    assert.ok(Math.abs(gained - driveTuning.main) < 1, `a second's burn gives ${gained.toFixed(1)} m/s`);
    fly(burning, 5, { yaw: 1 }, coasting);
    assert.ok(Math.abs(burning.velocity.length() - gained) < 1e-9, "the speed is kept after the burn");
});

test("the combat drive holds its cap, and thrusts hardest ahead", () =>
{
    const ship = inSpace();
    fly(ship, 3, { throttle: 1 }, combat);
    const quick = ship.velocity.length();
    fly(ship, 20, { throttle: 1 }, combat);
    assert.ok(quick > 0.9 * driveTuning.cap, `full throttle reaches ${quick.toFixed(0)} m/s in 3 s`);
    assert.ok(Math.abs(ship.velocity.length() - driveTuning.cap) < 0.5, `it settles at ${ship.velocity.length().toFixed(1)} m/s`);

    const unassistedShip = inSpace();
    fly(unassistedShip, 30, { throttle: 1 }, unassisted);
    assert.ok(unassistedShip.velocity.length() <= driveTuning.cap + 1, `without assist it stops at ${unassistedShip.velocity.length().toFixed(1)} m/s`);

    const limits = thrusters(1_000_000, "combat", 0, false, {});
    assert.ok(limits.forward > limits.reverse && limits.reverse > limits.lateral, "main engines beat reverse, reverse beats the sides");
    const slide = inSpace();
    fly(slide, 1, { strafe: 1 }, { ...unassisted, gravity: false, air: false });
    assert.ok(Math.abs(slide.velocity.length() - driveTuning.lateral) < 1, `a second's slide gives ${slide.velocity.length().toFixed(1)} m/s`);
});

test("the boost lifts the cap until the meter runs dry, then cools down until full", () =>
{
    const ship = inSpace(new Vector3(0, 0, -driveTuning.cap));
    fly(ship, driveTuning.boostTime - 0.5, { throttle: 1, boost: true }, combat);
    assert.ok(ship.velocity.length() > 0.95 * driveTuning.boostCap, `boosting reaches ${ship.velocity.length().toFixed(0)} m/s`);
    assert.ok(ship.velocity.length() <= driveTuning.boostCap + 0.5, "never past the boost's cap");
    fly(ship, 1, { throttle: 1, boost: true }, combat);
    assert.equal(boostMeter().cooling, true, "an empty meter cools down");
    fly(ship, 6, { throttle: 1, boost: true }, combat);
    assert.ok(Math.abs(ship.velocity.length() - driveTuning.cap) < 1, `held while cooling, it falls back to ${ship.velocity.length().toFixed(1)} m/s`);

    const meter = makeBoost();
    let time = 0;
    while (stepBoost(meter, true, fixedStep)) {time += fixedStep;}
    assert.ok(Math.abs(time - driveTuning.boostTime) < 0.05, `a full meter boosts ${time.toFixed(2)} s`);
    let cooling = 0;
    while (!stepBoost(meter, true, fixedStep)) {cooling += fixedStep;}
    const expected = driveTuning.rechargeDelay + driveTuning.rechargeTime;
    assert.ok(Math.abs(cooling - expected) < 0.1, `it cools down for ${cooling.toFixed(2)} s`);
});

test("near the ground the height's limit stays below the cap, and the cruise drive is the old one", () =>
{
    for (const height of [0, 50, 1000, 10_000, 1e7])
    {
        assert.equal(topSpeed(height, "cruise"), speedLimit(height));
        assert.equal(topSpeed(height, "combat"), Math.min(speedLimit(height), driveTuning.cap));
        assert.ok(topSpeed(height, "combat", true) <= driveTuning.boostCap);
        const even = thrusters(height, "cruise", 0, false, {});
        assert.deepEqual(Object.values(even), Array(4).fill(thrustAcceleration(height)));
        const thick = thrusters(height, "combat", 1, false, {});
        assert.deepEqual(Object.values(thick), Array(4).fill(thrustAcceleration(height)), "in thick air the thrust is even, as for flying on the wings");
    }
    assert.ok(topSpeed(50, "combat") < 100, "low down the valley speed still holds");
});
