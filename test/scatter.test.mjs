import assert from "node:assert/strict";
import { test } from "node:test";

import { fieldReach } from "../src/settlements/layout.ts";
import { settlementsOf } from "../src/settlements/settled.ts";
import { angleBetween, siteCells, siteRoom, unit } from "../src/settlements/sites.ts";
import { rocks } from "../src/scatter/rocks.ts";
import { buildTile, layers, looksSteps, objectFloats, packLooks, tileCapacity, tilesNear } from "../src/scatter/tiles.ts";
import { firstShapes } from "../src/scatter/rings.ts";
import { treeKinds, trees } from "../src/scatter/trees.ts";
import { undergrowth, undergrowthKinds } from "../src/scatter/undergrowth.ts";
import { biomeAt } from "../src/surface.ts";
import { groundHeight, planets } from "../src/system.ts";
import { surfaceAt } from "../src/terrain.ts";

const [home] = planets;
const length = Math.hypot(-0.3680, 0.8640, 0.3435);
/** In the home planet's mountains, thick with rocks. */
const mountains = [-0.3680 / length, 0.8640 / length, 0.3435 / length];

/** A tile's objects: their places from the planet's centre, radii, quaternions and looks. */
function objectsOf({ origin, objects, count })
{
    return Array.from({ length: count }, (_, n) =>
    {
        const [x, y, z, radius, qx, qy, qz, looks] = objects.subarray(n * objectFloats, (n + 1) * objectFloats);
        return { at: { x: origin[0] + x, y: origin[1] + y, z: origin[2] + z }, radius, turn: [qx, qy, qz], looks };
    });
}

const some = [0, 1, 2].map(size => tilesNear(home.radius, home.index, 0, size, mountains, 3000)[0]);

test("a tile is the same on every visit, whatever was built before it", () =>
{
    const first = some.map(tile => buildTile(home.terrain, tile));
    for (const tile of tilesNear(home.radius, home.index, 0, 1, [0, 1, 0], 900)) {buildTile(home.terrain, tile);}
    some.toReversed().forEach((tile, n) =>
    {
        const again = buildTile(home.terrain, tile);
        assert.deepEqual(again.objects, first[some.length - 1 - n].objects);
    });
    assert.ok(first.every(({ count }) => count > 20 && count <= tileCapacity));
});

test("objects stand in the ground, not over it", () =>
{
    for (const { at, radius } of some.flatMap(tile => objectsOf(buildTile(home.terrain, tile))))
    {
        const above = Math.hypot(at.x, at.y, at.z) - home.radius - groundHeight(home, { x: home.position.x + at.x, y: home.position.y + at.y, z: home.position.z + at.z });
        assert.ok(above < radius * 0.8 && above > -radius, `${above} m for a radius of ${radius} m`);
    }
});

test("a tile's numbers are what the shaders expect", () =>
{
    for (const tile of some)
    {
        const data = buildTile(home.terrain, tile);
        const [least, most] = layers[0].classes[tile.size].radius;
        for (const { at, radius, turn, looks } of objectsOf(data))
        {
            assert.ok(radius >= least * 0.999 && radius <= most * 1.001);
            assert.ok(Math.hypot(...turn) <= 1 + 1e-6);
            assert.ok(Number.isInteger(looks) && Math.floor(looks / looksSteps ** 2) < rocks.shapes);
            assert.ok(Math.hypot(at.x - data.origin[0], at.y - data.origin[1], at.z - data.origin[2]) + radius <= data.radius * 1.0001);
        }
    }
    assert.equal(packLooks(3, 1, 1), 4 * looksSteps ** 2 - 1);
    assert.equal(Math.fround(packLooks(3, 1, 1)), packLooks(3, 1, 1));
});

test("the tiles near a spot cover all of the ground round it", () =>
{
    const wide = new Set(tilesNear(home.radius, home.index, 0, 1, mountains, 2000).map(({ key }) => key));
    for (let n = 0; n < 24; n++)
    {
        const [away, turn] = [1950 / home.radius, n * Math.PI / 12];
        const across = [mountains[1], -mountains[0], 0].map(c => c / Math.hypot(mountains[0], mountains[1]));
        const along = [mountains[1] * across[2] - mountains[2] * across[1], mountains[2] * across[0] - mountains[0] * across[2], mountains[0] * across[1] - mountains[1] * across[0]];
        const at = mountains.map((c, k) => c * Math.cos(away) + Math.sin(away) * (Math.cos(turn) * across[k] + Math.sin(turn) * along[k]));
        const [nearest] = tilesNear(home.radius, home.index, 0, 1, at, 1);
        assert.ok(wide.has(nearest.key));
    }
});

test("a mountain region holds over 100,000 rocks", () =>
{
    let objects = 0;
    layers[0].classes.forEach(({ radius }, size) =>
    {
        const tiles = tilesNear(home.radius, home.index, 0, size, mountains, radius[1] * layers[0].rings.card);
        const sample = tiles.filter((_, n) => n % 6 === 0);
        objects += sample.reduce((sum, tile) => sum + buildTile(home.terrain, tile).count, 0) / sample.length * tiles.length;
    });
    assert.ok(objects > 100_000, `${objects} rocks`);
});

test("nothing lies in water or among a settlement's fields", () =>
{
    const { map } = settlementsOf(home.terrain);
    const tier = siteCells("earth").length - 1;
    const { perFace } = siteCells("earth")[tier];
    const sites = [];
    for (let n = 0; n < 4000 && sites.length < 6; n++)
    {
        const site = map.siteInCell(tier, 0, n % perFace, Math.floor(perFace / 2) + Math.floor(n / perFace));
        if (site) {sites.push(site);}
    }
    assert.ok(sites.length > 0);
    let seen = 0;
    for (const site of sites)
    {
        const middle = unit(site.centre);
        const reach = fieldReach(site, siteRoom(home.radius, perFace));
        for (const tile of tilesNear(home.radius, home.index, 0, 1, middle, 1.5 * reach))
        {
            for (const { at } of objectsOf(buildTile(home.terrain, tile)))
            {
                seen++;
                const direction = unit(at);
                assert.ok(angleBetween(middle, direction) * home.radius > 0.84 * reach);
                assert.ok(surfaceAt(home.terrain, ...direction, home.terrain.finestSpacing).depth < 0);
            }
        }
    }
    assert.ok(seen > 0);
});

/** Temperate forest by a lake, taiga, mountain ground at the treeline and savanna. */
const places = { forest: [-0.0113, 0.9998, -0.0198], taiga: [0.01837, 0.99971, 0.01549], treeline: [-0.0442, 0.99864, 0.02752], savanna: [-0.04194, 0.99387, -0.10233] };
const plantLayers = { trees: layers.indexOf(trees), undergrowth: layers.indexOf(undergrowth) };

const normalized = v => v.map(c => c / Math.hypot(...v));

/** The plants of a size class on the nine tiles nearest a place, each with its kind's name. */
function plantsAt(place, name, size)
{
    const layer = plantLayers[name];
    const names = name === "trees" ? treeKinds.flatMap(([kind, count]) => Array.from({ length: count }, () => kind)) : undergrowthKinds;
    return tilesNear(home.radius, home.index, layer, size, normalized(place), 1500).slice(0, 9)
        .flatMap(tile => objectsOf(buildTile(home.terrain, tile)))
        .map(plant => ({ ...plant, kind: names[Math.floor(plant.looks / looksSteps ** 2) - firstShapes[layer]] }));
}

test("trees stand on dry ground below the treeline, with their feet in it", () =>
{
    const standing = Object.values(places).flatMap(place => plantsAt(place, "trees", 1));
    assert.ok(standing.length > 2000);
    for (const { at, radius } of standing)
    {
        const direction = normalized([at.x, at.y, at.z]);
        const { depth, height } = surfaceAt(home.terrain, ...direction, home.terrain.finestSpacing);
        const foot = Math.hypot(at.x, at.y, at.z) - trees.rest * radius - home.radius - height;
        assert.ok(depth < 0);
        assert.ok(foot < 0.05 && foot > -0.05 * radius, `${foot} m over the ground`);
        assert.ok(biomeAt(home.terrain, ...direction, height - home.terrain.seaLevel).temperature > 0.19);
    }
});

test("each climate has its own trees, thick in forests and thin on the savanna", () =>
{
    const found = Object.fromEntries(Object.entries(places).map(([name, place]) => [name, plantsAt(place, "trees", 0)]));
    const share = (name, ...kinds) => found[name].filter(({ kind }) => kinds.includes(kind)).length / found[name].length;
    assert.ok(share("forest", "oak", "birch", "pine") === 1 && share("forest", "oak") > 0.4);
    assert.ok(share("taiga", "spruce", "pine") > 0.7);
    assert.ok(share("savanna", "acacia") > 0.9);
    assert.ok(found.savanna.length > 0 && found.savanna.length < found.taiga.length / 5);
});

test("bilberry grows under trees and straw where it is dry", () =>
{
    const kinds = name => new Set(plantsAt(places[name], "undergrowth", 0).map(({ kind }) => kind));
    assert.ok(kinds("taiga").has("bilberry") && !kinds("taiga").has("straw"));
    assert.ok(kinds("savanna").has("straw") && !kinds("savanna").has("bilberry"));
});

test("only the home planet has plants", () =>
{
    for (const body of planets.slice(1))
    {
        for (const layer of Object.values(plantLayers))
        {
            for (const tile of tilesNear(body.radius, body.index, layer, 0, [0, 1, 0], 500)) {assert.equal(buildTile(body.terrain, tile).count, 0);}
        }
    }
});
