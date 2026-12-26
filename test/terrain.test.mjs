import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

import { colourLevel } from "../src/surface.ts";
import { home, landable, planets } from "../src/system.ts";
import { buildPatch, faceCount, heightAt, levelSpacing, patchKey, patchQuads, terrainHeight } from "../src/terrain.ts";

// The planet's shape must come out the same wherever it is worked out: the worker builds the
// patches and the main thread stands the ship on the same ground. Neighbouring patches of one level
// must meet exactly on their shared edge, across cube faces too, or the ground opens a crack.

const terrainUrl = new URL("../src/terrain.ts", import.meta.url).href;
const systemUrl = new URL("../src/system.ts", import.meta.url).href;
const { terrain } = home;
const side = patchQuads + 1;

// Directions spread over the sphere and a spacing per level, so every octave band is exercised.
function samples()
{
    const points = [];
    for (let i = 0; i < 64; i++)
    {
        const y = 1 - 2 * (i + 0.5) / 64;
        const r = Math.sqrt(1 - y * y);
        const a = i * 2.399_963;
        points.push([r * Math.cos(a), y, r * Math.sin(a), levelSpacing(terrain.radius, i % 15)]);
    }
    return points;
}

function heights(body = home)
{
    return samples().map(([x, y, z, spacing]) => terrainHeight(body.terrain, x, y, z, spacing));
}

test("every body's heights come out the same call after call and in a fresh worker", async () =>
{
    const here = planets.map(body => heights(body));
    assert.deepEqual(planets.map(body => heights(body)), here);
    for (const [i, body] of landable.entries())
    {
        assert.ok(here[i].every(Number.isFinite), body.name);
        assert.ok(new Set(here[i]).size > 60, `${body.name}'s heights vary across the sphere`);
    }

    const code = `
        const { parentPort, workerData } = require("node:worker_threads");
        Promise.all([import(workerData.url), import(workerData.system)]).then(([{ terrainHeight }, { planets }]) =>
            parentPort.postMessage(planets.map(body => workerData.points.map(([x, y, z, s]) => terrainHeight(body.terrain, x, y, z, s)))));
    `;
    const there = await new Promise((resolve, reject) =>
    {
        const worker = new Worker(code, { eval: true, workerData: { url: terrainUrl, system: systemUrl, points: samples() } });
        worker.once("message", resolve);
        worker.once("error", reject);
    });
    assert.deepEqual(there, here);
});

test("a patch builds the same twice", () =>
{
    const request = { key: patchKey(0, 2, 9, 256, 255), body: 0, face: 2, level: 9, x: 256, y: 255 };
    const [first, second] = [buildPatch(terrain, request), buildPatch(terrain, request)];
    first.milliseconds = second.milliseconds = 0;
    assert.deepEqual(second, first);
});

function build(face, level, x, y)
{
    return buildPatch(terrain, { key: patchKey(0, face, level, x, y), body: 0, face, level, x, y });
}

// The world positions of a patch's grid edge vertices, skirts left out.
function edgeVertices(patch)
{
    const points = [];
    for (let j = 0; j < side; j++)
    {
        for (let i = 0; i < side; i++)
        {
            if (i !== 0 && j !== 0 && i !== patchQuads && j !== patchQuads) {continue;}
            const k = (j * side + i) * 3;
            points.push(patch.origin.map((o, c) => o + patch.positions[k + c]));
        }
    }
    return points;
}

// How many of a's edge vertices land on one of b's; vertices are 32-bit relative to their patch's
// origin, so they agree to a few float steps of the patch's size.
function shared(a, b)
{
    const tolerance = (a.radius + b.radius) * 2 ** -22;
    const others = edgeVertices(b);
    return edgeVertices(a).filter(p => others.some(q => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < tolerance)).length;
}

test("every level-1 patch shares a full edge with four neighbours, across faces too", () =>
{
    const patches = [];
    for (let face = 0; face < faceCount; face++)
    {
        for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {patches.push(build(face, 1, x, y));}
    }
    const fullEdges = patches.map(() => 0);
    patches.forEach((a, i) =>
    {
        patches.forEach((b, j) =>
        {
            if (i === j) {return;}
            const count = shared(a, b);
            assert.ok(count <= 1 || count === side, `${a.key} and ${b.key} share ${count} edge vertices`);
            if (count === side) {fullEdges[i]++;}
        });
    });
    fullEdges.forEach((count, i) => assert.equal(count, 4, `${patches[i]?.key} has ${count} full neighbours`));
});

test("the deepest patches meet exactly, inside a face and across a cube edge", () =>
{
    const last = 2 ** 14 - 1;
    // Face 2's u = 1 edge is face 0's v = 1 edge, with face 2's v running along face 0's u.
    assert.equal(shared(build(2, 14, last, 9000), build(0, 14, 9000, last)), side);
    assert.equal(shared(build(2, 14, 8192, 8192), build(2, 14, 8193, 8192)), side);
    assert.equal(shared(build(2, 14, 8192, 8192), build(2, 14, 8192, 8191)), side);
    assert.ok(levelSpacing(terrain.radius, 14) === terrain.finestSpacing);
});

// From the colour level down a point keeps its colour on every level, so nothing pops close up.
test("a point has the same colour and water depth on every level from the colour level down", () =>
{
    for (const body of planets)
    {
        const at = (level, x, y) => buildPatch(body.terrain, { key: patchKey(body.index, 2, level, x, y), body: body.index, face: 2, level, x, y });
        const [x, y] = [600, 500];
        const coarse = at(colourLevel, x, y);
        for (const level of [colourLevel + 1, colourLevel + 3])
        {
            const step = 2 ** (level - colourLevel);
            const [dx, dy] = [step - 1, step / 2];
            const fine = at(level, x * step + dx, y * step + dy);
            // Vertex (i, j) of the fine patch is vertex (i0 + i / step, j0 + j / step) of the coarse one.
            for (let j = 0; j < side; j += step)
            {
                for (let i = 0; i < side; i += step)
                {
                    const k = j * side + i;
                    const c = (dy * patchQuads / step + j / step) * side + dx * patchQuads / step + i / step;
                    for (let n = 0; n < 4; n++) {assert.ok(Math.abs(fine.colours[k * 4 + n] - coarse.colours[c * 4 + n]) < 1e-6, `${body.name} level ${level}`);}
                    for (let n = 0; n < 4; n++) {assert.ok(Math.abs(fine.water[k * 4 + n] - coarse.water[c * 4 + n]) < 1e-3, `${body.name} water at level ${level}`);}
                }
            }
        }
    }
});

test("the ground never dips below the sea, and the water is marked where the sea floor does", () =>
{
    const sea = terrain.seaLevel;
    assert.ok(sea !== null);
    const points = samples();
    const raw = points.map(([x, y, z, spacing]) => terrainHeight(terrain, x, y, z, spacing));
    assert.ok(raw.some(h => h < sea) && raw.some(h => h > sea), "the home planet has both sea and land");
    points.forEach(([x, y, z, spacing], i) => assert.equal(heightAt(terrain, x, y, z, spacing), Math.max(raw[i], sea)));
    const patch = build(2, 2, 1, 3);
    const depths = patch.water.filter((_, i) => i % 4 === 0);
    assert.ok(depths.some(d => d > 0) && depths.some(d => d < 0), "a patch over a coast holds water and land");
    assert.ok(patch.minHeight >= sea);
});

test("every body's heights and patches are finite and repeat", () =>
{
    for (const body of planets)
    {
        const heights = samples().map(([x, y, z, spacing]) => heightAt(body.terrain, x, y, z, spacing));
        assert.ok(heights.every(Number.isFinite), body.name);
        assert.ok(heights.every(h => h >= body.terrain.heightRange.min && h <= body.terrain.heightRange.max), `${body.name} stays within its height range`);
        const request = { key: patchKey(body.index, 4, 12, 2000, 1500), body: body.index, face: 4, level: 12, x: 2000, y: 1500 };
        const [first, second] = [buildPatch(body.terrain, request), buildPatch(body.terrain, request)];
        first.milliseconds = second.milliseconds = 0;
        assert.deepEqual(second, first);
        assert.ok([...first.positions, ...first.colours, ...first.details].every(Number.isFinite), body.name);
    }
});

test("a patch's normals follow the ground it draws, on every body", () =>
{
    const level = 13;
    for (const body of landable)
    {
        let [checked, error, flat] = [0, 0, 0];
        for (let face = 0; face < faceCount; face++)
        {
            for (const spot of [0.21, 0.33, 0.46, 0.73, 0.85])
            {
                const at = Math.floor(spot * 2 ** level);
                const { origin, positions, normals, water } = buildPatch(body.terrain, { key: patchKey(0, face, level, at, at), face, level, x: at, y: at });
                const vertex = (array, k) => [...array.subarray(k * 3, k * 3 + 3)];
                for (let j = 1; j < patchQuads; j += 3)
                {
                    for (let i = 1; i < patchQuads; i += 3)
                    {
                        const k = j * side + i;
                        // The sea is drawn flat over its floor.
                        if (body.terrain.seaLevel !== null && water[k * 4] > -50) {continue;}
                        const [a, b, c, d] = [k + 1, k - 1, k + side, k - side].map(n => vertex(positions, n));
                        const [u, v] = [a.map((p, n) => p - b[n]), c.map((p, n) => p - d[n])];
                        const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
                        const angle = to => Math.acos(Math.min(Math.abs(cross.reduce((sum, p, n) => sum + p * to[n], 0)) / Math.hypot(...cross) / Math.hypot(...to), 1));
                        error += angle(vertex(normals, k));
                        flat += angle(origin);
                        checked++;
                    }
                }
            }
        }
        assert.ok(checked > 200, `${body.name}: only ${checked} points on land`);
        // The rest of the slope is in the octaves and dunes each pixel adds.
        assert.ok(error < flat * 0.55, `${body.name}: normals miss ${(error / flat * 100).toFixed(0)}% of the slope`);
    }
});
