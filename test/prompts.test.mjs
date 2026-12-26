import assert from "node:assert/strict";
import { test } from "node:test";

import { capOf, controlGroups } from "../src/key-table.ts";
import { createPrompts, promptParts } from "../src/prompts.ts";

// Which key prompts show when, and that each names the key and the gamepad button that does it.

const flying = { mode: "full", captured: true, onPad: false, flying: false, used: [], landed: false, approach: null, lock: "none", armed: false, threatened: false, step: 0.1 };
const over = { away: 0.5, height: 60, drift: 5 };

/** One visit: call it with what changes from flying along and for how many seconds. */
function visit(always = {})
{
    const choose = createPrompts();
    return (changes = {}, seconds = 0.1) =>
    {
        let shown = [];
        for (let i = 0; i < Math.round(seconds * 10); i++) {shown = choose({ ...flying, ...always, ...changes });}
        return shown;
    };
}

/** A visit whose start is over. */
function later(always)
{
    const run = visit(always);
    run({}, 10);
    return run;
}

test("the start's keys wait for the pilot and then stay for nine seconds", () =>
{
    const run = visit();
    assert.deepEqual(run({ captured: false }, 60), ["click", "throttle", "roll"]);
    assert.deepEqual(run({}, 8.8), ["throttle", "roll"]);
    assert.deepEqual(run({}, 0.4), []);
    assert.deepEqual(run({ captured: false }), ["click"]);

    const byKeys = visit({ captured: false });
    byKeys({ flying: true });
    assert.deepEqual(byKeys({}, 8.7), ["click", "throttle", "roll"]);
    assert.deepEqual(byKeys({}, 0.4), ["click"]);
});

test("a key of the start leaves with its row once used", () =>
{
    for (const key of ["throttleUp", "throttleDown", "zeroThrottle"])
    {
        const run = visit();
        assert.deepEqual(run({ used: [key] }), ["roll"]);
        assert.deepEqual(run(), ["roll"]);
    }
    assert.deepEqual(visit()({ used: ["rollRight"] }), ["throttle"]);
});

test("the click shows until the mouse is captured, but not with a gamepad in use, and without the HUD only the first time", () =>
{
    const off = visit({ mode: "off" });
    assert.deepEqual(off({ captured: false }, 30), ["click"]);
    assert.deepEqual(off(), []);
    assert.deepEqual(off({ captured: false }), []);
    assert.deepEqual(later({ mode: "minimal" })({ captured: false }), ["click"]);
    assert.deepEqual(visit()({ captured: false, onPad: true }), ["throttle", "roll"]);
});

test("at most three show, the one that fits the moment before the start's", () =>
{
    assert.deepEqual(visit()({ captured: false, lock: "lock" }), ["click", "follow", "throttle"]);
    assert.deepEqual(visit()({ lock: "lock" }), ["follow", "throttle", "roll"]);
});

test("a landing: sink until touchdown, then take off, and neither again once used", () =>
{
    const run = later();
    assert.deepEqual(run({ approach: over }), ["sink"]);
    assert.deepEqual(run({ approach: over, used: ["sink"] }, 5), ["sink"]);
    assert.deepEqual(run({ approach: { ...over, height: 2 }, landed: true }, 5), ["takeOff"]);
    // The ship has left the ground by the end of the frame that reads the key.
    assert.deepEqual(run({ approach: { ...over, height: 2 }, used: ["rise"] }), []);
    run();
    assert.deepEqual(run({ approach: over }), []);
    assert.deepEqual(run({ landed: true }), []);
});

test("taking off doesn't ask for a landing until the ship has left the pad", () =>
{
    const run = later();
    run({ approach: over, landed: true });
    assert.deepEqual(run({ approach: over }, 10), []);
    assert.deepEqual(run({ approach: { ...over, height: 140 } }), []);
    assert.deepEqual(run({ approach: { ...over, height: 200 } }), []);
    assert.deepEqual(run({ approach: over }), ["sink"]);
});

test("slow and low over a pad has a margin, so it doesn't flicker, and flying past is neither", () =>
{
    for (const past of [{ away: 1.2 }, { height: 130 }, { drift: 20 }])
    {
        const run = later();
        assert.deepEqual(run({ approach: { ...over, ...past } }), []);
        assert.deepEqual(run({ approach: over }), ["sink"]);
        assert.deepEqual(run({ approach: { ...over, ...past } }), ["sink"]);
    }
    for (const gone of [{ away: 1.6 }, { height: 160 }, { drift: 26 }])
    {
        const run = later();
        run({ approach: over });
        assert.deepEqual(run({ approach: { ...over, ...gone } }), []);
    }
});

test("throttle, rise and sink elsewhere leave the landing's prompts for when they matter", () =>
{
    const run = later();
    run({ used: ["throttleUp", "sink", "rise"] }, 5);
    assert.deepEqual(run({ approach: over }), ["sink"]);
    assert.deepEqual(run({ landed: true }), ["takeOff"]);
});

test("a lock asks to follow, following to fly alongside, each until used", () =>
{
    const run = later();
    assert.deepEqual(run({ lock: "lock" }), ["follow"]);
    assert.deepEqual(run({ lock: "lock", approach: over }), ["sink"]);
    assert.deepEqual(run({ lock: "approach", used: ["follow"] }), ["alongside"]);
    assert.deepEqual(run({ lock: "follow" }), ["alongside"]);
    assert.deepEqual(run({ lock: "formation", used: ["formation"] }), []);
    assert.deepEqual(run({ lock: "follow" }), []);
    assert.deepEqual(run({ lock: "lock" }), []);
});

test("in a fight: fire at a lock, flares when a missile comes, and on a gamepad nothing about following", () =>
{
    const run = later({ armed: true });
    assert.deepEqual(run(), []);
    assert.deepEqual(run({ lock: "lock" }), ["fire"]);
    assert.deepEqual(run({ lock: "lock", threatened: true, approach: over }), ["flares"]);
    assert.deepEqual(run({ lock: "lock", used: ["fire"] }), ["follow"]);
    assert.deepEqual(run({ lock: "lock", onPad: true }), []);
    assert.deepEqual(run({ threatened: true, used: ["flares"] }), []);
});

test("the minimal HUD keeps the landing's prompts, and none show without it", () =>
{
    const states = [[{ approach: over }, "sink"], [{ landed: true }, "takeOff"], [{ lock: "lock" }], [{ lock: "follow" }], [{}]];
    for (const [state, ...minimal] of states)
    {
        assert.deepEqual(visit({ mode: "minimal" })(state), minimal);
        assert.deepEqual(visit({ mode: "off" })(state), []);
    }
});

test("each prompt names its keys and its gamepad buttons", () =>
{
    const caps = onPad => Object.fromEntries(Object.entries(promptParts).map(([id, parts]) => [id, parts.flatMap(({ asks }) => asks.map(ask => capOf(ask, onPad))).join(" ")]));
    assert.deepEqual(caps(false), { click: "Click", sink: "F", takeOff: "W R", follow: "J", alongside: "U", fire: "Space", flares: "O", throttle: "W S X", roll: "Q E" });
    assert.deepEqual(caps(true), { click: "Click", sink: "Left stick ↓", takeOff: "RT Left stick ↑", follow: "D-pad ↑", alongside: "D-pad ↓", fire: "B", flares: "D-pad ↓", throttle: "RT LT X", roll: "LB RB" });
});

test("the controls answer to the keys, buttons and stick the prompts name", async () =>
{
    const listeners = {};
    let pad = null;
    const page = {
        window: { addEventListener: (type, listener) => { listeners[type] = listener; } },
        document: { addEventListener: () => {} },
        navigator: { getGamepads: () => [pad] },
    };
    const before = Object.keys(page).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
    for (const [name, value] of Object.entries(page)) {Object.defineProperty(globalThis, name, { value, configurable: true });}
    try
    {
        const { heldControls, padInUse, readInput, startControls } = await import("../src/controls.ts");
        startControls({ addEventListener: () => {} });
        const read = armed =>
        {
            readInput(1 / 60, 0, true, armed);
            return heldControls();
        };
        const connect = (axes, ...down) => ({ connected: true, axes, buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: down.includes(i), value: Number(down.includes(i)) })) });
        const held = controlGroups.flatMap(({ controls }) => controls).filter(({ holds = [] }) => holds.length > 0 && !holds.includes("capture"));
        assert.equal(held.length, 4);
        for (const { keys, pad: buttons, holds, armed } of held)
        {
            for (const [i, hold] of holds.entries())
            {
                listeners.keydown({ code: keys[i], preventDefault: () => {} });
                assert.deepEqual(read(), [hold]);
                listeners.keyup({ code: keys[i] });
                if (typeof buttons[i] !== "number") {continue;}
                pad = connect([0, 0, 0, 0], buttons[i]);
                assert.deepEqual(read(armed), [hold]);
                if (armed) {assert.deepEqual(read(false), []);}
                pad = null;
                assert.deepEqual(read(), []);
            }
        }
        // Up is negative on a gamepad's sticks.
        pad = connect([0, -1, 0, 0]);
        assert.deepEqual(read(), ["rise"]);
        pad = connect([0, 1, 0, 0]);
        assert.deepEqual(read(), ["sink"]);

        assert.ok(padInUse());
        pad = null;
        read();
        assert.ok(!padInUse());
        pad = connect([0.05, 0, 0, 0]);
        read();
        assert.ok(!padInUse(), "a connected one that nobody touches");
    }
    finally
    {
        for (const [name, descriptor] of before)
        {
            if (descriptor) {Object.defineProperty(globalThis, name, descriptor);}
            else {delete globalThis[name];}
        }
    }
});
