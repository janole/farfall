import assert from "node:assert/strict";
import { test } from "node:test";

import { createFrameTimes } from "../src/frame-times.ts";
import { createHudLayer } from "../src/hud-layer.ts";
import { hudModes } from "../src/hud-modes.ts";
import { noticePart } from "../src/hud-notice.ts";
import { statusPart } from "../src/hud-status.ts";
import { green } from "../src/looks.ts";
import { hudSize } from "../src/stillpine/hud-canvas.ts";

// The HUD's instruments on their canvas: how big they are in a window, what each mode shows, and
// that a frame which changes nothing draws nothing.

/** A 2D context that only remembers which calls were made. */
function fakeContext()
{
    const calls = [];
    const own = { calls, canvas: { width: 0, height: 0 } };
    return new Proxy(own, {
        get: (target, key) => key in target ? target[key] : (...args) => { calls.push([key, ...args]); },
        set: (target, key, value) => Reflect.set(target, key, value),
    });
}

const vitals = { shield: 1, hull: 1, heat: 0.12 };
const quiet = { mode: "full", now: 10_000, vitals, notice: { text: "", at: -Infinity } };
const window = hudSize(1280, 720, 2);

function setUp()
{
    const context = fakeContext();
    const layer = createHudLayer(context, [noticePart, statusPart], green);
    const show = (changes = {}, size = window) =>
    {
        context.calls.length = 0;
        layer.update({ ...quiet, ...changes }, size);
        return context.calls;
    };
    return { layer, show };
}

test("HUD units scale with the window, within limits", () =>
{
    assert.deepEqual(hudSize(1600, 900, 3), { width: 1600, height: 900, unit: 1, ratio: 2 });
    assert.equal(hudSize(1280, 720, 1).unit, 0.8);
    assert.equal(hudSize(1600, 720, 1).unit, 0.8);
    assert.equal(hudSize(320, 240, 1).unit, 0.6);
    assert.equal(hudSize(6400, 3600, 1).unit, 2);
});

test("each mode shows its parts, and notices show even with the HUD off", () =>
{
    const { layer, show } = setUp();
    const visible = () => Object.entries(layer.state()).filter(([, part]) => part.visible).map(([name]) => name);
    const notice = { text: "CRUISE DRIVE", at: quiet.now };
    const seen = hudModes.map(mode =>
    {
        show({ mode, notice });
        return visible();
    });
    assert.deepEqual(seen, [["notice", "status"], ["notice", "status"], ["notice"]]);
    show({ mode: "off" });
    assert.deepEqual(visible(), []);
});

test("a frame that changes nothing touches nothing", () =>
{
    const { layer, show } = setUp();
    assert.ok(show().length > 0);
    assert.equal(show().length, 0);
    assert.equal(show({ now: quiet.now + 5000 }).length, 0, "time alone");
    assert.equal(show({ vitals: { ...vitals, heat: 0.1204 } }).length, 0, "a change nobody can see");
    assert.ok(show({ vitals: { ...vitals, heat: 0.13 } }).length > 0);
    assert.equal(layer.state().status.draws, 2);
    assert.equal(layer.state().notice.draws, 0);
    layer.resetCounts();
    assert.equal(layer.state().status.draws, 0);
});

test("a part is wiped where it was before it is drawn again, and once when it goes", () =>
{
    const { show } = setUp();
    const wipes = calls => calls.filter(([name]) => name === "clearRect").map(([, ...box]) => box);
    const box = show().find(([name]) => name === "rect").slice(1);
    assert.deepEqual(wipes(show({ vitals: { ...vitals, hull: 0.4 } })), [box]);
    assert.deepEqual(show({ mode: "off" }).map(([name]) => name), ["resetTransform", "clearRect"]);
    assert.equal(show({ mode: "off" }).length, 0);
});

test("a new window size or look draws every part again", () =>
{
    const { layer, show } = setUp();
    show();
    // Resizing the canvas has wiped it already.
    assert.ok(show({}, hudSize(1600, 900, 2)).every(([name]) => name !== "clearRect"));
    assert.equal(layer.state().status.draws, 2);
    layer.restyle(green);
    show({}, hudSize(1600, 900, 2));
    assert.equal(layer.state().status.draws, 3);
});

test("a gauge blinks for a moment when it crosses a level, then rests", () =>
{
    const { layer, show } = setUp();
    const low = { ...vitals, hull: 0.2 };
    show();
    layer.resetCounts();
    for (let ms = 0; ms <= 3000; ms += 10) {show({ vitals: low, now: quiet.now + ms });}
    // Once when it turns red, then dim and bright again three times over.
    assert.equal(layer.state().status.draws, 7);
});

test("a notice holds, fades and goes", () =>
{
    const { layer, show } = setUp();
    const notice = { text: "LOCK CLEARED", at: quiet.now };
    const at = ms => show({ notice, now: quiet.now + ms }).length;
    assert.ok(at(0) > 0);
    assert.equal(at(1600), 0);
    assert.ok(at(1900) > 0);
    at(2200);
    assert.equal(layer.state().notice.visible, false);
});

test("frame times give a mean and the slow ones, and start afresh", () =>
{
    const times = createFrameTimes();
    for (let i = 1; i <= 100; i++) {times.add(i);}
    assert.deepEqual(times.read(), { frames: 100, meanMs: 50.5, p95Ms: 96, p99Ms: 100, worstMs: 100 });
    times.reset();
    times.add(2);
    assert.deepEqual(times.read(), { frames: 1, meanMs: 2, p95Ms: 2, p99Ms: 2, worstMs: 2 });
});
