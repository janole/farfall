import assert from "node:assert/strict";
import { test } from "node:test";

import { chooseReference, desert, giant, home, innerMoon, landable, moon, outerMoon, planets, rings, surfaceDistance } from "../src/system.ts";
import { faceCount, makeTerrain, patchKey, terrainHeight } from "../src/terrain.ts";

// Several bodies share one worker, one patch cache and one set of flight rules: each body's ground
// must follow from its own seed alone, its patches must never be mistaken for another body's, and
// the body everything measures from must hand over once, near the halfway point, without flicker.

test("a body's heights follow from its seed: the same seed repeats them, another changes them", () =>
{
    const base = { radius: 600_000, relief: 1, kind: "earth", seaLevel: 250, axis: [0, 1, 0] };
    const sample = terrain => Array.from({ length: 32 }, (_, i) =>
    {
        const y = 1 - 2 * (i + 0.5) / 32;
        const r = Math.sqrt(1 - y * y);
        return terrainHeight(terrain, r * Math.cos(i * 2.4), y, r * Math.sin(i * 2.4), terrain.finestSpacing);
    });
    const first = sample(makeTerrain({ ...base, seed: 1234 }));
    assert.deepEqual(sample(makeTerrain({ ...base, seed: 1234 })), first);
    const other = sample(makeTerrain({ ...base, seed: 1235 }));
    assert.ok(other.filter((h, i) => h !== first[i]).length > 28, "another seed gives other ground");
    assert.equal(new Set(planets.map(body => body.terrain.seed)).size, planets.length, "every body has its own seed");
});

test("patches of different bodies never share a key", () =>
{
    const keys = new Set();
    let count = 0;
    for (const body of planets)
    {
        for (let face = 0; face < faceCount; face++)
        {
            for (const [level, x, y] of [[0, 0, 0], [1, 1, 0], [5, 17, 3], [12, 2000, 1500], [14, 16_383, 0]])
            {
                keys.add(patchKey(body.index, face, level, x, y));
                count++;
            }
        }
    }
    assert.equal(keys.size, count);
    planets.forEach((body, i) => assert.equal(body.index, i, `${body.name} sits at its own index`));
});

test("the gas giant is a body to fly to but not to stand on, and its moons keep clear of the rings", () =>
{
    assert.deepEqual(landable, planets.filter(body => body !== giant));
    landable.forEach((body, i) => assert.equal(body.index, i));
    assert.deepEqual(giant.terrain.heightRange, { min: 0, max: 0 });
    for (const { position, radius } of [innerMoon, outerMoon])
    {
        const [x, y, z] = ["x", "y", "z"].map(c => position[c] - giant.position[c]);
        const up = x * giant.terrain.axis[0] + y * giant.terrain.axis[1] + z * giant.terrain.axis[2];
        const out = Math.hypot(x, y, z);
        assert.ok(Math.abs(up) > 2 * radius || out > rings.outer * giant.radius + 2 * radius);
        assert.ok(out > 2 * giant.radius);
    }
});

test("one weather map does for every body with clouds, as they are all of a size", () =>
{
    const cloudy = planets.filter(({ atmosphere }) => atmosphere?.clouds);
    assert.ok(cloudy.length > 1);
    assert.equal(new Set(cloudy.map(({ radius }) => radius)).size, 1);
});

// The surface distance from body a towards body b at a share of the gap between their surfaces.
function between(a, b, share)
{
    const d = { x: b.position.x - a.position.x, y: b.position.y - a.position.y, z: b.position.z - a.position.z };
    const length = Math.hypot(d.x, d.y, d.z);
    const along = a.radius + share * (length - a.radius - b.radius);
    return { x: a.position.x + d.x / length * along, y: a.position.y + d.y / length * along, z: a.position.z + d.z / length * along };
}

// Walks from a's surface to b's and back, returning the shares of the gap where the reference changed.
function switches(a, b)
{
    const steps = 20_000;
    const there = [];
    const back = [];
    let current = a;
    for (let i = 0; i <= steps; i++)
    {
        const next = chooseReference(between(a, b, i / steps), current);
        if (next !== current) {there.push(i / steps);}
        current = next;
    }
    assert.equal(current, b, `arriving at ${b.name}, it is the reference`);
    for (let i = steps; i >= 0; i--)
    {
        const next = chooseReference(between(a, b, i / steps), current);
        if (next !== current) {back.push(i / steps);}
        current = next;
    }
    assert.equal(current, a, `back at ${a.name}, it is the reference`);
    return { there, back };
}

for (const [a, b] of [[home, desert], [home, moon]])
{
    test(`the reference switches once each way near halfway between ${a.name} and ${b.name}`, () =>
    {
        const { there, back } = switches(a, b);
        assert.equal(there.length, 1, `out to ${b.name} it switched at ${there.join(", ")}`);
        assert.equal(back.length, 1, `back to ${a.name} it switched at ${back.join(", ")}`);
        const [out = 0] = there;
        const [returning = 0] = back;
        // A 2 % margin on surface distances puts each switch about 1 % past halfway.
        assert.ok(out > 0.5 && out < 0.52, `out at ${out}`);
        assert.ok(returning < 0.5 && returning > 0.48, `back at ${returning}`);
        // Halfway, where the surfaces are equally far, whichever body was the reference stays it.
        const middle = between(a, b, 0.5);
        assert.ok(Math.abs(surfaceDistance(a, middle) - surfaceDistance(b, middle)) < 1);
        assert.equal(chooseReference(middle, a), a);
        assert.equal(chooseReference(middle, b), b);
    });
}
