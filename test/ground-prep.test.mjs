import assert from "node:assert/strict";
import { test } from "node:test";

import { shownBy } from "../src/groundwork.ts";
import { tangents } from "../src/settlements/habitability.ts";
import { easeGrade, layStretch } from "../src/settlements/roadbed.ts";
import { settlementsOf } from "../src/settlements/settled.ts";
import { makeSiteMap, siteCells, siteRoom } from "../src/settlements/sites.ts";
import { colourLevel } from "../src/surface.ts";
import { landable } from "../src/system.ts";
import { buildPatch, faceDirection, gridCoordinate, heightAt, levelSpacing, maxLevel, patchKey, patchQuads, squareAt, terrainHeight } from "../src/terrain.ts";

// Settlements and roads level the ground they stand on. The levelled ground has to be one ground:
// the same from every patch and level, for the ship and in the worker, with normals that follow it.

// The sites' land alone, without the roads across it.
const planets = landable.map(body => ({ ...body, terrain: settlementsOf(body.terrain).prepared }));
const [home] = planets;
// The others have only outposts.
const hasTowns = body => ["earth", "desert"].includes(body.terrain.kind);
const side = patchQuads + 1;
const everywhere = [{ x: 0, y: 1, z: 0 }, Math.PI * 600_000];
const natural = terrain => ({ ...terrain, groundwork: null });
const directionOf = ({ x, y, z }) => { const r = Math.hypot(x, y, z); return [x / r, y / r, z / r]; };

// A few sites of every kind on every body.
const samples = planets.flatMap(body =>
{
    const map = makeSiteMap(body.terrain);
    const sites = [
        ...map.sitesNear(...everywhere, hasTowns(body) ? "town" : "outpost"),
        ...!hasTowns(body) ? [] : [0, 1, 2, 3, 4, 5].flatMap(face => map.sitesInPatch({ face, level: 4, x: 7, y: 9 }).filter(({ kind }) => kind === "hamlet" || kind === "farm")),
    ];
    return ["city", "town", "hamlet", "farm", "outpost"].flatMap(kind => sites.filter(site => site.kind === kind).slice(0, 6)).map(site => ({ body, site }));
});

// The point some metres east and north of a site's middle.
function beside(terrain, site, east, north)
{
    const at = directionOf(site.centre);
    const [e, n] = tangents(at);
    return directionOf(Object.fromEntries(["x", "y", "z"].map((axis, c) => [axis, at[c] + (east * e[c] + north * n[c]) / terrain.radius])));
}

function patchAt(terrain, direction, level)
{
    const { face, x, y } = squareAt(...direction, level);
    return build(terrain, face, level, x, y);
}

function build(terrain, face, level, x, y)
{
    return { x, y, ...buildPatch(terrain, { key: patchKey(0, face, level, x, y), body: 0, face, level, x, y }) };
}

test("a direction finds its square again, on every face", () =>
{
    for (let face = 0; face < 6; face++)
    {
        for (const [x, y] of [[0, 0], [31, 0], [5, 27], [16, 16], [31, 31]])
        {
            const at = faceDirection(face, gridCoordinate(5, (x + 0.5) * patchQuads), gridCoordinate(5, (y + 0.4) * patchQuads), []);
            assert.deepEqual(squareAt(...at, 5), { face, level: 5, x, y });
        }
    }
});

test("a site's middle is level, its land gentler than nature's, and the ground outside its own", () =>
{
    let [looked, level] = [0, 0];
    for (const { body: { name, terrain }, site } of samples)
    {
        const label = `${name} ${site.kind} ${site.id}`;
        const wild = natural(terrain);
        const height = (ground, east, north) => heightAt(ground, ...beside(terrain, site, east, north), terrain.finestSpacing);
        const ground = height(terrain, 0, 0);
        assert.ok(Math.abs(ground - height(wild, 0, 0)) < 0.01, `${label} moved its middle`);
        for (let k = 0; k < 8; k++)
        {
            const [c, s] = [Math.cos(k), Math.sin(k)];
            looked++;
            if (Math.abs(height(terrain, 25 * c, 25 * s) - ground) < 0.05) {level++;}
            const outside = 2.05 * site.radius;
            assert.equal(height(terrain, outside * c, outside * s), height(wild, outside * c, outside * s), `${label} reaches too far`);
        }
    }
    // Lakes are cut in after the land is levelled, so one right at a site's middle still dips it.
    assert.ok(level >= 0.9 * looked, `${level} of ${looked} points are level`);
    const roughness = prepared =>
    {
        const slopes = samples.flatMap(({ body: { terrain }, site }) => Array.from({ length: 24 }, (_, n) =>
        {
            const [out, turn] = [0.6 * site.radius * Math.sqrt((n + 0.5) / 24), n * 2.4];
            const [u, v] = [out * Math.cos(turn), out * Math.sin(turn)];
            const height = east => heightAt(prepared ? terrain : natural(terrain), ...beside(terrain, site, east, v), terrain.finestSpacing);
            return Math.abs(height(u + 4) - height(u - 4)) / 8;
        }));
        return slopes.reduce((sum, slope) => sum + slope, 0) / slopes.length;
    };
    assert.ok(roughness(true) < 0.65 * roughness(false), `${roughness(true)} against ${roughness(false)}`);
});

test("a site's land ends inside its cell, and shows only on patches no wider than it", () =>
{
    for (const { terrain } of planets)
    {
        for (const { perFace, largest } of siteCells(terrain.kind))
        {
            assert.ok(siteRoom(terrain.radius, perFace) > 0.9 * largest);
            const wider = Math.log2(perFace) - 1;
            assert.equal(shownBy(largest, levelSpacing(terrain.radius, wider)), 0);
        }
    }
});

test("a patch over a site stands on the ground the ship does, and meets its neighbour", () =>
{
    for (const { body: { name, terrain }, site } of samples)
    {
        // Over the land's edge, where it runs out.
        const at = beside(terrain, site, 0.9 * site.radius, 0);
        for (const level of [colourLevel, 12, maxLevel])
        {
            const patch = patchAt(terrain, at, level);
            const { face, x, y } = squareAt(...at, level);
            for (const [i, j] of [[0, 0], [9, 20], [32, 5]])
            {
                const direction = faceDirection(face, gridCoordinate(level, x * patchQuads + i), gridCoordinate(level, y * patchQuads + j), []);
                const k = (j * side + i) * 3;
                const r = Math.hypot(...patch.origin.map((o, c) => o + patch.positions[k + c]));
                assert.ok(Math.abs(r - terrain.radius - heightAt(terrain, ...direction, levelSpacing(terrain.radius, level))) < 0.01, `${name} ${site.kind} level ${level}`);
            }
            if (x + 1 === 2 ** level) {continue;}
            const next = build(terrain, face, level, x + 1, y);
            for (let j = 0; j < side; j++)
            {
                const [a, b] = [j * side + patchQuads, j * side];
                for (let c = 0; c < 3; c++)
                {
                    assert.ok(Math.abs(patch.origin[c] + patch.positions[a * 3 + c] - next.origin[c] - next.positions[b * 3 + c]) < 0.01);
                    assert.equal(patch.normals[a * 3 + c], next.normals[b * 3 + c]);
                }
                assert.equal(patch.climate[a * 4 + 1], next.climate[b * 4 + 1]);
            }
        }
    }
});

test("from the colour level down a site's ground is levelled as much on every level", () =>
{
    let levelledPoints = 0;
    for (const { body: { name, terrain }, site } of samples)
    {
        const at = directionOf(site.centre);
        const [coarse, fine] = [patchAt(terrain, at, colourLevel), patchAt(terrain, at, colourLevel + 2)];
        for (let j = 0; j < side; j += 4)
        {
            for (let i = 0; i < side; i += 4)
            {
                const k = j * side + i;
                const c = ((fine.y - 4 * coarse.y) * patchQuads / 4 + j / 4) * side + (fine.x - 4 * coarse.x) * patchQuads / 4 + i / 4;
                assert.ok(Math.abs(fine.climate[k * 4 + 1] - coarse.climate[c * 4 + 1]) < 1e-6, `${name} ${site.kind}`);
                assert.ok(Math.abs(fine.water[k * 2] - coarse.water[c * 2]) < 1e-2, `${name} ${site.kind}`);
                if (fine.climate[k * 4 + 1] < 0.5) {levelledPoints++;}
            }
        }
    }
    assert.ok(levelledPoints > 500, `only ${levelledPoints} levelled points`);
});

// The worst and mean angle between a patch's normals and the ground its vertices draw, in radians.
function normalErrors({ origin, positions, normals }, counts)
{
    const vertex = (array, k) => [...array.subarray(k * 3, k * 3 + 3)];
    let [error, flat, checked] = [0, 0, 0];
    for (let j = 1; j < patchQuads; j += 2)
    {
        for (let i = 1; i < patchQuads; i += 2)
        {
            const k = j * side + i;
            if (!counts(k)) {continue;}
            const [a, b, c, d] = [k + 1, k - 1, k + side, k - side].map(n => vertex(positions, n));
            const [u, v] = [a.map((p, n) => p - b[n]), c.map((p, n) => p - d[n])];
            const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
            const angle = to => Math.acos(Math.min(Math.abs(cross.reduce((sum, p, n) => sum + p * to[n], 0)) / Math.hypot(...cross) / Math.hypot(...to), 1));
            error += angle(vertex(normals, k));
            flat += angle(origin);
            checked++;
        }
    }
    return { error, flat, checked };
}

test("normals follow the levelled ground, and best where nothing natural is left", () =>
{
    for (const body of planets)
    {
        const totals = { land: { error: 0, flat: 0, checked: 0 }, smooth: { error: 0, flat: 0, checked: 0 } };
        for (const { site } of samples.filter(sample => sample.body === body))
        {
            for (const out of [0.4, 0.8, 1.2])
            {
                const patch = patchAt(body.terrain, beside(body.terrain, site, out * site.radius, 0), 13);
                const dry = k => body.terrain.seaLevel === null || patch.water[k * 2] < -50;
                const left = k => patch.climate[k * 4 + 1];
                for (const [name, counts] of [["land", k => dry(k) && left(k) < 1], ["smooth", k => dry(k) && left(k) < 1e-6]])
                {
                    const found = normalErrors(patch, counts);
                    for (const key of ["error", "flat", "checked"]) {totals[name][key] += found[key];}
                }
            }
        }
        const { land, smooth } = totals;
        assert.ok(land.checked > 500 && smooth.checked > 100, `${body.name}: ${land.checked} and ${smooth.checked} points`);
        // About the limit for natural ground in terrain.test.mjs.
        assert.ok(land.error < land.flat / 2, `${body.name}: normals miss ${(land.error / land.flat * 100).toFixed(0)}% of the slope`);
        assert.ok(smooth.error / smooth.checked < 0.005, `${body.name}: normals ${smooth.error / smooth.checked} off smooth ground`);
    }
});

test("a road's grade stays within its limit and near the ground, and leaves gentle ground alone", () =>
{
    const ground = Array.from({ length: 60 }, (_, n) => 100 + 40 * Math.sin(n / 5) + (n === 30 ? 25 : 0));
    const road = easeGrade(ground, 50, 0.08);
    for (let n = 1; n < road.length; n++) {assert.ok(Math.abs(road[n] - road[n - 1]) <= 50 * 0.08 + 1e-9);}
    assert.ok(road.every((height, n) => Math.abs(height - ground[n]) < 45));
    const gentle = ground.map((_, n) => 3 * Math.sin(n / 9));
    assert.deepEqual(easeGrade(gentle, 50, 0.08), gentle);
});

test("a road cuts and fills its way over hills, level across, without a step", () =>
{
    const site = samples.find(({ body, site: { kind } }) => body === home && kind === "town").site;
    const wild = natural(home.terrain);
    const [apart, count, shape] = [60, 40, { width: 12, banks: [30, 30] }];
    // Out from beyond the town's own land, with a bend.
    const points = Array.from({ length: count }, (_, n) => beside(wild, site, 2.2 * site.radius + n * apart, 200 * Math.sin(n / 7)));
    const ground = points.map(at => terrainHeight(wild, ...at, wild.finestSpacing));
    const heights = easeGrade(ground, apart, 0.03);
    assert.ok(heights.some((height, n) => height < ground[n] - 1) && heights.some((height, n) => height > ground[n] + 1), "it cuts and fills");
    const works = points.slice(1).map((to, n) => layStretch(wild.radius, points[n], to, [heights[n], heights[n + 1]], shape, [points[n - 1] ?? null, points[n + 2] ?? null]));
    const terrain = { ...wild, groundwork: { worksIn: () => works } };
    const height = at => heightAt(terrain, ...at, terrain.finestSpacing);

    points.forEach((at, n) => assert.ok(Math.abs(height(at) - heights[n]) < 0.01));
    for (let n = 2; n < count - 2; n++)
    {
        // Across the road: level on the bed, natural past the banks, nowhere a jump.
        const away = metres => beside(wild, { centre: { x: points[n][0], y: points[n][1], z: points[n][2] } }, 0, metres);
        assert.ok(Math.abs(height(away(3)) - heights[n]) < 0.5);
        assert.equal(height(away(120)), heightAt(wild, ...away(120), wild.finestSpacing));
        for (let metres = -60; metres < 60; metres += 0.5)
        {
            const cut = Math.max(1, Math.abs(heights[n] - ground[n]) + 5);
            assert.ok(Math.abs(height(away(metres + 0.5)) - height(away(metres))) < 0.5 * (0.8 + 2 * cut / shape.banks[0]), "a step across the road");
        }
    }

    const patch = patchAt(terrain, points[20], maxLevel);
    const { error, flat, checked } = normalErrors(patch, k => patch.climate[k * 4 + 1] < 1);
    assert.ok(checked > 20 && error < flat / 2, `normals miss ${(error / flat * 100).toFixed(0)}% of the slope on ${checked} points`);
});
