import assert from "node:assert/strict";
import { test } from "node:test";

import { Quaternion, Vector3 } from "three/webgpu";

import { createFrameTimes } from "../src/frame-times.ts";
import { radarPart, throttlePart } from "../src/hud-columns.ts";
import { headingPart } from "../src/hud-heading.ts";
import { createHudLayer } from "../src/hud-layer.ts";
import { hudModes } from "../src/hud-modes.ts";
import { noticePart } from "../src/hud-notice.ts";
import { readoutsPart } from "../src/hud-readouts.ts";
import { scannerPart } from "../src/hud-scanner.ts";
import { climbPart, statePart } from "../src/hud-state.ts";
import { statusPart } from "../src/hud-status.ts";
import { altitudePart, speedPart } from "../src/hud-tapes.ts";
import { arcBottom, tripPart, tripWordPart } from "../src/hud-trip.ts";
import { green } from "../src/looks.ts";
import { hudSizeRange } from "../src/preferences.ts";
import { hudSize } from "../src/stillpine/hud-canvas.ts";

// The HUD's instruments on their canvas: how big they are in a window, what each mode shows, and
// that a frame which changes nothing draws nothing.

/** A 2D context that only remembers which calls were made. */
function fakeContext()
{
    const calls = [];
    const own = { calls, canvas: { width: 0, height: 0 }, measureText: text => ({ width: text.length * 16 }) };
    return new Proxy(own, {
        get: (target, key) => key in target ? target[key] : (...args) => { calls.push([key, ...args]); },
        set: (target, key, value) => Reflect.set(target, key, value),
    });
}

const vitals = { shield: 1, hull: 1, heat: 0.12 };
const flight = {
    speed: 312.4, limit: 1600, climb: -12, altitude: 1240, height: 900, heading: 357.3, near: 1, throttle: 0.6,
    body: "Home", states: ["FA ON", "COMBAT", "LANDED"], boost: { charge: 0.4, cooling: false, active: true },
};
const contact = (id, x, y, z) => ({ route: { id }, position: new Vector3(x, y, z), distance: Math.hypot(x, y, z) });
const scanner = {
    contacts: [contact(1, 300, 4000, -800), contact(2, -9000, -9000, -20)], ship: new Vector3(), orientation: new Quaternion(), locked: 1,
    place: { position: new Vector3(200, -500, -900), distance: 1050, caption: "SORANO · TOWN" },
};
const noTrip = { trip: null, word: null };
const tripStep = (name, at, reached, age = Infinity) => ({ name, at, reached, age });
const homeWay = { space: 150_000, air: 60_000, clouds: 2200 };
/** Home's climb and landing and the Moon's, at a height. */
const climbing = height => ({ kind: "climb", shown: 1, height, way: homeWay, steps: [["Clouds", 2200], ["Max-Q", 20_000], ["Edge of the air", 60_000], ["Space", 150_000]].map(([name, at]) => tripStep(name, at, height >= at, 0.1)) });
const landing = height => ({ kind: "landing", shown: 1, height, way: homeWay, steps: [["Approach", 1500], ["Clouds", 2200], ["Max-Q", 20_000], ["Edge of the air", 60_000]].map(([name, at]) => tripStep(name, at, height <= at, 0.1)) });
const moonClimb = height => ({ kind: "climb", shown: 1, height, way: { space: 42_500, air: null, clouds: null }, steps: [tripStep("Space", 42_500, height >= 42_500)] });
const quiet = { mode: "full", now: 10_000, flight, scanner, trip: noTrip, calm: false, vitals, notice: { text: "", at: -Infinity } };
const instruments = [headingPart, speedPart, altitudePart, throttlePart, radarPart, statePart, climbPart, readoutsPart, scannerPart, statusPart, tripPart, tripWordPart];
const window = hudSize(1280, 720, 2);

function setUp(parts = [noticePart, statusPart])
{
    const context = fakeContext();
    const layer = createHudLayer(context, parts, green);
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
    assert.deepEqual(hudSize(1600, 900, 1, 1.25), { width: 1280, height: 720, unit: 1.25, ratio: 1 });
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

test("the full HUD shows every instrument, the minimal one two numbers, the scanner and the ship's state", () =>
{
    const { layer, show } = setUp(instruments);
    const visible = changes =>
    {
        show(changes);
        return Object.entries(layer.state()).filter(([, part]) => part.visible).map(([name]) => name);
    };
    assert.deepEqual(visible({}), ["heading", "speed", "altitude", "throttle", "radar", "state", "climb", "scanner", "status"]);
    assert.deepEqual(visible({ mode: "minimal" }), ["readouts", "scanner", "status"]);
    assert.deepEqual(visible({ mode: "off" }), []);
    const space = visible({ flight: { ...flight, near: 0, height: 2e6 } });
    assert.ok(!space.includes("heading") && !space.includes("radar"));
});

test("flying straight and level draws nothing again, and a climb only what shows it", () =>
{
    const { layer, show } = setUp(instruments);
    show();
    assert.equal(show({ now: quiet.now + 5000, flight: { ...flight, speed: 312.401, heading: 357.3001 } }).length, 0);
    layer.resetCounts();
    show({ flight: { ...flight, altitude: 1250, height: 910 } });
    const drawn = Object.entries(layer.state()).filter(([, part]) => part.draws > 0).map(([name]) => name);
    assert.deepEqual(drawn, ["altitude", "radar", "climb"]);
});

test("every instrument stays in its box, and the boxes clear of each other", () =>
{
    const trips = [0, 2300, 20_000, 150_000].flatMap(height => [climbing(height), landing(height), moonClimb(height)]);
    const extremes = [
        ...[{}, { throttle: 1 }, { throttle: -1 }, { height: 0 }, { altitude: -900 }].map(change => ({ flight: { ...flight, ...change } })),
        ...trips.map(trip => ({ trip: { trip, word: { text: "Touchdown", age: 1 } } })),
    ];
    for (const { name, create } of instruments)
    {
        const drawing = create();
        const [left, top, right, bottom] = drawing.box;
        const inside = (x, y) => { assert.ok(x >= left && x <= right && y >= top && y <= bottom, `${name} at ${x}, ${y}`); };
        const pen = {
            measure: (value, size) => value.length * size * 0.62,
            text: (value, x, y) => { inside(x, y - 6); inside(x, y + 6); },
            line: build => { build(path); },
            fill: build => { build(path); },
        };
        const path = {
            moveTo: inside, lineTo: inside, closePath: () => {},
            rect: (x, y, width, height) => { inside(x, y); inside(x + width, y + height); },
            arc: (x, y, r) => { inside(x - r, y - r); inside(x + r, y + r); },
            ellipse: (x, y, w, h) => { inside(x - w, y - h); inside(x + w, y + h); },
        };
        for (const mode of ["full", "minimal"])
        {
            for (const change of extremes)
            {
                if (drawing.read({ ...quiet, mode, ...change }) !== undefined) {drawing.draw(pen);}
            }
        }
    }
    // The state's lines reach towards the scanner, which the pilot rarely sees full; the others never meet.
    for (const scale of [hudSizeRange.min, 100, hudSizeRange.max])
    {
        const { layer, show } = setUp(instruments);
        show({ trip: { trip: climbing(5000), word: { text: "Liftoff", age: 1 } } }, hudSize(1280, 720, 2, scale / 100));
        const boxes = Object.entries(layer.boxes(2)).filter(([name]) => name !== "state");
        for (const [name, a] of boxes)
        {
            for (const [other, b] of boxes)
            {
                if (name !== other) {assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `${name} and ${other} at ${scale} %`);}
            }
        }
    }
});

test("a part that reaches into another's box is drawn again with it", () =>
{
    const at = (name, left) => ({ name, create: () => ({ origin: () => [left, 100], box: [0, 0, 50, 50], read: frame => String(frame[name]), draw: () => {} }) });
    const { layer, show } = setUp([at("a", 0), at("b", 40), at("c", 200)]);
    show({ a: 1, b: 1, c: 1 });
    show({ a: 1, b: 2, c: 1 });
    assert.deepEqual(Object.values(layer.state()).map(part => part.draws), [2, 2, 1]);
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

test("the arc is for the full HUD, the word also for the minimal one, and a notice makes way", () =>
{
    const { layer, show } = setUp([tripPart, tripWordPart, noticePart]);
    const trip = { trip: climbing(5000), word: { text: "Liftoff", age: 1 } };
    const notice = { text: "CRUISE DRIVE", at: quiet.now };
    const seen = hudModes.map(mode =>
    {
        show({ mode, trip, notice });
        return Object.keys(layer.boxes(2)).join(" ");
    });
    assert.deepEqual(seen, ["trip tripWord notice", "tripWord notice", "notice"]);
    show({ trip, notice });
    const { unit } = window;
    assert.ok(layer.boxes(2).notice.top >= Math.floor(arcBottom * unit) - 1);
    show({ notice });
    assert.ok(layer.boxes(2).notice.top < arcBottom * unit);
});

test("the arc draws again only when the ship has moved along it, and its rings stay away with less motion", () =>
{
    const { layer, show } = setUp([tripPart]);
    const at = (height, calm = false, age = Infinity) =>
    {
        const trip = climbing(height);
        show({ calm, trip: { trip: { ...trip, steps: trip.steps.map(step => ({ ...step, age })) }, word: null } });
        return layer.state().trip.draws;
    };
    assert.equal(at(5000), 1);
    assert.equal(at(5000.4), 1);
    assert.equal(at(5100), 2);
    assert.equal(at(5100, false, 0.3), 3);
    assert.equal(at(5100, true, 0.3), 4);
    assert.equal(at(5100, true, 0.6), 4);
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
