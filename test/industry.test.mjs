import assert from "node:assert/strict";
import { test } from "node:test";

import { clearOfRoads, onSite } from "../src/industry/compound.ts";
import { buildWorks } from "../src/industry/works.ts";
import { layoutOf } from "../src/settlements/ground-chart.ts";
import { onPlanet, siteFrame } from "../src/settlements/layout.ts";
import { settlementsOf } from "../src/settlements/settled.ts";
import { isWorks, makeSiteMap } from "../src/settlements/sites.ts";
import { desert, home, moon } from "../src/system.ts";
import { heightAt } from "../src/terrain.ts";

// Works are built by rules from the seed alone, so the rules have to hold for every site: level
// ground under everything, nothing on a road or on the pad, and one site near and far.

const pole = { x: 0, y: 1, z: 0 };
const samples = [[home, "plant", 6e5], [home, "geothermal", 1.9e6], [desert, "mine", 3e5]].flatMap(([body, kind, distance]) =>
{
    const settled = settlementsOf(body.terrain);
    return settled.map.sitesNear(pole, distance, kind).filter(site => site.kind === kind).slice(0, 8).map(site => ({ body, site, layout: layoutOf(settled, site) }));
});

/** A mesh's vertices along the compound's axes: out through the gate, across and up. */
function alongCompound({ position }, { site, layout: { compound } })
{
    const { middle, east, north } = siteFrame(site);
    const [c, s] = [Math.cos(compound.turn), Math.sin(compound.turn)];
    return Array.from({ length: position.length / 3 }, (_, n) =>
    {
        const [a, b, z] = [east, north, middle].map(axis => axis.reduce((sum, v, k) => sum + v * position[n * 3 + k], 0));
        return [a * c + b * s, b * c - a * s, z];
    });
}

test("every kind of works is found, on its own kind of planet, and the settlements stay where they are without them", () =>
{
    assert.deepEqual([...new Set(samples.map(({ site }) => site.kind))], ["plant", "geothermal", "mine"]);
    assert.ok(samples.length >= 18, String(samples.length));
    assert.ok(!settlementsOf(moon.terrain).map.sitesNear(pole, 6e5, "outpost").some(({ kind }) => isWorks(kind)));
    // Works give way to settlements, never the other way round.
    const { map } = settlementsOf(home.terrain);
    for (const { site, body } of samples.filter(({ body }) => body === home).slice(0, 4))
    {
        const fresh = makeSiteMap(body.terrain);
        assert.deepEqual(fresh.sitesNear(site.centre, 100, site.kind), map.sitesNear(site.centre, 100, site.kind));
    }
});

test("the ground under a compound is level", () =>
{
    for (const { body: { terrain }, site, layout: { compound, roads } } of samples)
    {
        const level = Math.hypot(site.centre.x, site.centre.y, site.centre.z) - terrain.radius;
        for (const [a, b] of [[0, 0], [1, 1], [-1, 1], [1, -1], [-1, -1], [0.5, -0.8], [-0.6, 0.3]])
        {
            const spot = [a * compound.half[0], b * compound.half[1]];
            if (!clearOfRoads(compound, roads, spot, 40)) {continue;}
            const height = heightAt(terrain, ...onPlanet(siteFrame(site), onSite(compound, spot), terrain.radius), terrain.finestSpacing);
            assert.ok(Math.abs(height - level) < 0.5, `${site.kind} ${site.id}: ${height - level} m off at ${a}, ${b}`);
        }
    }
});

test("everything stands inside the fence, its foot in the ground, and keeps off the landing pad", () =>
{
    for (const sample of samples)
    {
        const { compound: { half }, compound, pad } = sample.layout;
        const mesh = buildWorks(sample.site, sample.layout, false);
        assert.ok(mesh.position.every(Number.isFinite) && mesh.normal.every(Number.isFinite));
        const cell = compound.cells.find(({ unit }) => unit === "pad");
        assert.ok(Math.hypot(...onSite(compound, cell.middle).map((v, c) => v - pad.middle[c])) < 0.01);
        for (const [x, y, z] of alongCompound(mesh, sample))
        {
            // A crane's jib may reach over the fence.
            assert.ok(z > 20 || Math.abs(x) < half[0] + 2 && Math.abs(y) < half[1] + 2, `${sample.site.id}: ${x}, ${y}, ${z}`);
            assert.ok(z > -2.5 && z < 200);
            assert.ok(Math.hypot(x - cell.middle[0], y - cell.middle[1]) > pad.radius, `${sample.site.id}: something on the pad`);
        }
    }
});

test("a site is the same on every visit, and has the same lamps and plumes from near and far", () =>
{
    for (const { site, layout } of samples)
    {
        const [near, again, far] = [buildWorks(site, layout, false), buildWorks(site, layout, false), buildWorks(site, layout, true)];
        assert.deepEqual(near.position, again.position);
        assert.deepEqual(near.lamps, far.lamps);
        assert.deepEqual(near.plumes, far.plumes);
        assert.ok(far.indices.length < near.indices.length * 0.6);
        assert.equal(near.lamps.length > 0, site.state !== "abandoned");
    }
});

test("faces turn their lit side out", () =>
{
    for (const { site, layout } of samples.slice(0, 20))
    {
        const { position, normal, indices } = buildWorks(site, layout, true);
        for (let n = 0; n < indices.length; n += 3)
        {
            const [a, b, c] = [0, 1, 2].map(k => position.subarray(indices[n + k] * 3, indices[n + k] * 3 + 3));
            const [u, v] = [b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k])];
            const own = normal.subarray(indices[n] * 3, indices[n] * 3 + 3);
            const facing = (u[1] * v[2] - u[2] * v[1]) * own[0] + (u[2] * v[0] - u[0] * v[2]) * own[1] + (u[0] * v[1] - u[1] * v[0]) * own[2];
            assert.ok(facing > -0.02, `${site.kind} ${site.id}: triangle ${n / 3} faces in`);
        }
    }
});
