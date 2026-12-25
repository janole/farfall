import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { drawEdge, overlap } from "../src/hud-callouts.ts";
import { lookNames, looks } from "../src/looks.ts";

// The arrows at the window's edge with their lines: clear of the instruments and of each other.

const s = 0.8;
const free = { bottom: 100, corner: null, arc: null, foot: null, prompts: null };
const target = ["Moon", "12,345 km", "CLS +1234 m/s", "ETA 2:16"];
const place = ["Sorano", "Town · 9022 m"];
const apart = (a, b, room) => !overlap(a, { left: b.left - room, right: b.right + room, top: b.top - room, bottom: b.bottom + room });

beforeEach(() => { Object.assign(globalThis, { innerWidth: 1280, innerHeight: 720 }); });
afterEach(() => { delete globalThis.innerWidth; delete globalThis.innerHeight; });

/** A pen that keeps the texts it writes and the angles it turns by. */
function listPen(name)
{
    const [texts, angles] = [[], []];
    const write = value => { texts.push(value); };
    return { texts, angles, style: () => looks[name], measure: (value, size) => value.length * size * 0.55, text: write, plate: write, turned: (_x, _y, angle) => { angles.push(angle); } };
}

test("a settlement's label makes way for the target's along the edge and keeps its name and angle", () =>
{
    for (const name of lookNames)
    {
        for (let turn = 0; turn < 360; turn += 5)
        {
            const [x, y] = [Math.cos(turn * Math.PI / 180) * 3000, Math.sin(turn * Math.PI / 180) * 3000];
            const pen = listPen(name);
            const taken = drawEdge(pen, x, y, target, s, free, "hudTarget");
            const rect = drawEdge(pen, x * 1.02, y * 0.98, place, s, free, "hudTarget", taken);
            assert.ok(apart(rect, taken, 8 * s), `${name} at ${turn}°`);
            assert.deepEqual(pen.texts, [...target, place[0]]);
            assert.equal(pen.angles[1], Math.atan2(y * 0.98, x * 1.02));
        }
    }
});

test("labels far from each other keep their places and lines", () =>
{
    const pen = listPen("blend");
    const alone = drawEdge(pen, -3000, 100, place, s, free, "hudTarget");
    const taken = drawEdge(pen, 3000, 100, target, s, free, "hudTarget");
    assert.deepEqual(drawEdge(pen, -3000, 100, place, s, free, "hudTarget", taken), alone);
    assert.deepEqual(pen.texts.slice(-2), place);
});

test("arrows and their lines stay below the key prompts, and elsewhere keep their places", () =>
{
    // Two and three rows of src/prompt-list.ts in this window.
    for (const rows of [2, 3])
    {
        const prompts = { left: -620, right: -440, top: -314, bottom: -314 + 22 * rows };
        for (const name of lookNames)
        {
            for (let turn = 0; turn < 360; turn += 1)
            {
                const [x, y] = [Math.cos(turn * Math.PI / 180) * 3000, Math.sin(turn * Math.PI / 180) * 3000];
                const alone = drawEdge(listPen(name), x, y, target, s, free, "hudTarget");
                const rect = drawEdge(listPen(name), x, y, target, s, { ...free, prompts }, "hudTarget");
                assert.ok(!overlap(rect, prompts), `${name} at ${turn}°`);
                if (!overlap(alone, prompts)) {assert.deepEqual(rect, alone);}
            }
        }
    }
});

test("an arrow and its lines stay above an instrument at the bottom, also when they make way", () =>
{
    const foot = { left: -215, right: 215, top: 255, bottom: 360 };
    const edge = { ...free, foot };
    for (let turn = 0; turn <= 180; turn += 2)
    {
        const [x, y] = [Math.cos(turn * Math.PI / 180) * 3000, Math.sin(turn * Math.PI / 180) * 3000];
        const pen = listPen("hologram");
        const taken = drawEdge(pen, x, y, target, s, edge, "hudTarget");
        const rect = drawEdge(pen, x, y, place, s, edge, "hudTarget", taken);
        assert.ok(!overlap(taken, foot) && !overlap(rect, foot), `${turn}°`);
        assert.ok(apart(rect, taken, 8 * s), `${turn}°`);
    }
});
