import assert from "node:assert/strict";
import { test } from "node:test";

import { trees } from "../src/scatter/trees.ts";
import { undergrowth } from "../src/scatter/undergrowth.ts";
import { barrenAt, soilFieldsAt, soilRules, stoneAt, stoneSets } from "../src/soil-types.ts";
import { biomeAt } from "../src/surface.ts";
import { home, planets } from "../src/system.ts";
import { random } from "../src/terrain.ts";

function places(count, seed)
{
    const next = random(seed);
    return Array.from({ length: count }, () =>
    {
        const [z, turn] = [next() * 2 - 1, next() * 2 * Math.PI];
        const flat = Math.sqrt(1 - z * z);
        return [flat * Math.cos(turn), flat * Math.sin(turn), z];
    });
}

test("every planet shows all four of its rock types", () =>
{
    for (const { name, terrain } of planets.filter(({ terrain }) => terrain.kind !== "gas"))
    {
        const counts = stoneSets[terrain.stones].map(() => 0);
        for (const at of places(1500, 11)) {counts[stoneAt(terrain, at, 0.5)] += 1;}
        assert.ok(Math.min(...counts) > 1500 * 0.1, `${name}: ${counts}`);
    }
});

test("rock types change over kilometres, not from one boulder to the next", () =>
{
    const { terrain } = home;
    const same = places(500, 12).filter(at =>
    {
        const beside = [at[0] + 20 / terrain.radius, at[1], at[2]];
        const length = Math.hypot(...beside);
        return stoneAt(terrain, at, 0.5) === stoneAt(terrain, beside.map(part => part / length), 0.5);
    });
    assert.ok(same.length > 485, `${same.length} of 500`);
});

test("nothing grows on scree, and most slopes without it stay as they are", () =>
{
    const { terrain } = home;
    const steepness = 0.6;
    const fields = [0, 0, 0];
    let [scree, open] = [0, 0];
    for (const at of places(3000, 13))
    {
        const biome = biomeAt(terrain, ...at, 200);
        if (biome.temperature < 0.35 || biome.moisture < 0.5) {continue;}
        const spot = { at, steepness, height: 200, biome, cleared: 0 };
        soilFieldsAt(terrain, ...at, 0, fields);
        if (barrenAt(terrain, at, steepness, biome.temperature, biome.moisture, 0) < 1) {open += 1; continue;}
        // Under trees the rule asks for more, so take what is scree there as well.
        if (fields[2] < soilRules.scree.patch[1] + soilRules.scree.byWoods) {continue;}
        scree += 1;
        assert.equal(trees.density(terrain, spot), 0);
        assert.equal(undergrowth.density(terrain, spot), 0);
    }
    assert.ok(scree > 0 && open > scree, `${scree} on scree, ${open} off it`);
});

test("level, wet ground is never barren", () =>
{
    for (const at of places(200, 14)) {assert.equal(barrenAt(home.terrain, at, 0.05, 0.6, 0.7, 0), 0);}
});
