import assert from "node:assert/strict";
import { test } from "node:test";

import { Quaternion, Vector3 } from "three/webgpu";

import { deliver, deliveries, readDeliveries } from "../src/deliveries.ts";
import { isLanded, makeShip, settleReference, stepShip } from "../src/flight.ts";
import { layoutOf } from "../src/settlements/ground-chart.ts";
import { tangents } from "../src/settlements/habitability.ts";
import { overPad, padLights, padWorks } from "../src/settlements/pads.ts";
import { settlementsOf } from "../src/settlements/settled.ts";
import { angleBetween, unit } from "../src/settlements/sites.ts";
import { landable } from "../src/system.ts";
import { buildPatch, heightAt, maxLevel, patchQuads, squareAt } from "../src/terrain.ts";

// A ship lands on what the patches show, so a pad has to be the same level ground for both, and
// the same again when it is handed over rather than worked out.

const sites = landable.flatMap(body =>
{
    const { map } = settlementsOf(body.terrain);
    const big = map.sitesNear({ x: 0, y: 1, z: 0 }, Math.PI * 600_000, ["earth", "desert"].includes(body.terrain.kind) ? "town" : "outpost");
    const town = big.find(({ kind }) => kind === "town");
    const all = town ? [...big, ...map.sitesNear(town.centre, 25_000)] : big;
    return ["city", "town", "hamlet", "farm", "outpost", "plant", "mine"].flatMap(kind => all.filter(site => site.kind === kind).slice(0, 2)).map(site => ({ body, site }));
});

/** The unit direction some metres east and north of another. */
function beside(at, east, north, radius)
{
    const [e, n] = tangents(at);
    const [x, y, z] = at.map((v, c) => v + (east * e[c] + north * n[c]) / radius);
    return unit({ x, y, z });
}

test("every kind of site has a level pad with room to land, clear of the water", () =>
{
    assert.ok(sites.length >= 17);
    for (const { body: { name, terrain }, site } of sites)
    {
        const { pads } = settlementsOf(terrain);
        const { at, height, radius } = pads.padOf(site);
        assert.ok(radius > 15, `${name} ${site.kind}: ${radius}`);
        for (let n = 0; n < 12; n++)
        {
            const spot = beside(at, radius * Math.cos(n), radius * Math.sin(n), terrain.radius);
            assert.ok(Math.abs(heightAt(terrain, ...spot, terrain.finestSpacing) - height) < 0.01, `${name} ${site.kind} ${site.id} isn't level`);
        }
        if (terrain.seaLevel !== null) {assert.ok(height > terrain.seaLevel);}
    }
});

test("the patches show the pad the ship lands on, with normals straight up", () =>
{
    for (const { body, site } of sites)
    {
        const { at, height } = settlementsOf(body.terrain).pads.padOf(site);
        const { face, x, y } = squareAt(...at, maxLevel);
        const { origin, positions, normals } = buildPatch(body.terrain, { key: "", body: body.index, face, level: maxLevel, x, y });
        let nearest = { away: Infinity };
        for (let k = 0; k < (patchQuads + 1) ** 2; k++)
        {
            const [px, py, pz] = origin.map((o, c) => o + positions[k * 3 + c]);
            const up = unit({ x: px, y: py, z: pz });
            const away = angleBetween(at, up);
            if (away < nearest.away) {nearest = { away, up, rise: Math.hypot(px, py, pz) - body.radius, normal: [0, 1, 2].map(c => normals[k * 3 + c]) };}
        }
        assert.ok(Math.abs(nearest.rise - height) < 0.05, `${body.name} ${site.kind}`);
        const [nx, ny, nz] = nearest.normal;
        assert.ok(angleBetween(unit({ x: nx, y: ny, z: nz }), nearest.up) < 0.01, `${body.name} ${site.kind} leans`);
    }
});

test("a pad handed over makes the same ground as one worked out here", () =>
{
    const { body: { terrain }, site } = sites.find(({ site: { kind } }) => kind === "town");
    const { prepared, pads, map } = settlementsOf(terrain);
    const handed = padWorks(prepared, map, () => assert.fail("it knows the pad already"));
    const pad = pads.padOf(site);
    handed.learn([pad]);
    const heights = groundwork => Array.from({ length: 40 }, (_, n) => heightAt({ ...prepared, groundwork }, ...beside(pad.at, (n - 20) * 4, 0, terrain.radius), terrain.finestSpacing));
    assert.deepEqual(heights(handed), heights(pads));
});

test("lights stand round the pad and lead in to it", () =>
{
    for (const { body: { terrain }, site } of sites)
    {
        const settled = settlementsOf(terrain);
        const { at, radius } = settled.pads.padOf(site);
        const lights = padLights(terrain, site, layoutOf(settled, site).pad);
        const away = ({ position }) => angleBetween(at, unit(position)) * terrain.radius;
        const ring = lights.filter(({ along }) => along === null);
        const row = lights.filter(({ along }) => along !== null);
        assert.ok(ring.length >= 8 && row.length >= 8);
        for (const light of ring) {assert.ok(Math.abs(away(light) - radius) < 0.1);}
        assert.ok(row.every(light => away(light) > radius + 10));
        assert.ok(away(row.find(({ along }) => along === 0)) > away(row.find(({ along }) => along === 1)) + 80);
    }
});

test("a ship is on a pad inside its edge only, on whatever side", () =>
{
    const [{ body: { terrain }, site }] = sites;
    const pad = settlementsOf(terrain).pads.padOf(site);
    const at = (east, north) =>
    {
        const [x, y, z] = beside(pad.at, east, north, terrain.radius).map(v => v * (terrain.radius + pad.height + 2));
        return { x, y, z };
    };
    assert.ok(overPad(pad, terrain.radius, at(0, 0)) && overPad(pad, terrain.radius, at(-pad.radius + 1, 0)));
    assert.ok(!overPad(pad, terrain.radius, at(0, pad.radius + 1)));
    assert.ok(!overPad(pad, terrain.radius, Object.fromEntries(Object.entries(at(0, 0)).map(([axis, v]) => [axis, -v]))));
});

test("a ship that sinks onto a pad settles there, at the pad's height", () =>
{
    const idle = { pitch: 0, yaw: 0, roll: 0, strafe: 0, lift: 0, throttle: 0 };
    const settings = { mode: "assisted", drive: "cruise", steering: "plane", gravity: true, air: true };
    for (const { body, site } of sites.filter(({ site: { kind } }) => kind === "city" || kind === "hamlet" || kind === "outpost"))
    {
        const pad = settlementsOf(body.terrain).pads.padOf(site);
        const r = body.radius + pad.height + 40;
        const [x, y, z] = pad.at.map(v => v * r);
        const ship = makeShip({ x: body.position.x + x, y: body.position.y + y, z: body.position.z + z }, new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(...pad.at)));
        settleReference(ship.position);
        for (let n = 0; n < 60 * 60 && !isLanded(); n++)
        {
            const height = Math.hypot(ship.position.x - body.position.x, ship.position.y - body.position.y, ship.position.z - body.position.z) - body.radius - pad.height;
            stepShip(ship, { ...idle, lift: height > 5 ? -0.3 : 0 }, settings);
        }
        const at = { x: ship.position.x - body.position.x, y: ship.position.y - body.position.y, z: ship.position.z - body.position.z };
        assert.ok(isLanded() && overPad(pad, body.radius, at), `${body.name} ${site.kind}`);
        assert.ok(Math.abs(Math.hypot(at.x, at.y, at.z) - body.radius - pad.height) < 3);
        // Away again, so the next one starts in the air.
        stepShip(ship, { ...idle, lift: 1 }, settings);
    }
});

test("a settlement gets one delivery, and a broken record starts afresh", () =>
{
    const delivery = { site: 2 ** 52 + 1, body: "Home", pad: "Tocova Pad", at: 1 };
    assert.equal(deliver(delivery), true);
    assert.equal(deliver({ ...delivery, at: 2 }), false);
    assert.deepEqual(deliveries(), [delivery]);
    assert.deepEqual([...readDeliveries(JSON.stringify([delivery, { site: "x" }, null])).values()], [delivery]);
    for (const stored of [null, "{", "{}", "7"]) {assert.equal(readDeliveries(stored).size, 0);}
});
