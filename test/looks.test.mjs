import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { Quaternion, Vector3 } from "three/webgpu";

import { createHudMotion } from "../src/hud-motion.ts";
import { defaultLook, lookNames, looks, readLook, worded } from "../src/looks.ts";

// The HUD's looks as data, and how the instruments of the moving ones sweep in and sway.

/** The hue of a #rrggbb colour in degrees. */
function hue(colour)
{
    const [r, g, b] = [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16));
    return (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180 / Math.PI + 360) % 360;
}

test("target, traffic, lock, shield, caution and danger each have a colour of their own", () =>
{
    for (const name of lookNames)
    {
        // Traffic and the lock share one: the lock is told apart by its diamond.
        const roles = ["hud", "hudTarget", "hudTraffic", "hudShield", "hudCaution", "hudDanger"];
        // The green look has always had one amber for the target and for caution.
        const apart = name === "green" ? roles.filter(role => role !== "hudCaution") : roles;
        const hues = apart.map(role => hue(looks[name].colours[role]));
        hues.forEach((a, i) => { hues.slice(i + 1).forEach((b, j) =>
        {
            const between = Math.abs((a - b + 540) % 360 - 180);
            assert.ok(between >= 12, `${name}: ${apart[i]} and ${apart[i + 1 + j]} are ${between.toFixed(0)}° apart`);
        }); });
    }
});

test("a look is found by its name only, and its files are there", () =>
{
    assert.equal(lookNames[0], defaultLook);
    assert.equal(readLook("rally"), "rally");
    for (const name of ["", "Rally", "toString", null, undefined, 3]) {assert.equal(readLook(name), undefined);}
    for (const { typeface } of Object.values(looks))
    {
        for (const file of Object.values(typeface?.files ?? {})) {assert.ok(existsSync(new URL(file)), file);}
        if (typeface) {assert.ok(existsSync(new URL(`../public/${typeface.name.toLowerCase()}-license.txt`, import.meta.url)), typeface.name);}
    }
    assert.equal(worded(looks.green, "Liftoff"), "LIFTOFF");
    assert.equal(worded(looks.blend, "town"), "Town");
});

/** Flies for a while at a steady acceleration (in the world) and turn rate, and returns the motion. */
function fly({ acceleration = [0, 0, 0], spin = [0, 0, 0], orientation = new Quaternion(), still = false })
{
    const motion = createHudMotion();
    const push = new Vector3(...acceleration);
    for (let i = 0; i <= 120; i++)
    {
        const time = i / 60;
        motion.step({ velocity: push.clone().multiplyScalar(time), orientation, spin: new Vector3(...spin) }, time, time * 1000, still);
    }
    return motion;
}

test("the instruments lag behind the ship's own acceleration and turns, within limits", () =>
{
    assert.deepEqual(fly({}).sway(), { x: 0, y: 0 });
    // Ahead is -z, right is x and up is y; down on the canvas is positive.
    assert.ok(fly({ acceleration: [0, 0, -30] }).sway().y < -1);
    assert.ok(fly({ acceleration: [0, 0, 30] }).sway().y > 1);
    assert.ok(fly({ acceleration: [30, 0, 0] }).sway().x < -1);
    // Facing along x, the same push is one ahead.
    const turned = fly({ acceleration: [30, 0, 0], orientation: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.PI / 2) }).sway();
    assert.ok(Math.abs(turned.x) < 0.01 && turned.y < -1);
    // A turn to the left takes them right.
    assert.ok(fly({ spin: [0, 1, 0] }).sway().x > 1);
    const { x, y } = fly({ acceleration: [1e6, -1e6, 1e6], spin: [3, 3, 3] }).sway();
    assert.ok(Math.abs(x) <= 13 && Math.abs(y) <= 13);
});

test("they sweep in once within about a second, and rest with less motion or after a jump", () =>
{
    const motion = createHudMotion();
    const ship = { velocity: new Vector3(), orientation: new Quaternion(), spin: new Vector3() };
    motion.step(ship, 0, 5000, false);
    assert.equal(motion.sweep(), 0);
    motion.step(ship, 1, 9000, false);
    assert.ok(motion.sweep() < 0.1, "a slow first frame");
    for (let i = 1; i <= 80; i++) {motion.step(ship, 1 + i / 60, 9000 + i * 1000 / 60, false);}
    assert.equal(motion.sweep(), 1);
    motion.step({ ...ship, velocity: new Vector3(1e5, 0, 0) }, 10, 20_000, false);
    assert.deepEqual(motion.sway(), { x: 0, y: 0 });
    assert.deepEqual(fly({ acceleration: [30, 30, 30], still: true }).sway(), { x: 0, y: 0 });
});
