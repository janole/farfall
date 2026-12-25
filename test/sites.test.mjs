import assert from "node:assert/strict";
import { test } from "node:test";

import { slopeAcross } from "../src/settlements/habitability.ts";
import { settlementsOf } from "../src/settlements/settled.ts";
import { makeSiteMap, siteId } from "../src/settlements/sites.ts";
import { desert, home, landable, moon, ocean, volcanic } from "../src/system.ts";
import { heightAt, makeTerrain, surfaceAt, riftAt } from "../src/terrain.ts";

const faces = [0, 1, 2, 3, 4, 5];
const everywhere = [{ x: 0, y: 1, z: 0 }, Math.PI * 600_000];
const ids = sites => sites.map(({ id }) => id).sort((a, b) => a - b);
const directionOf = ({ x, y, z }) => { const r = Math.hypot(x, y, z); return [x / r, y / r, z / r]; };
const groundBetween = (terrain, a, b) =>
{
    const [p, q] = [directionOf(a), directionOf(b)];
    return 2 * Math.asin(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / 2) * terrain.radius;
};

// The others have only outposts.
const hasTowns = body => ["earth", "desert"].includes(body.terrain.kind);
const maps = new Map(landable.map(body => [body, makeSiteMap(body.terrain)]));
// Every big site, and every small one on a part of each face.
const samples = new Map(landable.map(body => [body, [
    ...maps.get(body).sitesNear(...everywhere, hasTowns(body) ? "town" : "outpost"),
    ...!hasTowns(body) ? [] : faces.flatMap(face => maps.get(body).sitesInPatch({ face, level: 3, x: 2 + face % 3, y: 3 }).filter(({ kind }) => kind === "hamlet" || kind === "farm")),
]]));

function counts(sites)
{
    const result = {};
    for (const { kind } of sites) {result[kind] = (result[kind] ?? 0) + 1;}
    return result;
}

test("a handful of cities on Home and Desert, small places far in the majority, and only outposts on the Moon", () =>
{
    for (const body of [home, desert])
    {
        const { city, town } = counts(samples.get(body));
        assert.ok(city >= 5 && city <= 10, `${body.name} has ${city} cities`);
        assert.ok(town > 20 * city, `${body.name} has ${town} towns`);
        const oneFace = counts(maps.get(body).sitesInPatch({ face: 0, level: 0, x: 0, y: 0 }));
        assert.ok(oneFace.hamlet + oneFace.farm > 5 * (oneFace.town + oneFace.city), JSON.stringify(oneFace));
    }
    const outposts = counts(maps.get(moon).sitesNear(...everywhere));
    assert.deepEqual(Object.keys(outposts), ["outpost"]);
    assert.ok(outposts.outpost > 20 && outposts.outpost < 200, `${outposts.outpost} outposts`);
});

test("the other worlds are thinly settled, with nothing in a crevasse or a lava channel", () =>
{
    for (const body of landable)
    {
        if (hasTowns(body)) {continue;}
        const sites = maps.get(body).sitesNear(...everywhere);
        assert.ok(sites.length > 20 && sites.length < 1200, `${body.name} has ${sites.length} sites`);
        for (const { centre, kind } of sites) {assert.equal(riftAt(body.terrain, ...directionOf(centre)), 0, `${body.name} ${kind}`);}
    }
    assert.ok(maps.get(volcanic).sitesNear(...everywhere).some(({ kind }) => kind === "geothermal"));
    const { city, town } = counts(samples.get(ocean));
    assert.ok(city >= 3 && town > 100, `${city} cities and ${town} towns on the islands`);
});

test("other seeds get a handful of cities too", () =>
{
    for (const { terrain } of [home, desert])
    {
        for (const seed of [1, 2, 3])
        {
            const cities = makeSiteMap(makeTerrain({ ...terrain, seed })).sitesNear(...everywhere, "city").length;
            assert.ok(cities >= 4 && cities <= 12, `${terrain.kind} seed ${seed}: ${cities}`);
        }
    }
});

test("sites stand on the ground the ship lands on, out of the water and off steep ground", () =>
{
    for (const body of landable)
    {
        // A road may cut across a small site's middle, so without them.
        const terrain = settlementsOf(body.terrain).prepared;
        for (const site of samples.get(body))
        {
            const at = directionOf(site.centre);
            assert.ok(surfaceAt(terrain, ...at, terrain.finestSpacing).depth < 0, `${body.name} ${site.kind} ${site.id} is in the water`);
            const height = Math.hypot(site.centre.x, site.centre.y, site.centre.z) - terrain.radius;
            assert.ok(Math.abs(height - heightAt(terrain, ...at, terrain.finestSpacing)) < 0.01);
            const across = { city: 2500, town: 800, hamlet: 200, farm: 200 }[site.kind] ?? 300;
            assert.ok(slopeAcross(terrain, at, across) < 0.14, `${body.name} ${site.kind} ${site.id} is on steep ground`);
        }
    }
});

test("home's sites keep off the ice caps", () =>
{
    const { axis } = home.terrain;
    for (const { centre } of samples.get(home))
    {
        const at = directionOf(centre);
        assert.ok(Math.abs(at[0] * axis[0] + at[1] * axis[1] + at[2] * axis[2]) < 0.97);
    }
});

test("the same seed gives the same sites whatever was asked for before, another seed others", () =>
{
    for (const body of [home, desert])
    {
        const patch = { face: 1, level: 4, x: 7, y: 6 };
        const kept = maps.get(body).sitesInPatch(patch);
        assert.ok(kept.length > 0);
        assert.deepEqual(makeSiteMap(makeTerrain({ ...body.terrain })).sitesInPatch(patch), kept);
        assert.notDeepEqual(makeSiteMap(makeTerrain({ ...body.terrain, seed: 5 })).sitesInPatch(patch), kept);
    }
});

test("a patch's sites are its children's together", () =>
{
    for (const [level, x, y] of [[2, 1, 2], [5, 12, 17], [8, 100, 130]])
    {
        const map = maps.get(home);
        const children = [[0, 0], [1, 0], [0, 1], [1, 1]].flatMap(([i, j]) => map.sitesInPatch({ face: 4, level: level + 1, x: 2 * x + i, y: 2 * y + j }));
        assert.deepEqual(ids(children), ids(map.sitesInPatch({ face: 4, level, x, y })));
    }
});

test("a circle holds the sites the patches do, across the faces' edges too", () =>
{
    for (const [body, smallest, distance] of [[home, "town", 200_000], [desert, "town", 200_000], [home, undefined, 25_000]])
    {
        const map = maps.get(body);
        const all = faces.flatMap(face => map.sitesInPatch({ face, level: 0, x: 0, y: 0 }, smallest));
        // Two edges, a corner, the middle of a face, and a place with small sites round it.
        for (const at of [{ x: 1, y: 1, z: 0.1 }, { x: 0.2, y: -1, z: 1 }, { x: 1, y: 1, z: 1 }, { x: 0, y: 0, z: -3 }, all.at(-1).centre])
        {
            const near = all.filter(site => groundBetween(body.terrain, site.centre, at) <= distance);
            assert.deepEqual(ids(map.sitesNear(at, distance, smallest)), ids(near));
        }
    }
});

test("no two sites overlap, and small ones keep clear of cities", () =>
{
    const map = maps.get(home);
    const cities = map.sitesNear(...everywhere, "city");
    for (const city of cities.slice(0, 3))
    {
        const around = map.sitesNear(city.centre, 60_000);
        assert.ok(around.length > 10, `${around.length} sites round a city`);
        for (const [n, a] of around.entries())
        {
            for (const b of around.slice(n + 1)) {assert.ok(groundBetween(home.terrain, a.centre, b.centre) > a.radius + b.radius, `${a.kind} and ${b.kind} overlap`);}
            if (a.kind !== "city") {assert.ok(groundBetween(home.terrain, a.centre, city.centre) > 2 * city.radius);}
        }
    }
});

test("most places are lived in, some abandoned, few silent, cities never abandoned, and each society has its share", () =>
{
    for (const body of landable)
    {
        const sites = samples.get(body);
        const share = state => sites.filter(site => site.state === state).length / sites.length;
        assert.ok(share("lived") > 0.6 && share("abandoned") > share("silent") && share("silent") > 0, body.name);
        assert.ok(sites.every(({ kind, state }) => kind !== "city" || state !== "abandoned"));
        const societies = new Set(sites.map(({ society }) => society));
        assert.ok(societies.size >= 2 && societies.size <= 4, `${body.name} has ${societies.size} societies`);
    }
});

test("no two cells of any planet share an id", () =>
{
    const seen = new Set();
    let cells = 0;
    for (const { terrain } of [home, desert])
    {
        for (const face of faces)
        {
            for (let k = 0; k < 256 * 256; k++, cells++) {seen.add(siteId(terrain.seed, 2, face, k % 256, Math.floor(k / 256)));}
        }
    }
    assert.equal(seen.size, cells);
    assert.ok([...seen].every(id => Number.isSafeInteger(id)));
});
