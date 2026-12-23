import assert from "node:assert/strict";
import { test } from "node:test";

import { chartSizes, drawChart, layoutOf } from "../src/settlements/ground-chart.ts";
import { tangents } from "../src/settlements/habitability.ts";
import { layOut, plotsOf } from "../src/settlements/layout.ts";
import { makeRoadNet, roadPoint } from "../src/settlements/road-net.ts";
import { roadWorks } from "../src/settlements/road-works.ts";
import { settlementsOf } from "../src/settlements/settled.ts";
import { angleBetween, makeSiteMap, unit } from "../src/settlements/sites.ts";
import { planets } from "../src/system.ts";
import { buildPatch, faceDirection, gridCoordinate, heightAt, maxLevel, patchQuads, squareAt } from "../src/terrain.ts";

// Roads and streets come from the planet's seed alone: every worker and the ship must agree on
// them whatever they were asked for before, and the ground has to run through under them.

const [home, moon] = planets;
const settled = settlementsOf(home.terrain);
const side = patchQuads + 1;
const sitesOf = (body, smallest) => settlementsOf(body.terrain).map.sitesNear({ x: 0, y: 1, z: 0 }, Math.PI * 600_000, smallest);
const homeSites = sitesOf(home, "town");
const [city] = homeSites.filter(({ kind }) => kind === "city");
const town = homeSites.find(({ kind }) => kind === "town");
const hamlet = settled.map.sitesNear(town.centre, 40_000).find(({ kind }) => kind === "hamlet");
const samples = [[home, city], [home, town], [home, hamlet], [moon, sitesOf(moon, "outpost")[0]], ...sitesOf(planets[2], "town").slice(0, 2).map(site => [planets[2], site])];
const roads = settled.roads.net.roadsNear(unit(town.centre), 30_000);
const metres = (a, b) => angleBetween(a, b) * home.radius;

test("roads are the same from a fresh map, asked for in another order", () =>
{
    const fresh = makeRoadNet(settled.prepared, makeSiteMap(home.terrain));
    fresh.roadsNear(unit(city.centre), 5000);
    fresh.roadsNear(unit(hamlet.centre), 1000);
    assert.ok(roads.some(({ rank }) => rank === "lane") && roads.some(({ rank }) => rank === "highway"));
    assert.deepEqual(fresh.roadsNear(unit(town.centre), 30_000), roads);
});

test("a road joins its site to another or to a highway, climbs gently and keeps out of the water", () =>
{
    const sites = settled.map.sitesNear(town.centre, 200_000);
    const highways = settled.roads.net.roadsNear(unit(town.centre), 60_000, "highway");
    const grades = [];
    for (const road of roads)
    {
        const count = road.heights.length;
        const starts = sites.some(site => metres(unit(site.centre), roadPoint(road, 0)) < 1);
        assert.ok(starts, "it starts at a site");
        const end = roadPoint(road, count - 1);
        const meets = sites.some(site => metres(unit(site.centre), end) < 1)
            || highways.some(other => other !== road && Array.from(other.heights, (_, n) => metres(roadPoint(other, n), end)).some(away => away < 600));
        assert.ok(meets, "it ends at a site or a highway");
        for (let n = 1; n < count; n++)
        {
            grades.push(Math.abs(road.heights[n] - road.heights[n - 1]) / (road.along[n] - road.along[n - 1]));
            assert.ok(road.along[n] - road.along[n - 1] < 200);
        }
        assert.ok(road.ground.every(height => height > -30), "no road runs into the sea");
    }
    grades.sort((a, b) => a - b);
    assert.ok(grades[Math.floor(grades.length * 0.9)] < 0.12, `nine tenths climb less than ${grades[Math.floor(grades.length * 0.9)]}`);
});

test("the ground runs along a road's bed, and patches beside each other agree on it", () =>
{
    const road = roads.find(({ rank }) => rank === "highway");
    const middle = Math.floor(road.heights.length / 2);
    const at = roadPoint(road, middle);
    assert.ok(Math.abs(heightAt(home.terrain, ...at, home.terrain.finestSpacing) - road.heights[middle]) < 1);
    const { face, x, y } = squareAt(...at, maxLevel);
    const build = across => buildPatch(home.terrain, { key: "", body: 0, face, level: maxLevel, x: x + across, y });
    const [left, right] = [build(0), build(1)];
    const place = (patch, k) => patch.origin.map((o, c) => o + patch.positions[k * 3 + c]);
    for (let j = 0; j < side; j++)
    {
        const [a, b] = [place(left, j * side + patchQuads), place(right, j * side)];
        assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.01);
    }
    const [dx, dy, dz] = faceDirection(face, gridCoordinate(maxLevel, x * patchQuads + 7), gridCoordinate(maxLevel, y * patchQuads + 9), []);
    assert.ok(Math.abs(Math.hypot(...place(left, 9 * side + 7)) - home.radius - heightAt(home.terrain, dx, dy, dz, home.terrain.finestSpacing)) < 0.01);
});

test("roads handed over make the same ground as roads worked out here", () =>
{
    const at = unit(town.centre);
    const works = roadWorks(home.terrain, { roadsNear: () => assert.fail("it knows them already") });
    works.learn(settled.roads.works.blocksNear(at, 6000));
    const [east] = tangents(at);
    const height = groundwork => Array.from({ length: 60 }, (_, n) =>
    {
        const away = (n - 30) * 90 / home.radius;
        return heightAt({ ...settled.prepared, groundwork }, ...unit({ x: at[0] + away * east[0], y: at[1] + away * east[1], z: at[2] + away * east[2] }), home.terrain.finestSpacing);
    });
    assert.deepEqual(height(works), height(settled.roads.works));
});

const area = corners => corners.reduce((sum, [x, y], n) =>
{
    const [u, v] = corners[(n + 1) % corners.length];
    return sum + (x * v - y * u) / 2;
}, 0);

const inside = ([x, y], corners) => corners.every(([ax, ay], n) =>
{
    const [bx, by] = corners[(n + 1) % corners.length];
    return (bx - ax) * (y - ay) - (by - ay) * (x - ax) > 0;
});

const middleOf = corners => [0, 1].map(axis => corners.reduce((sum, corner) => sum + corner[axis], 0) / corners.length);

test("every site has streets, plots that don't overlap and one landing pad", () =>
{
    for (const [body, site] of samples)
    {
        const known = settlementsOf(body.terrain);
        const layout = layoutOf(known, site);
        const { streets, blocks, pad } = layout;
        assert.ok(streets.length > 3, `${body.name} ${site.kind}`);
        assert.equal(blocks.filter(({ use }) => use === "pad").length, 1);
        const landing = blocks.find(({ use }) => use === "pad");
        assert.ok(inside(pad.middle, landing.corners));
        const built = blocks.filter(({ use }) => use !== "farm");
        for (const block of blocks) {assert.ok(area(block.corners) > 100, "a block is folded");}
        for (const block of built.slice(0, 300))
        {
            assert.ok(blocks.every(other => other === block || !inside(middleOf(block.corners), other.corners)), "blocks overlap");
            for (const plot of plotsOf(layout, block)) {assert.ok(area(plot.corners) > 0);}
        }
    }
});

test("a layout is the same every time", () =>
{
    const roadsHere = settled.roads.net.roadsNear(unit(town.centre), 1.5 * town.radius);
    assert.deepEqual(layOut(settled.prepared, town, roadsHere, 5000), layOut(settled.prepared, town, roadsHere, 5000));
});

test("a cell of a chart lists every strip near a pixel in it, and the charts round a city aren't full", () =>
{
    for (const [level, { cell, cells, margin }] of chartSizes.slice(0, 2).entries())
    {
        const chart = drawChart(settled, home.terrain, level, unit(city.centre));
        assert.equal(chart.full, false);
        const read = n => chart.texels.subarray(n * 4, n * 4 + 4);
        const strips = n => Array.from({ length: read(n)[1] }, (_, k) => [...read(read(n)[0] + 2 * k), ...read(read(n)[0] + 2 * k + 1)]);
        const all = new Map();
        for (let n = 0; n < cells * cells; n++) {for (const strip of strips(n)) {all.set(strip.join(), strip);}}
        assert.ok(all.size > 20);
        for (let n = 0; n < 200; n++)
        {
            // Places scattered over the window's middle, where the city is.
            const at = [Math.sin(n * 1.7), Math.cos(n * 2.3)].map(v => v * Math.min(4000, cell * cells / 3));
            const [i, j] = at.map(v => Math.floor(v / cell + cells / 2));
            const listed = new Set(strips(j * cells + i).map(strip => strip.join()));
            for (const [key, [ax, ay, bx, by, half]] of all)
            {
                const [dx, dy] = [bx - ax, by - ay];
                const t = Math.min(1, Math.max(0, ((at[0] - ax) * dx + (at[1] - ay) * dy) / (dx * dx + dy * dy)));
                if (Math.hypot(at[0] - ax - t * dx, at[1] - ay - t * dy) < half + margin) {assert.ok(listed.has(key), `level ${level} leaves out a strip`);}
            }
        }
    }
});
