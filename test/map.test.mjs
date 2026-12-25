import assert from "node:assert/strict";
import { test } from "node:test";

import { fromSheet, layFrame, northOn, onSheet, turnOn } from "../src/map/frame.ts";
import { makeMapView, needsSheet } from "../src/map/map-view.ts";
import { waterOutlines } from "../src/map/outlines.ts";
import { mapSheet } from "../src/map/sheet.ts";
import { siteName } from "../src/settlements/names.ts";
import { makeRoadNet, roadPoint } from "../src/settlements/road-net.ts";
import { settlementsOf } from "../src/settlements/settled.ts";
import { angleBetween, makeSiteMap, unit } from "../src/settlements/sites.ts";
import { desert, home, moon } from "../src/system.ts";
import { heightAt, lakeDistance, surfaceAt } from "../src/terrain.ts";

// The maps draw what lies on a sheet and move it under the ship, so a place has to lie on it where
// it lies from the ship, also at the poles, and a new sheet must not move what is shown.

const bodies = [home, moon, desert];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vec = ([x, y, z]) => ({ x, y, z });
const middles = axis => [vec(axis), vec(axis.map(v => -v)), { x: 1, y: 2, z: -0.5 }, { x: -1, y: 0, z: 0 }, { x: 0.3, y: -0.9, z: 0.2 }];
/** The lines of a pair of flat arrays, as lists of points. */
const linesOf = ({ points, starts }) => Array.from({ length: starts.length - 1 }, (_, n) => Array.from({ length: starts[n + 1] - starts[n] }, (__, k) => [points[2 * (starts[n] + k)], points[2 * (starts[n] + k) + 1]]));
const turnBetween = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** The bearing from one unit direction to another, clockwise from north, from latitudes and longitudes about the axis. */
function bearing(axis, from, to)
{
    const { middle, east, north } = layFrame({ x: 1, y: 0.1, z: 0.2 }, axis, 1);
    const side = unit(vec([0, 1, 2].map(i => middle[i] - dot(middle, axis) * axis[i])));
    const other = [axis[1] * side[2] - axis[2] * side[1], axis[2] * side[0] - axis[0] * side[2], axis[0] * side[1] - axis[1] * side[0]];
    assert.ok(Math.abs(dot(east, other)) > 0.999 && dot(north, axis) > 0);
    const place = at => [Math.asin(dot(at, axis)), Math.atan2(dot(at, other), dot(at, side))];
    const [[a, l], [b, m]] = [place(from), place(to)];
    return Math.atan2(Math.sin(m - l) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(m - l));
}

test("a place lies on a sheet at its true distance and direction from the middle, and leads back, on every body", () =>
{
    for (const { radius, terrain: { axis } } of bodies)
    {
        for (const [n, at] of middles(axis).entries())
        {
            const frame = layFrame(at, axis, radius);
            for (const [x, y] of [[0, 0], [3, -4], [1200, -300], [-40_000, 25_000], [0, 300_000 * radius / 600_000]])
            {
                const there = fromSheet(frame, x, y);
                assert.ok(Math.abs(Math.hypot(...there) - 1) < 1e-12);
                assert.ok(Math.abs(angleBetween(frame.middle, there) * radius - Math.hypot(x, y)) < 1e-3);
                const back = onSheet(frame, there);
                assert.ok(Math.hypot(back[0] - x, back[1] - y) < 1e-3, `${back} for ${x}, ${y}`);
                if (n > 1 && Math.hypot(x, y) > 1) {assert.ok(turnBetween(bearing(axis, frame.middle, there), Math.atan2(x, y)) < 1e-6);}
            }
        }
    }
});

test("a sheet's frame holds at both poles, and right beside them its up is still north", () =>
{
    for (const { radius, terrain: { axis } } of bodies)
    {
        for (const pole of [1, -1])
        {
            for (const beside of [0, 1e-6, 1, 1000])
            {
                const spot = fromSheet(layFrame(vec(axis.map(v => pole * v)), axis, radius), beside, 0);
                const { middle, east, north } = layFrame(vec(spot), axis, radius);
                for (const [a, b, wanted] of [[middle, east, 0], [middle, north, 0], [east, north, 0], [east, east, 1], [north, north, 1]]) {assert.ok(Math.abs(dot(a, b) - wanted) < 1e-9);}
                if (beside >= 1) {assert.ok(dot(north, axis) > 0);}
            }
        }
    }
});

test("flying straight over a pole turns nothing on the map, and the north mark is gone while north swings round", () =>
{
    const { radius, terrain: { axis } } = home;
    const shown = 10_000;
    for (const pole of [1, -1])
    {
        const over = layFrame(vec(axis.map(v => pole * v)), axis, radius);
        const frame = layFrame(vec(fromSheet(over, 200, -9000)), axis, radius);
        const start = fromSheet(over, 200, -9000);
        let [turned, mark] = [null, null];
        for (let y = -9000; y <= 9000; y += 50)
        {
            const [at, ahead] = [fromSheet(over, 200, y), fromSheet(over, 200, y + 50)];
            const turn = turnOn(frame, at, unit(vec([0, 1, 2].map(i => ahead[i] - at[i]))));
            const north = northOn(frame, at, axis, shown);
            assert.ok(Number.isFinite(turn) && Number.isFinite(north.turn));
            if (turned !== null)
            {
                assert.ok(turnBetween(turn, turned) < 1e-3);
                // The mark never jumps further than it can be seen to.
                assert.ok(turnBetween(north.turn, mark.turn) * Math.min(north.sure, mark.sure) < 0.05);
            }
            [turned, mark] = [turn, north];
        }
        assert.equal(northOn(frame, unit(vec(axis.map(v => pole * v))), axis, shown).sure, 0);
        assert.equal(northOn(frame, start, axis, 9000).sure, 1);
    }
});

/** Where places round a ship lie on a map with its nose up, from the ship, by a sheet's frame. */
function shownBy(frame, ship, nose, places)
{
    const [x, y] = onSheet(frame, ship);
    const turn = turnOn(frame, ship, nose);
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    return places.map(at =>
    {
        const [u, v] = onSheet(frame, at);
        return [(u - x) * c - (v - y) * s, (u - x) * s + (v - y) * c];
    });
}

test("going over to the next sheet moves what is shown by less than 0.7 % of what the map shows, on Home by less than 0.06 %", t =>
{
    // The ground map's use: sheets of 1.6 times what it shows, up to 40 km. The next is asked for
    // when the ship is 0.3 times that from the middle; here it takes until 0.35 to come.
    const largest = {};
    for (const { name, radius, terrain: { axis } } of bodies)
    {
        largest[name] = 0;
        for (const shown of [2000, 10_000, 40_000])
        {
            for (const middle of middles(axis))
            {
                const frame = layFrame(middle, axis, radius);
                for (let way = 0; way < 12; way++)
                {
                    const angle = way * Math.PI / 6;
                    const ship = fromSheet(frame, 0.35 * shown * Math.sin(angle), 0.35 * shown * Math.cos(angle));
                    const next = layFrame(vec(ship), axis, radius);
                    const nose = unit(vec([0, 1, 2].map(i => next.east[i] * 0.6 + next.north[i] * 0.8)));
                    const places = Array.from({ length: 24 }, (_, n) => fromSheet(next, shown * Math.sin(n), shown * Math.cos(n)));
                    const [before, after] = [shownBy(frame, ship, nose, places), shownBy(next, ship, nose, places)];
                    before.forEach(([x, y], n) => { largest[name] = Math.max(largest[name], Math.hypot(x - after[n][0], y - after[n][1]) / shown); });
                }
            }
        }
    }
    t.diagnostic(JSON.stringify(largest));
    assert.ok(largest.Home < 0.0006 && largest.Moon < 0.007 && largest.Desert < 0.001, JSON.stringify(largest));
});

test("a map asks for one sheet at a time, before it comes to the edge, and keeps the old one until the next is there", async () =>
{
    const asked = [];
    const view = makeMapView(question => new Promise(resolve => { asked.push({ question, resolve }); }), { over: 1.6, cells: 32 });
    const frame = layFrame({ x: 1, y: 0, z: 0 }, home.terrain.axis, home.radius);
    const look = (y, shown = 10_000, body = home) => view(body, vec(fromSheet(frame, 0, y)), frame.north, shown);
    const answer = async ({ question: { at, reach, body }, resolve }) =>
    {
        resolve({ sheet: { frame: layFrame(at, bodies[body].terrain.axis, bodies[body].radius), reach }, milliseconds: 1 });
        await new Promise(done => { setTimeout(done); });
    };
    assert.equal(look(0), null);
    assert.equal(look(100), null);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].question.reach, 16_000);
    await answer(asked[0]);
    assert.ok(Math.abs(look(2900).y - 2900) < 1e-3 && Math.abs(look(2900).turn) < 1e-9);
    assert.equal(asked.length, 1);
    const old = look(3100).sheet;
    assert.equal(look(5000).sheet, old);
    assert.equal(asked.length, 2);
    await answer(asked[1]);
    assert.notEqual(look(5000).sheet, old);
    assert.ok(Math.abs(look(5000).y - 1900) < 1e-3);
    // Another body, and a jump far away, have nothing to show until their sheet comes.
    assert.equal(look(5000, 10_000, moon), null);
    assert.equal(look(200_000), null);
    assert.equal(asked.length, 3);
});

test("a map that stays in place is content with a sheet just as wide, and asks again once zoomed in", () =>
{
    assert.equal(needsSheet(50_000, 0, 50_000, 1), false);
    assert.equal(needsSheet(50_000, 0, 50_500, 1), true);
    assert.equal(needsSheet(50_000, 0, 30_000, 1), false);
    assert.equal(needsSheet(50_000, 0, 24_000, 1), true);
});

test("water's outlines are closed rings with the water on their left, round islands and along the edge", () =>
{
    const area = ring => ring.reduce((sum, [x, y], n) => sum + x * ring[(n + 1) % ring.length][1] - y * ring[(n + 1) % ring.length][0], 0) / 2;
    // A round lake 100 m wide with an island 40 m wide in it.
    const lake = linesOf(waterOutlines(40, 4, (x, y) => Math.min(50 - Math.hypot(x, y), Math.hypot(x, y) - 20)));
    assert.equal(lake.length, 2);
    const [island, shore] = lake.map(area).sort((a, b) => a - b);
    assert.ok(Math.abs(shore - Math.PI * 2500) < 80 && Math.abs(island + Math.PI * 400) < 40, `${shore} ${island}`);
    for (const [x, y] of lake.flat()) {assert.ok(Math.min(Math.abs(Math.hypot(x, y) - 50), Math.abs(Math.hypot(x, y) - 20)) < 0.1);}
    // Nothing but water, and none.
    assert.ok(Math.abs(area(linesOf(waterOutlines(10, 5, () => 3))[0]) - 2500) < 1e-6);
    assert.equal(waterOutlines(10, 5, () => -3).starts.length, 1);
    // Two pools that touch at a corner stay two or join, but every ring closes.
    const pools = linesOf(waterOutlines(8, 1, (x, y) => (x + 0.5) * (y + 0.5) + 0.01));
    assert.ok(pools.length > 0 && pools.every(ring => ring.length >= 4 && ring.every(([x, y], n) => Math.hypot(x - ring[(n + 1) % ring.length][0], y - ring[(n + 1) % ring.length][1]) < 1.5)));
});

const { terrain } = home;
const settled = settlementsOf(terrain);
const big = settled.map.sitesNear({ x: 0, y: 1, z: 0 }, 2_000_000, "town");
const city = big.find(({ kind }) => kind === "city");

test("every point of a shore is at sea level or at a lake's", () =>
{
    let [coast, lakes] = [0, 0];
    for (const site of big.slice(0, 12))
    {
        const reach = 20_000;
        const { frame, water } = mapSheet(terrain, { at: site.centre, reach, cells: 96 });
        const natural = { ...terrain, groundwork: null };
        for (const [x, y] of linesOf(water).flat().filter(point => Math.max(...point.map(Math.abs)) < reach))
        {
            const at = fromSheet(frame, x, y);
            const { height, depth } = surfaceAt(natural, ...at, 60);
            assert.ok(Math.abs(depth) < 0.2, `${depth} m deep at the shore`);
            if (lakeDistance(natural, ...at) < 1.6) {lakes++;}
            else
            {
                assert.ok(Math.abs(height - terrain.seaLevel) < 0.2);
                // The ground the ship flies over there has finer bumps, but is as near to it.
                assert.ok(Math.abs(heightAt(natural, ...at, terrain.finestSpacing) - terrain.seaLevel) < 6);
                coast++;
            }
        }
    }
    assert.ok(coast > 100 && lakes > 50, `${coast} on the coast, ${lakes} on lakes`);
});

test("settlements, pads and roads lie where their own data puts them", () =>
{
    for (const body of bodies)
    {
        const own = settlementsOf(body.terrain);
        const site = own.map.sitesNear({ x: 0, y: 1, z: 0 }, 2_000_000, body === moon ? "outpost" : "city")[0];
        const reach = 16_000;
        const sheet = mapSheet(body.terrain, { at: site.centre, reach, cells: 16 });
        const place = ({ x, y }) => fromSheet(sheet.frame, x, y);
        const near = own.map.sitesNear(site.centre, reach + 9000).filter(({ centre, radius }) => angleBetween(sheet.frame.middle, unit(centre)) * body.radius < reach + 1.5 * radius);
        assert.deepEqual(sheet.sites.map(({ id }) => id), near.map(({ id }) => id));
        assert.ok(sheet.pads.length > 0 || body === moon);
        sheet.sites.forEach((mark, n) =>
        {
            assert.equal(mark.name, siteName(body.terrain, near[n]));
            assert.ok(angleBetween(place(mark), unit(near[n].centre)) * body.radius < 0.1);
        });
        for (const pad of sheet.pads) {assert.ok(angleBetween(place(pad), own.pads.padOf(near.find(({ id }) => id === pad.site)).at) * body.radius < 0.1);}
        for (const rank of ["highway", "lane"])
        {
            const roads = own.roads.net.roadsNear(sheet.frame.middle, reach, rank);
            const ground = roads.flatMap(road => Array.from(road.heights, (_, n) => roadPoint(road, n)));
            const lines = linesOf(rank === "highway" ? sheet.highways : sheet.lanes);
            assert.ok(rank === "lane" || lines.length > 0);
            for (const line of lines)
            {
                assert.ok(line.length > 1);
                // Only a line's ends may lie beyond the sheet.
                assert.ok(line.slice(1, -1).every(([x, y]) => Math.hypot(x, y) <= reach));
                for (const [x, y] of line) {assert.ok(ground.some(at => angleBetween(place({ x, y }), at) * body.radius < 0.1));}
            }
        }
    }
});

test("a small sheet over a city's landing pad has the pad and the city, whose middle lies beyond it", () =>
{
    const { at, radius } = settled.pads.padOf(city);
    const { sites, pads } = mapSheet(terrain, { at: vec(at), reach: 1000, cells: 16 });
    const [mark] = sites.filter(({ id }) => id === city.id);
    assert.ok(Math.hypot(mark.x, mark.y) > 1000);
    assert.deepEqual(pads.filter(({ site }) => site === city.id).map(pad => [Math.round(pad.x), Math.round(pad.y), pad.radius]), [[0, 0, radius]]);
});

test("a sheet is the same from a fresh start, and a wide one has only the big settlements and highways", () =>
{
    const ground = { at: city.centre, reach: 12_000, cells: 32 };
    const fresh = { ...terrain };
    assert.deepEqual(mapSheet(fresh, ground), mapSheet(terrain, ground));
    const wide = mapSheet(terrain, { ...ground, reach: 100_000 });
    assert.ok(wide.sites.length > 1 && wide.sites.every(({ kind }) => kind === "city" || kind === "town"));
    assert.ok(wide.highways.points.length > 0);
    assert.equal(wide.lanes.points.length + wide.pads.length, 0);
});

test("roads' lines alone are those of the whole roads", () =>
{
    const net = makeRoadNet(settled.prepared, makeSiteMap(terrain));
    const at = unit(city.centre);
    const line = ({ id, rank, points, cells }) => ({ id, rank, points, cells });
    assert.deepEqual(net.linesNear(at, 15_000).map(line), settled.roads.net.roadsNear(at, 15_000).map(line));
});
