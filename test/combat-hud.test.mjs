import assert from "node:assert/strict";
import { test } from "node:test";

import { leadTime } from "../src/lead.ts";
import { scannerRange } from "../src/readings.ts";
import { contactVitals, heatTuning, setVitals, stepHeat } from "../src/vitals.ts";

// The combat HUD's numbers: the lead meets the target where a shot really would, the scanner's
// range keeps the contact inside the rim without flicking between scales, and the heat follows
// the engines.

const vec = (x, y, z) => ({ x, y, z });
const close = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not ${expected}`);

test("a target at rest is met straight ahead after range over shot speed", () =>
{
    const out = vec(0, 0, 0);
    close(leadTime(vec(0, 0, -1200), vec(0, 0, 0), 1200, out), 1);
    assert.deepEqual(out, vec(0, 0, -1200));
});

test("a crossing target is led by its own motion over the shot's flight", () =>
{
    const out = vec(0, 0, 0);
    const time = leadTime(vec(0, 0, -1000), vec(100, 20, 0), 1200, out);
    assert.ok(time !== null);
    // The shot covers the distance to the meeting point in that time, and the target gets there too.
    close(Math.hypot(out.x, out.y, out.z), 1200 * time, 1e-6);
    close(out.x, 100 * time);
    close(out.y, 20 * time);
    close(out.z, -1000);
});

test("a target running away faster than the shot can't be met, a slower one can", () =>
{
    const out = vec(0, 0, 0);
    assert.equal(leadTime(vec(0, 0, -500), vec(0, 0, -1300), 1200, out), null);
    const time = leadTime(vec(0, 0, -500), vec(0, 0, -200), 1200, out);
    close(time, 0.5);
    const head = leadTime(vec(0, 0, -500), vec(0, 0, 1300), 1200, out);
    close(head, 0.2);
});

test("the scanner's range grows at once and shrinks only once the contact is well inside", () =>
{
    assert.equal(scannerRange(2000, 460), 1000);
    assert.equal(scannerRange(1000, 950), 2000);
    // Back just inside 1 km's fit keeps 2 km; it takes 700 m to step in.
    assert.equal(scannerRange(2000, 850), 2000);
    assert.equal(scannerRange(2000, 690), 1000);
    assert.equal(scannerRange(5000, 400_000), 100_000);
});

test("heat climbs with thrust and more with the boost, and cools back to rest", () =>
{
    const vitals = { shield: 1, hull: 1, heat: heatTuning.rest };
    for (let i = 0; i < 600; i++) {stepHeat(vitals, 1, false, 1 / 60);}
    close(vitals.heat, heatTuning.thrust);
    for (let i = 0; i < 240; i++) {stepHeat(vitals, 1, true, 1 / 60);}
    assert.ok(vitals.heat > heatTuning.thrust + 0.5 && vitals.heat <= heatTuning.boost);
    for (let i = 0; i < 1200; i++) {stepHeat(vitals, 0, false, 1 / 60);}
    close(vitals.heat, heatTuning.rest);
});

test("contacts are whole until set, and only shielded kinds carry shields", () =>
{
    assert.deepEqual(contactVitals(3, "Satellite"), { shield: null, hull: 1 });
    assert.deepEqual(contactVitals(3, "Freighter"), { shield: 1, hull: 1 });
    setVitals({ contact: { id: 3, vitals: { shield: 0.2, hull: 0.5 } } });
    assert.deepEqual(contactVitals(3, "Freighter"), { shield: 0.2, hull: 0.5 });
    setVitals({ contact: { id: 3, vitals: null } });
    assert.deepEqual(contactVitals(3, "Freighter"), { shield: 1, hull: 1 });
});
