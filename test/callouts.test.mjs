import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { drawEdge, outOfTheWay, overlap, writeBeside } from "../src/hud-callouts.ts";
import { mapOrigin } from "../src/hud-map.ts";
import { lookNames, looks } from "../src/looks.ts";

// The arrows at the window's edge with their lines: clear of the instruments and of each other.

const s = 0.8;
const free = { bottom: 100, corner: null, arc: null, feet: [], prompts: null };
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

test("lines beside a mark in view go below the key prompts", () =>
{
    const prompts = { left: -620, right: -440, top: -314, bottom: -248 };
    const lines = { left: -550, right: -490, top: -290, bottom: -230 };
    assert.ok(lines.top + outOfTheWay(lines, { ...free, prompts }, s) > prompts.bottom);
    assert.equal(outOfTheWay({ ...lines, left: -400, right: -340 }, { ...free, prompts }, s), 0);
});

test("an arrow and its lines stay above an instrument at the bottom, also when they make way", () =>
{
    const foot = { left: -215, right: 215, top: 255, bottom: 360 };
    const edge = { ...free, feet: [foot] };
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

test("an arrow and its lines keep off the ground map in the corner in every look", () =>
{
    for (const name of lookNames)
    {
        const { radius, tilt } = looks[name].map;
        const [x0, y0] = mapOrigin(looks[name].map, { width: 1600, height: 900 });
        const disc = { left: (x0 - radius - 800) * s, right: (x0 + radius - 800) * s, top: (y0 - radius * tilt - 450) * s, bottom: (y0 + radius * tilt - 450) * s };
        for (let turn = 0; turn < 360; turn += 2)
        {
            const [x, y] = [Math.cos(turn * Math.PI / 180) * 3000, Math.sin(turn * Math.PI / 180) * 3000];
            const rect = drawEdge(listPen(name), x, y, target, s, { ...free, feet: [disc] }, "hudTarget");
            assert.ok(!overlap(rect, disc), `${name} at ${turn}°`);
        }
    }
});

test("lines beside a mark keep off the instruments, near the mark, and elsewhere where they were", () =>
{
    // The large figures with the ruler and the lines under them, about as in the rally look.
    const instruments = [-1, 1].flatMap(side => [[324, 612, -56, 88], [326, 670, 95, 203]].map(([inner, outer, top, bottom]) =>
        ({ left: Math.min(side * inner, side * outer) * s, right: Math.max(side * inner, side * outer) * s, top: top * s, bottom: bottom * s })));
    for (const name of lookNames)
    {
        for (let x = -590; x <= 590; x += 5)
        {
            for (let y = -200; y <= 200; y += 20)
            {
                const write = taken => writeBeside(listPen(name), place, x, y, 13 * s, s, free, null, "hudTarget", taken);
                const [rect, alone] = [write(instruments), write([])];
                assert.ok(!instruments.some(other => overlap(rect, other)), `${name} at ${x}, ${y}`);
                assert.ok(Math.hypot(Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom)) < 150 * s, `${name} at ${x}, ${y}`);
                if (!instruments.some(other => overlap(alone, other))) {assert.deepEqual(rect, alone);}
            }
        }
    }
});
