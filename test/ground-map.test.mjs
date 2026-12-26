import assert from "node:assert/strict";
import { test } from "node:test";

import { followNose, fromShip, mapReach, mapReady, mapShare, mostMoved, needsPicture, pickNames } from "../src/map/ground-map.ts";
import { paintGround } from "../src/map/paint.ts";

// The ground map on the HUD only moves a painted picture, so what changes in steps, the picture, the
// names and the turn, must not do so back and forth or at a glance.

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const degrees = Math.PI / 180;

test("the map reaches four times the height, within limits", () =>
{
    assert.deepEqual([0, 400, 500, 1500, 8000, 10_000, 12_000].map(mapReach), [2000, 2000, 2000, 6000, 32_000, 40_000, 40_000]);
});

test("the map fades out round 10 km above the ground, and has its sheet before it comes back", () =>
{
    assert.deepEqual([0, 9000, 10_000, 11_000, 1e6].map(mapShare), [1, 1, 0.5, 0, 0]);
    for (let height = 8000; height < 14_000; height += 50)
    {
        assert.ok(mapShare(height + 50) <= mapShare(height));
        if (mapShare(height) > 0) {assert.ok(mapReady(height) && mapReady(height + 1000), `at ${height} m`);}
    }
    assert.ok(!mapReady(20_000));
});

test("a picture is painted again once it is stretched or shrunk visibly, and not for the one just painted", () =>
{
    assert.ok(!needsPicture(5000, 5000) && !needsPicture(5000, 5500) && !needsPicture(5500, 5000));
    assert.ok(needsPicture(5000, 6000) && needsPicture(6000, 5000));
    // A whole climb takes few.
    let [painted, count] = [mapReach(0), 0];
    for (let height = 0; height < 10_000; height += 10)
    {
        if (needsPicture(painted, mapReach(height))) {[painted, count] = [mapReach(height), count + 1];}
    }
    assert.ok(count > 10 && count < 25, `${count} pictures`);
});

test("the map turns with the nose in level flight, and keeps its last way straight up and down", () =>
{
    const up = [0, 1, 0];
    const nose = (heading, pitch) => [Math.sin(heading) * Math.cos(pitch), Math.sin(pitch), Math.cos(heading) * Math.cos(pitch)];
    assert.equal(followNose(null, up, up, 1 / 60), null, "never level yet");
    const level = followNose([0, 0, 1], nose(1.2, 0.5), up, 1 / 60);
    assert.ok(dot(level, nose(1.2, 0)) > 1 - 1e-9);
    for (const pitch of [90, 87, -87, -90])
    {
        const held = followNose(level, nose(4, pitch * degrees), up, 1 / 60);
        assert.ok(dot(held, level) > 1 - 1e-9, `at ${pitch}°`);
    }
    // Through a loop the nose turns right round over the top; the map swings over in several frames.
    let way = [0, 0, 1];
    let most = 0;
    for (let pitch = 0; pitch <= 180; pitch += 0.5)
    {
        const next = followNose(way, nose(0.02, pitch * degrees), up, 1 / 60);
        assert.ok(Math.abs(Math.hypot(...next) - 1) < 1e-9 && Math.abs(next[1]) < 1e-9);
        most = Math.max(most, Math.acos(Math.min(1, dot(way, next))));
        way = next;
    }
    assert.ok(dot(way, nose(0.02, Math.PI)) > 0.999);
    assert.ok(most < 60 * degrees, `${(most / degrees).toFixed(0)}° in one frame`);
});

test("nothing on the map moves further than reckoned between two poses", () =>
{
    const radius = 136;
    const before = { x: 300, y: -200, turn: 0.4, shown: 6000 };
    for (const change of [{ x: 330 }, { y: -260 }, { turn: 0.43 }, { shown: 6100 }, { shown: 5900 }, { x: 280, y: -150, turn: 0.35, shown: 6050 }])
    {
        const now = { ...before, ...change };
        const most = mostMoved(before, now, radius);
        let seen = 0;
        for (let angle = 0; angle < 6.3; angle += 0.05)
        {
            // What was at the rim or halfway to it.
            for (const share of [0.5, 1])
            {
                const [at, to] = [before, now].map(pose => fromShip([before.x + share * before.shown * Math.cos(angle), before.y + share * before.shown * Math.sin(angle)], pose).map(v => v * radius / pose.shown));
                seen = Math.max(seen, Math.hypot(to[0] - at[0], to[1] - at[1]));
            }
        }
        assert.ok(seen <= most * 1.0001 && most < 2 * seen, `${JSON.stringify(change)}: ${seen} of ${most}`);
    }
    assert.equal(mostMoved(before, before, radius), 0);
});

test("a place ahead of the nose is up on the map", () =>
{
    for (let turn = -3; turn <= 3; turn += 0.5)
    {
        const ship = { x: 300, y: -200, turn };
        const at = (ahead, right) => fromShip([300 + ahead * Math.sin(turn) + right * Math.cos(turn), -200 + ahead * Math.cos(turn) - right * Math.sin(turn)], ship);
        for (const [x, y] of [[0, 1000], [500, 0], [-700, -40]])
        {
            const spot = at(y, x);
            assert.ok(Math.hypot(spot[0] - x, spot[1] - y) < 1e-6);
        }
    }
});

const room = { radius: 136, tilt: 0.6, high: 17 };
const site = (id, kind, x, y, half = 25) => ({ id, kind, x, y, half });
const turned = (all, turn) => all.map(one => ({ ...one, x: one.x * Math.cos(turn) - one.y * Math.sin(turn), y: one.x * Math.sin(turn) + one.y * Math.cos(turn) }));
const names = (all, picked = null, before = [], where = room) => [...pickNames(all, picked, new Set(before), where)];

test("the picked settlement is always named, the others from the big ones on where there is room", () =>
{
    const all = [site(9, "farm", 10, 0), site(1, "city", 60, 0), site(2, "town", 65, 20), site(3, "town", -60, 0), site(4, "outpost", 0, 75), site(5, "hamlet", 0, -80)];
    assert.deepEqual(names(all), [1, 3, 4], "not over each other, at most three");
    assert.deepEqual(names(all, 9)[0], 9, "even a farm");
    assert.deepEqual(names([site(1, "farm", 130, 0)], 1), [1], "even at the rim");
    assert.deepEqual(names([site(1, "farm", 30, 0), site(2, "city", 130, 0)]), [], "no farm, and none over the rim");
});

test("names neither come nor go nor meet as the map turns", () =>
{
    let seed = 1;
    const random = () => (seed = seed * 16_807 % 2_147_483_647) / 2_147_483_647;
    for (let round = 0; round < 40; round++)
    {
        const all = ["city", "town", "town", "outpost", "hamlet", "hamlet"].map((kind, id) =>
        {
            const [r, angle] = [125 * Math.sqrt(random()), random() * 7];
            return site(id, kind, r * Math.cos(angle), r * Math.sin(angle), 18 + 25 * random());
        });
        const first = names(all, 3);
        for (let turn = 0; turn < 2 * Math.PI; turn += 0.05)
        {
            const now = turned(all, turn);
            assert.deepEqual(names(now, 3, first), names(all, 3, first));
            const shown = now.filter(({ id }) => first.includes(id));
            for (const a of shown)
            {
                for (const b of shown)
                {
                    assert.ok(a.id >= b.id || Math.abs(a.x - b.x) >= a.half + b.half || Math.abs(a.y - b.y) * room.tilt >= room.high, `${a.id} and ${b.id}`);
                }
            }
        }
    }
});

test("a name that is there stays while another of its kind comes as near, and needs less room", () =>
{
    const two = [site(1, "town", 30, 0), site(2, "town", 40, 0)];
    assert.deepEqual(names(two), [1]);
    assert.deepEqual(names(two, null, [2]), [2]);
    const edge = [site(1, "town", 115, 0)];
    assert.deepEqual([names(edge), names(edge, null, [1])], [[], [1]]);
});

test("the picture has the sheet's middle in its middle and up at its top, water under the roads", () =>
{
    const calls = [];
    const context = new Proxy({}, { get: (own, key) => own[key] ?? ((...args) => { calls.push([key, ...args, own.strokeStyle]); }), set: (own, key, value) => Reflect.set(own, key, value) });
    const lines = (...points) => ({ points: Float32Array.from(points), starts: Uint32Array.from([0, points.length / 2]) });
    const sheet = { reach: 1000, water: lines(0, 0, 500, 0, 0, 500), highways: lines(0, 1000, 1000, 0), lanes: { points: new Float32Array(), starts: Uint32Array.from([0]) } };
    paintGround(context, { sheet, ink: { water: "blue", highway: "red", lane: "white", edge: "black", bold: 1 }, side: 200, unit: 1 });
    const steps = calls.filter(([name]) => name === "moveTo" || name === "lineTo").map(([, x, y]) => [x, y]);
    assert.deepEqual(steps, [[100, 100], [150, 100], [100, 50], [100, 0], [200, 100]]);
    assert.ok(calls.findIndex(([name]) => name === "fill") < calls.findIndex(([name, colour]) => name === "stroke" && colour === "red"));
});
