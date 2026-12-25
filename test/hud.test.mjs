import assert from "node:assert/strict";
import { test } from "node:test";

import { Quaternion, Vector3 } from "three/webgpu";

import { createFrameTimes } from "../src/frame-times.ts";
import { instruments } from "../src/hud-instruments.ts";
import { createHudLayer } from "../src/hud-layer.ts";
import { hudModes } from "../src/hud-modes.ts";
import { noticePart } from "../src/hud-notice.ts";
import { statusPart } from "../src/hud-status.ts";
import { arcAtTop, arcDepth, tripPart, tripWordPart } from "../src/hud-trip.ts";
import { lookNames, looks } from "../src/looks.ts";
import { hudSizeRange } from "../src/preferences.ts";
import { hudSize } from "../src/stillpine/hud-canvas.ts";
import { readTypeface } from "./typeface.mjs";

// The HUD's instruments on their canvas: how big they are in a window, what each mode shows, and
// that a frame which changes nothing draws nothing.

/** A 2D context that only remembers which calls were made. */
function fakeContext()
{
    const calls = [];
    const own = {
        calls, canvas: { width: 0, height: 0 }, measureText: text => ({ width: text.length * 16 }),
        getTransform: () => ({ a: 1, e: 0, f: 0 }), createRadialGradient: () => ({ addColorStop: () => {} }),
    };
    return new Proxy(own, {
        get: (target, key) => key in target ? target[key] : (...args) => { calls.push([key, ...args]); },
        set: (target, key, value) => Reflect.set(target, key, value),
    });
}

/** Where the pen paints its pictures of figures. */
globalThis.OffscreenCanvas = class
{
    getContext = fakeContext;
    transferToImageBitmap = () => ({});
};

/** A path that remembers its lines, for the probing pen to follow. */
globalThis.Path2D = class
{
    steps = [];
    moveTo(...to) { this.steps.push(["moveTo", ...to]); }
    lineTo(...to) { this.steps.push(["lineTo", ...to]); }
    arc(...to) { this.steps.push(["arc", ...to]); }
};

const vitals = { shield: 1, hull: 1, heat: 0.12 };
const flight = {
    speed: 312.6, limit: 1600, climb: -12, altitude: 1240, height: 900, heading: 357.3, near: 1, throttle: 0.6,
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
const quiet = { mode: "full", now: 10_000, flight, scanner, trip: noTrip, calm: false, sweep: 1, vitals, notice: { text: "", at: -Infinity } };
const { green } = looks;
const notices = noticePart(arcAtTop);
const arc = tripPart(arcAtTop);
/** Every look but the first one, which came before the rest and keeps its sizes. */
const newLooks = lookNames.filter(name => name !== "green");
const window = hudSize(1280, 720, 2);

function setUp(parts = [notices, statusPart], look = green)
{
    const context = fakeContext();
    const layer = createHudLayer(context, parts, look);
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

/** The names of the parts that show. */
const visibleIn = layer => Object.entries(layer.state()).filter(([, part]) => part.visible).map(([name]) => name);

test("in every look the full HUD shows every instrument, the minimal one two numbers, the scanner and the ship's state", () =>
{
    for (const name of lookNames)
    {
        const { layer, show } = setUp(instruments[name].parts, looks[name]);
        const visible = changes =>
        {
            show(changes);
            return visibleIn(layer);
        };
        const columns = { green: ["throttle", "radar"], hologram: ["throttle"] }[name] ?? [];
        const lines = name === "hologram" ? ["limit", "state", "climb", "body"] : ["state", "climb"];
        assert.deepEqual(visible({}), ["heading", "speed", "altitude", ...columns, ...lines, "scanner", "status"], name);
        assert.deepEqual(visible({ mode: "minimal" }), ["readouts", "scanner", "status"], name);
        assert.deepEqual(visible({ mode: "off" }), [], name);
        const space = visible({ flight: { ...flight, near: 0, height: 2e6 } });
        assert.ok(!space.includes("heading") && !space.includes("radar"), name);
    }
});

test("flying straight and level draws nothing again in any look, and a climb only what shows it", () =>
{
    const climbs = { green: ["altitude", "radar", "climb"], hologram: ["altitude", "climb"], blend: ["altitude"], rally: ["altitude"] };
    for (const name of lookNames)
    {
        const { layer, show } = setUp(instruments[name].parts, looks[name]);
        show();
        assert.equal(show({ now: quiet.now + 5000, flight: { ...flight, speed: 312.601, heading: 357.3001 } }).length, 0, name);
        layer.resetCounts();
        show({ flight: { ...flight, altitude: 1250, height: 910 } });
        assert.deepEqual(Object.entries(layer.state()).filter(([, part]) => part.draws > 0).map(([part]) => part), climbs[name], name);
    }
});

test("near a town the hologram's lines under the arcs rest while the altitude and the scanner change", () =>
{
    const { layer, show } = setUp(instruments.hologram.parts, looks.hologram);
    const level = { ...flight, states: ["FA ON", "CRUISE"], boost: null };
    show({ flight: level });
    layer.resetCounts();
    for (let i = 1; i <= 50; i++)
    {
        const contacts = [contact(1, 300 + 5 * i, 4000, -800)];
        show({ flight: { ...level, altitude: 1240 + i, height: 900 + i, limit: 1600 + i }, scanner: { ...scanner, contacts } });
    }
    const { altitude, scanner: disc, limit, state, body } = layer.state();
    assert.deepEqual([altitude, disc, limit, state, body].map(({ draws }) => draws), [50, 50, 50, 0, 0]);
});

test("the backdrop is not drawn again while flying, sweeping in or taking hits", () =>
{
    for (const name of newLooks)
    {
        const { layer, show } = setUp(instruments[name].backdrop, looks[name]);
        show();
        assert.ok(visibleIn(layer).length > 0, name);
        for (const change of [{ sweep: 0.3 }, { vitals: { shield: 0, hull: 0.2, heat: 0.95 } }, { flight: { ...flight, speed: 1200, throttle: 1, climb: 90, altitude: 1900, height: 1200, heading: 20 } }])
        {
            assert.equal(show(change).length, 0, `${name} ${Object.keys(change).join()}`);
        }
    }
});

/** How wide a text is in a look, from its own typeface; the green one's is as wide as most monospaced ones. */
const widthIn = Object.fromEntries(lookNames.map(name =>
{
    const { typeface, strong, plain } = looks[name];
    if (!typeface) {return [name, (text, size) => text.length * size * 0.62];}
    const files = Object.fromEntries(Object.entries(typeface.files).map(([weight, url]) => [weight, readTypeface(url)]));
    return [name, (text, size, bold = false) => files[bold ? strong : plain].width(text) * size];
}));

/** A pen that hands over the corners of what it would draw, and each text with its size. */
function probePen(name, touch, written = () => {})
{
    const measure = widthIn[name];
    const span = (value, x, y, size, align, width, high) =>
    {
        const left = align === "right" ? x - width : align === "left" ? x : x - width / 2;
        touch(left, y - high);
        touch(left + width, y + high);
        written(value, size);
        return width;
    };
    let margin = 0;
    const at = (x, y) =>
    {
        touch(x - margin, y - margin);
        touch(x + margin, y + margin);
    };
    const curve = (x, y, w, h, from, to, back = false) =>
    {
        const turn = back ? -((from - to) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) : to - from;
        for (let i = 0; i <= 24; i++) {at(x + w * Math.cos(from + turn * i / 24), y + h * Math.sin(from + turn * i / 24));}
    };
    const path = {
        moveTo: at, lineTo: at, closePath: () => {},
        rect: (x, y, width, height) => { at(x, y); at(x + width, y + height); },
        arc: (x, y, r, from, to, back) => { curve(x, y, r, r, from, to, back); },
        ellipse: (x, y, w, h, _turn, from, to) => { curve(x, y, w, h, from, to); },
    };
    const build = (add, width) =>
    {
        // Half the line and its dark edge; the green look's boxes were measured without.
        margin = name === "green" ? 0 : width / 2 + 1;
        if (typeof add === "function") {add(path);}
        else {for (const [step, ...to] of add.steps) {path[step](...to);}}
    };
    return {
        style: () => looks[name], measure,
        text: (value, x, y, size, _role, { align = "center", strong } = {}) => { span(value, x, y, size, align, name === "green" ? 0 : measure(value, size, strong), name === "green" ? 6 : size * 0.4); },
        digits: (value, x, y, size, _role, { align = "center" } = {}) =>
        {
            const cell = Math.max(...Array.from("0123456789", digit => measure(digit, size, true)));
            return span(value, x, y, size, align, Array.from(value).reduce((sum, sign) => sum + (/\d/.test(sign) ? cell : measure(sign, size, true)), 0), size * 0.4);
        },
        plate: (value, x, y, size, _role, { align = "center" } = {}) => span(value, x, y, size, align, measure(value, size, true) + size * 0.9, size * 0.93),
        line: (add, _role, width) => { build(add, width); }, light: () => {}, shade: () => {},
        fill: add => { build(add, 0); },
    };
}

const trips = [0, 2300, 20_000, 150_000].flatMap(height => [climbing(height), landing(height), moonClimb(height)]);
/** The frames that make the instruments show the most. */
const extremes = [
    ...[
        {}, { throttle: 1 }, { throttle: -1 }, { height: 0 }, { altitude: -900 }, { heading: 0 }, { heading: 90 }, { speed: 98_765, altitude: 987_654, climb: -98_765 },
        { states: ["FA OFF", "GRAVITY OFF", "COMBAT", "SETTLED", "FLYING TO"], boost: { charge: 1, cooling: true, active: false } },
    ].map(change => ({ flight: { ...flight, ...change } })),
    ...trips.map(trip => ({ trip: { trip, word: { text: "Touchdown", age: 1 } } })),
    ...[{ shield: 0, hull: 0.2, heat: 0.95 }, { shield: 0.2, hull: 0.4, heat: 0.8 }].map(low => ({ vitals: low })),
    { sweep: 0.5 },
];

/** Draws every extreme of a look's parts; `penFor` makes the pen for one drawing. */
function drawExtremes(name, penFor)
{
    for (const { name: part, create } of [...instruments[name].backdrop, ...instruments[name].parts])
    {
        const drawing = create();
        const pen = penFor(part, drawing);
        for (const mode of ["full", "minimal"])
        {
            for (const change of extremes)
            {
                if (drawing.read({ ...quiet, mode, ...change }) !== undefined) {drawing.draw(pen);}
            }
        }
    }
}

test("every instrument of every look stays in its box", () =>
{
    for (const name of lookNames)
    {
        drawExtremes(name, (part, drawing) => probePen(name, (x, y) =>
        {
            const [left, top, right, bottom] = drawing.box;
            assert.ok(x >= left && x <= right && y >= top && y <= bottom, `${name} ${part} at ${x.toFixed(1)}, ${y.toFixed(1)}`);
        }));
    }
});

test("the new looks write nothing smaller than 14 HUD units, and only characters their typefaces have", () =>
{
    for (const name of newLooks)
    {
        const files = Object.values(looks[name].typeface.files).map(readTypeface);
        const { first, rest, other } = looks[name].marks.text;
        assert.ok(Math.min(first, rest, other) >= 14, name);
        const written = (text, size) =>
        {
            assert.ok(size >= 14, `${name}: ${text} at ${String(size)}`);
            for (const sign of text) {assert.ok(files.every(file => file.has(sign)), `${name} lacks ${sign} for ${text}`);}
        };
        drawExtremes(name, () => probePen(name, () => {}, written));
        // What the names, the notices and the menu add.
        for (const sign of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,:;/?!%()+-'·°…−") {assert.ok(files.every(file => file.has(sign)), `${name} lacks ${sign}`);}
    }
});

test("no character of a typeface but a combining mark is without width", () =>
{
    for (const url of newLooks.flatMap(name => Object.values(looks[name].typeface.files)))
    {
        const file = readTypeface(url);
        const flat = file.signs.filter(sign => file.width(sign) <= 0 && !/\p{M}/u.test(sign));
        assert.deepEqual(flat, [], url);
    }
});

test("the boxes of every look are clear of each other", () =>
{
    // The state's lines reach towards the scanner, which the pilot rarely sees full; the others never meet.
    for (const name of lookNames)
    {
        const windows = [[1280, 720, hudSizeRange.min], [1280, 720, 100], [1280, 720, hudSizeRange.max], [1024, 768, 100], [2560, 1080, 100]];
        for (const [width, height, scale] of windows)
        {
            const { layer, show } = setUp(instruments[name].parts, looks[name]);
            show({ trip: { trip: climbing(5000), word: { text: "Liftoff", age: 1 } } }, hudSize(width, height, 2, scale / 100));
            const boxes = Object.entries(layer.boxes(2)).filter(([part]) => part !== "state");
            for (const [part, a] of boxes)
            {
                for (const [other, b] of boxes)
                {
                    if (part !== other) {assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `${name}: ${part} and ${other} in ${width} x ${height} at ${scale} %`);}
                }
            }
        }
    }
});

test("another look takes the canvas over with its own parts", () =>
{
    const { layer, show } = setUp(instruments.green.parts);
    show();
    layer.restyle(looks.rally, instruments.rally.parts);
    const calls = show();
    assert.deepEqual(calls.filter(([name]) => name === "clearRect"), [["clearRect", 0, 0, window.width * window.unit * 2, window.height * window.unit * 2]]);
    assert.ok(!visibleIn(layer).includes("radar"));
    assert.equal(show().length, 0);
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
    const { layer, show } = setUp([arc, tripWordPart, notices]);
    const trip = { trip: climbing(5000), word: { text: "Liftoff", age: 1 } };
    const notice = { text: "CRUISE DRIVE", at: quiet.now };
    const seen = hudModes.map(mode =>
    {
        show({ mode, trip, notice });
        return Object.keys(layer.boxes(2)).join(" ");
    });
    assert.deepEqual(seen, ["trip tripWord notice", "tripWord notice", "notice"]);
    show({ trip, notice });
    const bottom = (arcAtTop(window) + arcDepth) * window.unit;
    assert.ok(layer.boxes(2).notice.top >= Math.floor(bottom) - 1);
    show({ notice });
    assert.ok(layer.boxes(2).notice.top < bottom);
});

test("the arc draws again only when the ship has moved along it, and its rings stay away with less motion", () =>
{
    const { layer, show } = setUp([arc]);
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
