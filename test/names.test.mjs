import assert from "node:assert/strict";
import { test } from "node:test";

import { layoutOf } from "../src/settlements/ground-chart.ts";
import { householdsOf, padName, shuffle, siteName, streetName, word, wordCount } from "../src/settlements/names.ts";
import { pickPlace } from "../src/settlements/place-pick.ts";
import { settlementsOf } from "../src/settlements/settled.ts";
import { isWorks, makeSiteMap } from "../src/settlements/sites.ts";
import { speeches } from "../src/settlements/speech.ts";
import { landable } from "../src/system.ts";

const [home] = landable;
// The others have only outposts.
const hasTowns = body => ["earth", "desert"].includes(body.terrain.kind);
const pole = { x: 0, y: 1, z: 0 };
const mapOf = ({ terrain }) => settlementsOf(terrain).map;
const bigSites = body => mapOf(body).sitesNear(pole, Math.PI * body.radius, hasTowns(body) ? "town" : "outpost");
const repeated = names => names.filter((name, n) => names.indexOf(name) !== n);

test("shuffling a range of numbers keeps every one of them", () =>
{
    for (const size of [2, 97, 1024, 7000]) {assert.equal(new Set(Array.from({ length: size }, (_, n) => shuffle(n, size, 12_345))).size, size);}
});

test("no two ways to make a society's place names give the same one, and each society has its own", () =>
{
    for (const [kind, societies] of Object.entries(speeches))
    {
        const all = societies.map(speech => new Set(Array.from({ length: wordCount(speech, speech.places) }, (_, n) => word(speech, speech.places, n))));
        all.forEach((names, n) =>
        {
            assert.equal(names.size, wordCount(societies[n], societies[n].places), `${kind} ${n}`);
            for (const other of all.slice(n + 1))
            {
                const shared = [...names].filter(name => other.has(name)).length;
                assert.ok(shared < names.size / 200, `${kind} ${n} shares ${shared} names`);
            }
        });
    }
});

test("no name comes twice among a planet's big sites, nor among all the sites of a region", () =>
{
    for (const body of landable)
    {
        const big = bigSites(body);
        assert.deepEqual(repeated(big.map(site => siteName(body.terrain, site))), [], body.name);
        for (const { centre } of big.slice(0, 4))
        {
            const region = mapOf(body).sitesNear(centre, 80_000);
            assert.ok(region.length > (hasTowns(body) ? 20 : 0));
            assert.deepEqual(repeated(region.map(site => siteName(body.terrain, site))), [], body.name);
        }
    }
});

test("names are the same from a fresh map, asked for in another order", () =>
{
    const { terrain } = home;
    const names = map => new Map(map.sitesNear(bigSites(home)[3].centre, 60_000).map(site => [site.id, siteName(terrain, site)]));
    const fresh = makeSiteMap(terrain);
    fresh.sitesNear(pole, 50_000);
    assert.deepEqual(names(fresh), names(mapOf(home)));
});

test("a site's streets each have a name of their own, and its households an address nobody else has", () =>
{
    for (const body of landable)
    {
        const { terrain } = body;
        const big = bigSites(body).filter(({ kind, state }) => state === "lived" && !isWorks(kind));
        for (const site of body === home ? [big[0], big.at(-1)] : [big.at(-1)])
        {
            const layout = layoutOf(settlementsOf(terrain), site);
            const lines = new Map(layout.streets.map(street => [street.line, streetName(terrain, site, street)]));
            assert.deepEqual(repeated([...lines.values()]), []);
            const homes = householdsOf(terrain, site, layout, 200);
            assert.ok(homes.length > 5, `${body.name} ${site.kind}`);
            assert.deepEqual(homes, householdsOf(terrain, site, layout, 200));
            assert.deepEqual(homes.slice(0, 5), householdsOf(terrain, site, layout, 5));
            // Homes at a corner may share a number, as flats do, but not the resident.
            assert.deepEqual(repeated(homes.map(({ resident, number, street }) => `${resident}, ${number} ${street}`)), []);
            for (const { number, place, district } of homes)
            {
                assert.ok(number > 0 && number < 2500, `number ${number}`);
                assert.equal(place, siteName(terrain, site));
                assert.equal(district === null, site.kind === "outpost");
            }
            assert.ok(padName(terrain, site).startsWith(`${siteName(terrain, site)} `));
            assert.deepEqual(householdsOf(terrain, { ...site, state: "abandoned" }, layout, 5), []);
        }
    }
});

test("the place picked is the one ahead, kept while the ship is at it", () =>
{
    const place = (id, kind, angle, distance) => ({ id, kind, angle, distance, radius: kind === "farm" ? 200 : 500 });
    assert.equal(pickPlace([], null), null);
    assert.equal(pickPlace([place(1, "farm", 0.1, 3000), place(2, "town", 0.12, 9000)], null), 2, "a town beats a farm beside it");
    assert.equal(pickPlace([place(1, "town", 0.1, 9000), place(2, "town", 0.09, 9000)], 1), 1, "no taking turns");
    assert.equal(pickPlace([place(1, "town", 0.4, 9000), place(2, "town", 0.05, 9000)], 1), 2);
    assert.equal(pickPlace([place(1, "town", 3, 1000), place(2, "town", 0, 9000)], 1), 1, "kept at the place");
    assert.equal(pickPlace([place(1, "town", 0.14, 12_000), place(2, "town", 0.3, 1200)], 1), 2, "a town the nose is on, off its middle");
    assert.equal(pickPlace([place(1, "town", 0.05, 9000), place(2, "town", 2, 300)], 1), 2, "a town the ship is over");
    assert.equal(pickPlace([place(1, "town", 0, 20_000), place(2, "town", 0.1, 1300)], 1), 2, "a town in front of the one before");
    assert.equal(pickPlace([place(1, "farm", 2, 5000), place(2, "farm", 3, 3000)], null), 2, "the nearest with none ahead");
});
