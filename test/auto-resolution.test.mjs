import assert from "node:assert/strict";
import { test } from "node:test";

import { autoTable, createAutoResolution, resolutionLevels } from "../src/auto-resolution.ts";

const studio = { width: 2560, height: 1440, ratio: 2 };
const megapixels = ({ width, height }, ratio) => width * height * ratio ** 2 / 1e6;

/** Plays for some seconds on a machine that needs `fixed` ms a frame and `each` ms more per million pixels, on a display with a refresh; gives the changes. */
function play(auto, seconds, { fixed = 0, each = 0, refresh = 1000 / 60, least = 0, full = studio })
{
    const changes = [];
    let queued = 0;
    for (let at = 0; at < seconds * 1000;)
    {
        // Work that takes a refresh and a half comes after one refresh and after two in turn.
        const work = Math.max(fixed + each * megapixels(full, auto.ratio()), refresh, least);
        const due = queued + work;
        const shown = Math.max(1, Math.round(due / refresh)) * refresh;
        queued = due - shown;
        at += shown;
        if (auto.frame(shown)) {changes.push({ at: at / 1000, ratio: auto.ratio() });}
    }
    return changes;
}

test("levels go down in even steps to about 1080p, and a small picture has only its own", () =>
{
    const levels = resolutionLevels(studio);
    assert.equal(levels[0], 2);
    assert.ok(levels.every((ratio, i) => i === 0 || ratio < levels[i - 1]));
    assert.ok(Math.abs(megapixels(studio, levels.at(-1)) - autoTable.fewestPixels / 1e6) < 1e-6);
    assert.deepEqual(resolutionLevels({ width: 1280, height: 720, ratio: 1 }), [1]);
});

test("a laptop's screen starts at its full resolution, a 5K display below it", () =>
{
    assert.equal(createAutoResolution({ width: 1512, height: 982, ratio: 2 }).ratio(), 2);
    const start = createAutoResolution(studio).ratio();
    assert.ok(start < 1.3 && start > 1, String(start));
});

test("a fast machine climbs to the full resolution and stays there", () =>
{
    const auto = createAutoResolution(studio);
    const changes = play(auto, 60, { fixed: 3, each: 0.7 });
    assert.equal(auto.ratio(), 2);
    assert.ok(changes.every(({ ratio }, i) => i === 0 || ratio > changes[i - 1].ratio));
    assert.deepEqual(play(auto, 300, { fixed: 3, each: 0.7 }), []);
});

test("a slow machine gets to its resolution within seconds and rarely tries another", () =>
{
    const auto = createAutoResolution(studio);
    // About a Mac mini: 60 frames a second at no resolution, 30 at 2560 × 1440.
    const mini = { fixed: 16, each: 4.4 };
    play(auto, 4, mini);
    const settled = auto.ratio();
    assert.ok(settled > 0.95 && settled < 1.05, String(settled));
    assert.deepEqual(play(auto, 600, mini), []);
    assert.equal(auto.ratio(), settled);
});

test("below 30 frames a second the picture gets softer than one pixel per point", () =>
{
    const auto = createAutoResolution(studio);
    play(auto, 20, { fixed: 10, each: 10 });
    assert.ok(auto.ratio() < 0.9);
    assert.ok(megapixels(studio, auto.ratio()) >= 1.99);
});

test("a higher resolution that turns out slow is given up at once and tried ever less often", () =>
{
    const auto = createAutoResolution(studio);
    // Fits the start's resolution behind the refresh and not the next one.
    const changes = play(auto, 600, { fixed: 2, each: 2.7 });
    const start = createAutoResolution(studio).ratio();
    assert.equal(auto.ratio(), start);
    const tries = changes.filter(({ ratio }) => ratio > start);
    assert.ok(tries.length >= 2 && tries.length <= 8, String(tries.length));
    for (const { at } of tries)
    {
        const back = changes.find(change => change.at > at);
        assert.ok(back && back.ratio === start && back.at - at < 2);
    }
});

test("a higher resolution that turns slow after a few seconds has failed too", () =>
{
    const auto = createAutoResolution(studio);
    const start = auto.ratio();
    const tries = [];
    for (let at = 0; at < 600; at += 3)
    {
        // Three seconds light, three seconds too heavy for more than the start's resolution.
        const heavy = at / 3 % 2;
        for (const change of play(auto, 3, { fixed: 2, each: heavy ? 2.7 : 1 })) {if (change.ratio > start) {tries.push(at);}}
    }
    assert.ok(tries.length >= 2 && tries.length <= 10, String(tries.length));
});

test("where fewer pixels don't help, the picture gets them back", () =>
{
    const auto = createAutoResolution(studio);
    const start = auto.ratio();
    // A browser that saves power draws 30 frames a second, whatever is in them.
    const changes = play(auto, 300, { each: 1, least: 1000 / 30 });
    assert.ok(changes.length > 0 && changes.length <= 12, String(changes.length));
    assert.equal(auto.ratio(), start);
});

test("single hitches and breaks change nothing", () =>
{
    const auto = createAutoResolution({ width: 1512, height: 982, ratio: 2 });
    for (let i = 0; i < 2000; i++) {assert.equal(auto.frame(i % 40 === 0 ? 180 : i % 333 === 0 ? 5000 : 1000 / 60), false);}
});

test("another size starts over, the same one doesn't", () =>
{
    const auto = createAutoResolution(studio);
    play(auto, 20, { fixed: 10, each: 10 });
    const low = auto.ratio();
    auto.fit({ ...studio });
    assert.equal(auto.ratio(), low);
    auto.fit({ width: 1280, height: 720, ratio: 2 });
    assert.equal(auto.ratio(), 2);
});
