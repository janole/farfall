import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { armedPadActions, controlGroups, keyName, padActions, padName, padStart } from "../src/key-table.ts";
import { makePadReader } from "../src/menu-pad.ts";

const controls = controlGroups.flatMap(group => group.controls);
const down = (...buttons) => Array.from({ length: 16 }, (_, i) => buttons.includes(i));

test("the table names every key and gamepad button once", () =>
{
    const keys = controls.flatMap(({ keys }) => keys);
    const buttons = controls.filter(({ armed }) => !armed).flatMap(({ pad = [] }) => pad);
    const armed = controls.filter(control => control.armed).flatMap(({ pad = [] }) => pad);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(new Set(buttons).size, buttons.length);
    assert.equal(new Set(armed).size, armed.length);
    // All sixteen buttons of the standard mapping do something.
    assert.deepEqual(buttons.filter(Number.isInteger).toSorted((a, b) => a - b), Array.from({ length: 16 }, (_, i) => i));
    // Every key the sources read is in it: Shift stands for both of its keys.
    for (const file of ["controls.ts", "hud.ts"])
    {
        const source = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
        for (const [, code] of source.matchAll(/"((?:Key|Digit|Arrow|Shift)[A-Z0-9]\w*|Shift\w+|Space|Comma)"/g)) {assert.ok(keys.includes(code.replace(/^Shift.*/, "Shift")), `${code} is missing`);}
    }
});

test("each action has a key and a button of its own", () =>
{
    for (const { does, keys, pad = [], actions = [] } of controls)
    {
        if (!actions.length) {continue;}
        assert.equal(actions.length, keys.filter(key => !/button$|^Wheel$/.test(key)).length, does);
        assert.ok(pad.length === 0 || pad.length === actions.length, does);
    }
});

test("the weapons take their gamepad buttons only while they are at hand", () =>
{
    assert.deepEqual([8, 12, 13, 1].map(button => padActions.get(button)), ["gravity", "follow", "formation", "air"]);
    assert.deepEqual([8, 12, 13, 1].map(button => armedPadActions.get(button)), ["missile", "gun", "flares", undefined]);
    assert.equal(armedPadActions.get(11), "drive");
});

test("keys and buttons read as they are printed", () =>
{
    assert.deepEqual(["KeyW", "Digit5", "ArrowUp", "Escape", "Shift", "Click"].map(keyName), ["W", "5", "↑", "Esc", "Shift", "Click"]);
    assert.deepEqual([0, padStart, 15, "Right stick"].map(padName), ["A", "Start", "D-pad →", "Right stick"]);
});

test("a gamepad button counts once, and a held direction repeats", () =>
{
    const read = makePadReader();
    assert.deepEqual(read(down(0, padStart), 0), ["start", "choose"]);
    assert.deepEqual(read(down(0, padStart), 5000), []);
    assert.deepEqual(read(down(), 5010), []);
    assert.deepEqual(read(down(1), 5020), ["back"]);
    assert.deepEqual(read([], 5030), []);

    const presses = [];
    for (let now = 6000; now <= 7000; now += 10) {presses.push(...read(down(13), now));}
    // At once, after 400 ms, then every 110 ms.
    assert.deepEqual(presses, Array(7).fill("ArrowDown"));
});
