import assert from "node:assert/strict";
import { test } from "node:test";

import { makeMapPictures, standIn } from "../src/map/map-pictures.ts";
import { makeWheelSteps, menuMapShows, menuReaches, openingStep, placeNames, scaleLength } from "../src/map/menu-map.ts";
import { mapSheet } from "../src/map/sheet.ts";
import { settlementsOf } from "../src/settlements/settled.ts";
import { desert, home, moon } from "../src/system.ts";

// The map in the pause menu stands still, so all it decides is when it is there, its steps, its names
// and which picture it shows while a better one is on its way.

const kilometres = body => menuReaches(body.radius).map(reach => reach / 1000);

test("the map's steps go up to half the body's radius or 300 km, and it opens at 50 km", () =>
{
    assert.deepEqual(kilometres(home), [10, 20, 50, 100, 200, 300]);
    assert.deepEqual(kilometres(desert), [10, 20, 50, 100, 240]);
    assert.deepEqual(kilometres(moon), [10, 20, 50, 85]);
    for (const body of [home, desert, moon])
    {
        const steps = menuReaches(body.radius);
        assert.equal(steps[openingStep(steps)], 50_000);
    }
    assert.equal(openingStep(menuReaches(30_000)), 1, "a small body's furthest is nearer than that");
});

test("the scale is a round length, a sixth to a third of the reach", () =>
{
    assert.deepEqual([10, 20, 50, 85, 100, 200, 240, 300].map(reach => scaleLength(reach * 1000) / 1000), [2, 5, 10, 20, 20, 50, 50, 100]);
});

test("the map is there over ground until the heading has faded out in space", () =>
{
    assert.ok(menuMapShows("earth", 0) && menuMapShows("moon", 0.2));
    assert.ok(!menuMapShows("earth", 0.25) && !menuMapShows("earth", 3.3));
    assert.ok(!menuMapShows("gas", 0.01));
});

test("a notch of the wheel is a step, a flick doesn't run through them all, and small turns add up", () =>
{
    const notch = makeWheelSteps();
    assert.deepEqual([notch(100, 0), notch(100, 400), notch(-100, 800)], [1, 1, -1]);
    const flick = makeWheelSteps();
    let steps = 0;
    for (let time = 0; time < 500; time += 16) {steps += flick(60, time);}
    assert.ok(steps >= 2 && steps <= 3, `${steps} steps in half a second`);
    const slow = makeWheelSteps();
    assert.deepEqual([0, 50, 100, 150].map(time => slow(12, time)), [0, 0, 0, 1]);
    assert.equal(makeWheelSteps()(0, 0), 0);
});

const mark = (id, kind, x, y, more = {}) => ({ id, kind, x, y, delivered: false, half: 40, high: 9, mark: 7, ...more });

test("places delivered to are named first, then the bigger kinds, then the nearest", () =>
{
    const apart = [mark(1, "farm", 0, -60), mark(2, "town", 0, 150), mark(3, "town", 0, 60), mark(4, "city", 100, 0), mark(5, "hamlet", -100, 0, { delivered: true })];
    assert.deepEqual([...placeNames(apart, 200).keys()], [5, 4, 3, 2, 1]);
    // So near each other that not all fit.
    const crowd = [1, 2, 3, 4, 5].map(id => mark(id, "farm", 60 + id, 5 * id, { delivered: id === 5 }));
    const names = [...placeNames(crowd, 200).keys()];
    assert.ok(names[0] === 5 && names.length < 5);
});

test("names touch neither each other, the ship nor the rim", () =>
{
    let seed = 7;
    const random = () => { seed = seed * 16_807 % 2_147_483_647; return seed / 2_147_483_647; };
    const kinds = ["city", "town", "hamlet", "farm", "mine"];
    const marks = Array.from({ length: 60 }, (_, id) =>
    {
        const [turn, far] = [random() * 2 * Math.PI, 190 * Math.sqrt(random())];
        return mark(id, kinds[id % 5], far * Math.cos(turn), far * Math.sin(turn), { half: 20 + 30 * random() });
    });
    const boxes = [...placeNames(marks, 200)].map(([id, { x, y }]) => ({ x, y, half: marks[id].half, high: 9 }));
    assert.ok(boxes.length > 8, `${boxes.length} names`);
    const apart = (a, b) => Math.abs(a.x - b.x) >= a.half + b.half || Math.abs(a.y - b.y) >= a.high + b.high;
    boxes.forEach((box, i) =>
    {
        assert.ok(Math.hypot(Math.abs(box.x) + box.half, Math.abs(box.y) + box.high) <= 200);
        assert.ok(apart(box, { x: 0, y: 0, half: 10, high: 10 }));
        for (const other of boxes.slice(i + 1)) {assert.ok(apart(box, other));}
    });
});

test("small places asked for by id are on a wide sheet, which otherwise has only the big ones", () =>
{
    const { terrain } = home;
    const { map } = settlementsOf(terrain);
    const [town] = map.sitesNear({ x: 0, y: 1, z: 0 }, 2_000_000, "town");
    const small = map.sitesNear(town.centre, 60_000).filter(({ kind }) => ["hamlet", "farm"].includes(kind));
    const [one, other] = [small[0], small.at(-1)];
    assert.deepEqual(map.sitesWithIds(town.centre, 100_000, new Set([one.id, other.id])).map(({ id }) => id).toSorted(), [one.id, other.id].toSorted());
    const wide = { at: town.centre, reach: 200_000, cells: 32 };
    const [plain, marked] = [mapSheet(terrain, wide), mapSheet(terrain, { ...wide, always: [one.id, town.id] })];
    assert.ok(plain.sites.every(({ id }) => id !== one.id));
    assert.deepEqual(marked.sites.filter(({ id }) => plain.sites.every(site => site.id !== id)).map(({ id }) => id), [one.id]);
    assert.equal(marked.sites.length, plain.sites.length + 1);
});

/** A map whose workers answer when told to. */
function byHand()
{
    const asked = [];
    const dropped = [];
    let changes = 0;
    const later = what => new Promise(resolve => { asked.push({ what, answer: resolve }); });
    const pictures = makeMapPictures({
        sheet: reach => later(`sheet ${reach}`).then(() => ({ reach })),
        paint: (sheet, { key }) => later(`paint ${sheet.reach} ${key}`).then(() => `${sheet.reach} ${key}`),
        drop: image => { dropped.push(image); },
        changed: () => { changes++; },
    });
    return {
        pictures, dropped,
        changes: () => changes,
        /** What is asked for now, all of which gets its answer. */
        answer: async () =>
        {
            const now = asked.splice(0);
            for (const { answer } of now) {answer();}
            await new Promise(resolve => { setImmediate(resolve); });
            return now.map(({ what }) => what);
        },
    };
}
const plain = { key: "plain" };

test("the old picture stands in until the new one is there, and going back asks for nothing", async () =>
{
    const { pictures, answer, changes } = byHand();
    pictures.want(50, plain);
    assert.equal(pictures.shown(), null);
    assert.deepEqual([await answer(), await answer()], [["sheet 50"], ["paint 50 plain"]]);
    assert.equal(changes(), 1);
    assert.deepEqual(pictures.shown(), { sheet: { reach: 50 }, image: "50 plain", key: "plain", waiting: false });
    pictures.want(100, plain);
    assert.deepEqual([pictures.shown().image, pictures.shown().waiting], ["50 plain", true]);
    await answer();
    await answer();
    assert.deepEqual([pictures.shown().image, pictures.shown().waiting], ["100 plain", false]);
    pictures.want(50, plain);
    assert.deepEqual([pictures.shown().image, pictures.shown().waiting], ["50 plain", false]);
    assert.deepEqual(await answer(), []);
});

test("a picture that reaches further stands in before one that doesn't", () =>
{
    assert.equal(standIn([10, 50, 200, 300], 100), 200);
    assert.equal(standIn([10, 50], 100), 50);
    assert.equal(standIn([], 100), undefined);
});

test("it asks for one thing at a time, and for none of the steps passed on the way", async () =>
{
    const { pictures, answer } = byHand();
    for (const reach of [50, 100, 200, 300]) {pictures.want(reach, plain);}
    const asked = [];
    for (let i = 0; i < 6; i++)
    {
        const now = await answer();
        assert.ok(now.length <= 1);
        asked.push(...now);
    }
    assert.deepEqual(asked, ["sheet 50", "sheet 300", "paint 300 plain"]);
});

test("another look only paints again, and the old picture is let go of", async () =>
{
    const { pictures, answer, dropped } = byHand();
    pictures.want(50, plain);
    await answer();
    await answer();
    pictures.want(50, { key: "green" });
    assert.deepEqual([pictures.shown().image, pictures.shown().waiting], ["50 plain", true]);
    assert.deepEqual(await answer(), ["paint 50 green"]);
    assert.deepEqual([pictures.shown().image, dropped], ["50 green", ["50 plain"]]);
});

test("closing lets go of every picture, also of one still on its way", async () =>
{
    const { pictures, answer, dropped, changes } = byHand();
    pictures.want(50, plain);
    await answer();
    await answer();
    pictures.want(100, plain);
    await answer();
    pictures.close();
    assert.deepEqual([pictures.shown(), dropped], [null, ["50 plain"]]);
    await answer();
    assert.deepEqual([pictures.shown(), dropped, changes()], [null, ["50 plain", "100 plain"], 1]);
    assert.deepEqual(await answer(), []);
});
