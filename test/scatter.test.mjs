import assert from "node:assert/strict";
import { test } from "node:test";

import { BufferGeometry, Frustum, Matrix4, PerspectiveCamera, Vector3 } from "three/webgpu";

import { fieldReach } from "../src/settlements/layout.ts";
import { settlementsOf } from "../src/settlements/settled.ts";
import { angleBetween, siteCells, siteRoom, unit } from "../src/settlements/sites.ts";
import { rocks } from "../src/scatter/rocks.ts";
import { buildTile, layers, looksSteps, objectFloats, packLooks, tileCapacity, tilesNear } from "../src/scatter/tiles.ts";
import { makeCpuPicker } from "../src/scatter/pick-cpu.ts";
import { castsWithin, farthest, firstShapes, layerRings, lists, overlap, pageCount, seenFrom, shapeLayers } from "../src/scatter/rings.ts";
import { makeTileStore } from "../src/scatter/tile-store.ts";
import { treeKinds, trees } from "../src/scatter/trees.ts";
import { undergrowth, undergrowthKinds } from "../src/scatter/undergrowth.ts";
import { biomeAt } from "../src/surface.ts";
import { giant, groundHeight, landable } from "../src/system.ts";
import { canopyAt, standAt } from "../src/stands.ts";
import { surfaceAt } from "../src/terrain.ts";

const [home] = landable;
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

test("forests have some glades, and stands of every age and tone", () =>
{
    const stands = Array.from({ length: 4000 }, (_, n) =>
    {
        const [x, y, z] = unit({ x: Math.sin(n * 12.9), y: Math.cos(n * 7.7), z: Math.sin(n * 3.1 + 1) });
        const stand = standAt(home.terrain, x, y, z, 0);
        assert.equal(canopyAt(home.terrain, [x, y, z]), stand.closed);
        return stand;
    });
    const open = stands.reduce((sum, { closed }) => sum + 1 - closed, 0) / stands.length;
    assert.ok(open > 0.05 && open < 0.16, `${open} of the woods are open`);
    for (const key of ["age", "tone"])
    {
        assert.ok(stands.filter(stand => stand[key] < 0.35).length > 400, `few of low ${key}`);
        assert.ok(stands.filter(stand => stand[key] > 0.75).length > 400, `few of high ${key}`);
    }
});

test("trees are low in young stands, with giants only in old ones", () =>
{
    const biome = { temperature: 0.7, moisture: 0.75 };
    const tallest = { young: 0, old: 0 };
    for (let n = 0; n < 4000; n++)
    {
        const at = unit({ x: Math.sin(n) * 0.2, y: 1, z: Math.cos(n * 1.7) * 0.2 });
        const stand = standAt(home.terrain, ...at, 0);
        const age = stand.age === 0 ? "young" : stand.age > 0.95 && stand.inside === 1 ? "old" : undefined;
        if (!age) {continue;}
        const spot = { at, steepness: 0, biome, cleared: 0 };
        const { size, tint } = trees.place(home.terrain, spot, { radius: 16, roll: n * 0.618 % 1, tint: n * 0.377 % 1 });
        assert.ok(tint >= 0 && tint <= 1);
        tallest[age] = Math.max(tallest[age], size * 16);
    }
    assert.ok(tallest.young > 0 && tallest.young < 8.5, `${tallest.young} m in young stands`);
    assert.ok(tallest.old > 14.5, `${tallest.old} m in old ones`);
});

test("bilberry grows under trees and straw where it is dry", () =>
{
    const kinds = name => new Set(plantsAt(places[name], "undergrowth", 0).map(({ kind }) => kind));
    assert.ok(kinds("taiga").has("bilberry") && !kinds("taiga").has("straw"));
    assert.ok(kinds("savanna").has("straw") && !kinds("savanna").has("bilberry"));
});

test("only planets like home have plants", () =>
{
    for (const body of landable.filter(({ terrain }) => terrain.kind !== "earth"))
    {
        for (const layer of Object.values(plantLayers))
        {
            for (const tile of tilesNear(body.radius, body.index, layer, 0, [0, 1, 0], 500)) {assert.equal(buildTile(body.terrain, tile).count, 0);}
        }
    }
});

/** Surveys a place on the ground at a unit direction and answers every request until none is left; gives the tiles asked for. */
function surveyed(store, body, direction, tileOf)
{
    const at = { x: direction[0] * body.radius, y: direction[1] * body.radius, z: direction[2] * body.radius };
    store.survey(body, at, () => 0);
    const asked = [];
    for (let batch = store.ask(); batch.length > 0; batch = store.ask())
    {
        asked.push(...batch);
        assert.ok(asked.length < 5000, "asks for ever");
        for (const tile of batch) {store.take(tileOf(tile), 1);}
    }
    return asked;
}

const tileWith = count => ({ key }) => ({ key, origin: [0, 0, 0], objects: new Float32Array(count * objectFloats), count, radius: 100, milliseconds: 1 });

test("plants are only asked for on planets like home, and nothing on the gas giant", () =>
{
    for (const body of landable)
    {
        const asked = new Set(surveyed(makeTileStore(pageCount), body, normalized([0.3, 0.8, 0.52]), tileWith(0)).map(({ layer }) => layer));
        assert.deepEqual([...asked].sort(), body.terrain.kind === "earth" ? [0, 1, 2] : [0]);
    }
    assert.equal(surveyed(makeTileStore(pageCount), giant, [0, 1, 0], tileWith(0)).length, 0);
});

test("a tile that finds the store full is not asked for again before the next survey", () =>
{
    const store = makeTileStore(20);
    const place = normalized([0.3, 0.8, 0.52]);
    const asked = surveyed(store, home, place, tileWith(5));
    assert.equal(new Set(asked.map(({ key }) => key)).size, asked.length);
    assert.equal(store.tiles.size, 20);
    assert.equal(store.missing(), 0);
    assert.equal(surveyed(store, home, place, tileWith(5)).length, 0);
    // From the next place the refused ones are asked for again, and those left behind make room.
    const across = normalized([place[0] + 20_000 / home.radius, place[1], place[2]]);
    assert.ok(surveyed(store, home, across, tileWith(5)).length > 20);
    const pages = [...store.tiles.values()].map(({ page }) => page);
    assert.equal(new Set(pages).size, 20);
});

test("the store has a page for every tile that can be wanted", () =>
{
    for (const body of landable)
    {
        for (const direction of [[1, 1, 1], [1, 1.0005, 1], [1, 1.002, 0.998], [1, 1, 0], [0, 1, 0], [0.9, 1, 0.95]])
        {
            const wanted = layers.reduce((sum, layer, l) => sum + layer.classes.reduce((tiles, _, size) => tiles + tilesNear(body.radius, body.index, l, size, normalized(direction), seenFrom(layer, size)).length, 0), 0);
            assert.ok(wanted <= pageCount, `${body.name}: ${wanted} tiles for ${pageCount} pages`);
        }
    }
});

test("tiles hold their biggest objects first", () =>
{
    for (const tile of some)
    {
        const radii = objectsOf(buildTile(home.terrain, tile)).map(({ radius }) => radius);
        assert.ok(radii.every((radius, n) => n === 0 || radius <= radii[n - 1]));
    }
});

test("the CPU's picker lists exactly the objects the rings call for", () =>
{
    const up = new Vector3(...normalized(places.taiga));
    const seen = new Set();
    for (const { height, pitch } of [{ height: 3, pitch: -0.4 }, { height: 1000, pitch: -0.35 }])
    {
        const eye = up.clone().multiplyScalar(home.radius + surfaceAt(home.terrain, ...up, home.terrain.finestSpacing).height + height);
        // A sample of every size class's tiles, near and far, the nearest of each among them.
        const tiles = layers.flatMap((layer, l) => layer.classes.flatMap((_, size) =>
            tilesNear(home.radius, home.index, l, size, [...up], seenFrom(layer, size)).filter((__, n) => n < 9 || n % 4 === 0))).map(tile => buildTile(home.terrain, tile)).filter(({ count }) => count > 0);
        const picker = makeCpuPicker();
        const geometries = lists.map((_, list) => picker.instanced(new BufferGeometry(), list));
        const pages = new Float32Array(tiles.length * 4);
        tiles.forEach(({ origin, objects }, page) =>
        {
            pages.set([origin[0] - eye.x, origin[1] - eye.y, origin[2] - eye.z, 1], page * 4);
            picker.load(page, objects);
        });
        const camera = new PerspectiveCamera(60, 16 / 9, 1, 1e13);
        camera.up.copy(up);
        camera.lookAt(new Vector3(0, 0, 1).cross(up).normalize().addScaledVector(up, pitch));
        camera.updateMatrixWorld();
        const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        picker.pick({ pages, used: tiles.length, frustum, reach: Float32Array.from(tiles, ({ radius }) => radius), shadows: true });

        // Every object by the plain rules, without leaving any out early.
        const expected = lists.map(() => []);
        const [near, mid, card, cast] = ["near", "mid", "card", "cast"].map(way => lists.findIndex(list => list.way === way));
        const point = new Vector3();
        tiles.forEach(({ objects, count }, page) =>
        {
            for (let n = 0; n < count; n++)
            {
                const [x, y, z, radius, , , , looks] = objects.subarray(n * objectFloats, (n + 1) * objectFloats);
                point.set(pages[page * 4] + x, pages[page * 4 + 1] + y, pages[page * 4 + 2] + z);
                const shape = Math.floor(looks / looksSteps ** 2);
                const rings = layerRings[shapeLayers[shape]];
                const [away, radii] = [point.length(), point.length() / radius];
                if (radii > rings.card || away > farthest) {continue;}
                const put = list => { expected[list].push([point.x, point.y, point.z, radius, looks].map(Math.fround).join()); };
                if (away < castsWithin && away < rings.casts.within && radii < rings.casts.radii) {put(cast + shape);}
                if (frustum.planes.some(plane => plane.distanceToPoint(point) < -radius)) {continue;}
                if (radii < rings.near * (1 + overlap)) {put(near + shape);}
                if (radii > rings.near * (1 - overlap) && radii < rings.mid * (1 + overlap)) {put(mid + shape);}
                if (radii > rings.mid * (1 - overlap)) {put(card + shapeLayers[shape]);}
            }
        });
        geometries.forEach((geometry, list) =>
        {
            const { place, stance } = geometry.attributes;
            const listed = Array.from({ length: geometry.instanceCount }, (_, n) => [...place.array.subarray(n * 4, n * 4 + 4), stance.array[n * 4 + 3]].join());
            assert.deepEqual(listed.sort(), expected[list].sort());
            assert.equal(picker.mayDraw(list), listed.length > 0);
        });
        assert.ok(expected.flat().length > 1000);
        lists.forEach(({ way }, list) => { if (expected[list].length > 0) {seen.add(way);} });
    }
    assert.deepEqual([...seen].sort(), ["card", "cast", "mid", "near"]);
});
