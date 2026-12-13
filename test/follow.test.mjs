import assert from "node:assert/strict";
import { test } from "node:test";

import { Vector3 } from "three/webgpu";

import { features } from "../src/features.ts";
import { fixedStep, heightAboveGround, makeShip, referenceBody, settleReference, stepShip } from "../src/flight.ts";
import { followState, guiding, lockedRoute, pressFollow, pressFormation, pressLock, releaseLock, stepFollow } from "../src/follow.ts";
import { adjustOffset, guide, makeSteer, spacing, startGuide } from "../src/guidance.ts";
import { makeMotion, sampleMotion, trafficRoutes } from "../src/routes.ts";
import { home, moon, planets } from "../src/system.ts";
import { wanderOffset, wanderSize } from "../src/wander.ts";

// Locking onto traffic and flying to it: the lock's choice, cycle and loss, the routes' motion, and
// guided assisted flight approaching, braking, holding through turns and turnarounds, alongside,
// handing back and giving up, all at the fixed step from the same scene times as the game.

const routes = trafficRoutes();
const byKind = kind => routes.filter(route => route.kind === kind);
const assisted = { mode: "assisted", steering: "plane", gravity: true, air: true };
const idle = { pitch: 0, yaw: 0, roll: 0, strafe: 0, lift: 0, throttle: 0 };
const calm = { steer: false, translate: false };
const motion = makeMotion();

const apart = (ship, point) => Math.hypot(ship.position.x - point.x, ship.position.y - point.y, ship.position.z - point.z);

/** A ship at a world point offset in a route's frame (x right, y up, z ahead), optionally moving with the route. */
function shipNear(route, time, { right = 0, up = 0, ahead = 0, moving = false } = {})
{
    sampleMotion(route, time, motion);
    const at = motion.position.clone().addScaledVector(motion.right, right).addScaledVector(motion.up, up).addScaledVector(motion.forward, ahead);
    const ship = makeShip({ x: at.x, y: at.y, z: at.z });
    settleReference(ship.position);
    if (moving) {ship.velocity.copy(motion.velocity);}
    return ship;
}

/** Flies guidance from a start time for a time, returning numbers along the way, or the reason it gave up. */
function fly(route, ship, start, seconds, { place = "trail", each } = {})
{
    const g = startGuide(route, place, ship, start);
    if (typeof g === "string") {return { declined: g };}
    const steer = makeSteer();
    let time = start;
    let settledAt = null;
    let peak = 0;
    let closest = Infinity;
    let lowest = Infinity;
    let drift = 0;
    for (let i = 0; i < Math.round(seconds / fixedStep); i++)
    {
        each?.(g, time);
        const result = guide(g, ship, time, steer);
        if (typeof result === "string") {return { gaveUp: result, at: time - start };}
        stepShip(ship, idle, assisted, fixedStep, steer);
        time += fixedStep;
        sampleMotion(route, time, motion);
        closest = Math.min(closest, apart(ship, motion.position));
        lowest = Math.min(lowest, heightAboveGround(ship.position));
        if (settledAt === null && g.settled) {settledAt = time - start;}
        if (settledAt !== null && time - start > settledAt + 10)
        {
            peak = Math.max(peak, g.error);
            drift = Math.max(drift, g.nominal);
        }
    }
    return { g, settledAt, peak, closest, lowest, drift };
}

test("routes give the same motion on every visit, with a velocity that matches the path and a frame that never flips", () =>
{
    for (const route of routes)
    {
        const period = 2 * Math.PI / route.rate;
        const a = sampleMotion(route, 77, makeMotion());
        const b = sampleMotion(route, 77 + period, makeMotion());
        assert.ok(a.position.distanceTo(b.position) < 1e-4 && a.velocity.distanceTo(b.velocity) < 1e-6);
        let last = null;
        for (let i = 0; i <= 2000; i++)
        {
            const time = period * i / 2000;
            const m = sampleMotion(route, time, makeMotion());
            const h = 1e-3;
            const ahead = sampleMotion(route, time + h, makeMotion()).position;
            const behind = sampleMotion(route, time - h, makeMotion()).position;
            const numeric = ahead.sub(behind).divideScalar(2 * h);
            assert.ok(numeric.distanceTo(m.velocity) < 1e-3 * Math.max(1, m.velocity.length()) + 0.01);
            assert.ok(Math.abs(m.forward.dot(m.up)) < 1e-9 && Math.abs(m.right.length() - 1) < 1e-9);
            // Even round a freighter's turnaround the frame turns less than 15 degrees per 1/2000 of the loop.
            if (last) {assert.ok(m.forward.dot(last) > Math.cos(Math.PI / 12));}
            last = m.forward.clone();
        }
    }
});

test("the lock takes the contact nearest the sight, the nearer of two level ones, cycles the rest in order, then clears", () =>
{
    releaseLock();
    const [a, b, c] = routes;
    const seen = [{ route: a, angle: 0.3, distance: 900 }, { route: b, angle: 0.105, distance: 5000 }, { route: c, angle: 0.1, distance: 9000 }];
    assert.equal(pressLock([]), "NO CONTACT IN VIEW");
    assert.equal(pressLock(seen), `LOCK ${b.kind.toUpperCase()}`);
    assert.equal(lockedRoute(), b);
    pressLock(seen);
    assert.equal(lockedRoute(), c);
    // A contact that left the view is skipped.
    pressLock(seen.slice(1));
    assert.equal(lockedRoute(), null);
    assert.equal(followState(), "none");
});

test("a lock is kept through anything but leaving tracking range, and a jump or reset clears it", () =>
{
    releaseLock();
    const route = byKind("Satellite")[0];
    const ship = shipNear(route, 0, { up: 2000 });
    pressLock([{ route, angle: 0, distance: 2000 }]);
    assert.deepEqual(stepFollow(ship, 0, idle, { steer: true, translate: true }, assisted), {});
    assert.equal(lockedRoute(), route);
    ship.position.y += route.range;
    assert.equal(stepFollow(ship, 0, idle, calm, assisted).notice, "LOCK LOST · OUT OF RANGE");
    assert.equal(lockedRoute(), null);
    pressLock([{ route, angle: 0, distance: 2000 }]);
    assert.equal(releaseLock(), true);
    assert.equal(lockedRoute(), null);
});

test("from rest, the ship catches the starting satellite, brakes and holds its wandering station", () =>
{
    const route = routes[0];
    const ship = makeShip({ x: home.position.x, y: home.position.y + home.radius + 2_000_000, z: home.position.z });
    settleReference(ship.position);
    sampleMotion(route, 0, motion);
    const start = apart(ship, motion.position);
    assert.ok(start > 20_000 && start < 50_000);
    const { settledAt, peak, closest, drift } = fly(route, ship, 0, 90);
    const { trail } = spacing(route.kind);
    assert.ok(settledAt < 40, `settled after ${settledAt} s`);
    assert.ok(peak < 0.03 * trail, `peak error ${peak} m`);
    assert.ok(drift < 1.6 * wanderSize(route.kind, false), `drifted ${drift} m`);
    assert.ok(closest > 0.97 * trail, `came within ${closest} m`);
});

test("with livelyFollow off, the station holds still and the ship keeps it exactly", () =>
{
    features.livelyFollow = false;
    try
    {
        const route = routes[0];
        const { trail, drop } = spacing(route.kind);
        const { settledAt, peak, drift, closest } = fly(route, shipNear(route, 0, { ahead: -4 * trail, up: -drop, moving: true }), 0, 60);
        assert.ok(settledAt < 40 && peak < 1 && drift < 1, `settled ${settledAt} s, peak ${peak} m, drift ${drift} m`);
        assert.ok(closest > 0.97 * trail, `came within ${closest} m`);
    }
    finally
    {
        features.livelyFollow = true;
    }
});

test("approaching from ahead or the side never passes closer than the clearance", () =>
{
    for (const route of [byKind("Relay")[0], byKind("Satellite")[1], byKind("Aircraft")[1]])
    {
        const { clear } = spacing(route.kind);
        for (const start of [{ ahead: 4 * clear }, { ahead: 3 * clear, up: 20 }, { right: 3 * clear }])
        {
            const result = fly(route, shipNear(route, 10, { ...start, moving: true }), 10, 40);
            assert.ok(result.closest >= clear, `${route.kind} from ${JSON.stringify(start)}: ${result.closest} m`);
            assert.ok(result.settledAt !== null);
        }
    }
});

test("a full aircraft circuit is held in the bank, clear of the ground", () =>
{
    const route = byKind("Aircraft")[1];
    const circuit = 2 * Math.PI / route.rate;
    const ship = shipNear(route, 0, { ahead: -300, up: 200, moving: true });
    const { settledAt, peak, closest, lowest, g, drift } = fly(route, ship, 0, circuit + 40);
    assert.ok(settledAt < 40 && peak < 3, `settled ${settledAt} s, peak ${peak} m`);
    assert.ok(drift < 1.6 * wanderSize(route.kind, false), `drifted ${drift} m`);
    assert.ok(closest > spacing(route.kind).clear && lowest > 250);
    assert.ok(g.settled);
});

test("a ship low under an aircraft climbs to it rather than being turned away", () =>
{
    const route = byKind("Aircraft")[1];
    const ship = shipNear(route, 0, { ahead: -1000, up: -600 });
    const start = heightAboveGround(ship.position);
    assert.ok(start < 300, `starts ${start} m up`);
    const { settledAt, closest, lowest, g } = fly(route, ship, 0, 120);
    assert.ok(g?.settled && settledAt < 100, `settled ${settledAt} s`);
    assert.ok(lowest > start - 20 && closest > spacing(route.kind).clear, `lowest ${lowest} m, closest ${closest} m`);
});

test("a moon freighter is held through its turnaround and across the hand-over of the reference body", () =>
{
    const route = byKind("Freighter")[0];
    assert.ok(routes.filter(r => r.kind === "Freighter").length === 6);
    // Twenty seconds before the turnaround above the moon, to a minute after.
    const tip = (2 * Math.PI * 3 - route.phase) / route.rate % (2 * Math.PI / route.rate);
    const ship = shipNear(route, tip - 20, { ahead: -700, up: 50, moving: true });
    const near = fly(route, ship, tip - 20, 80);
    assert.ok(near.peak < 15 && near.closest > spacing("Freighter").clear, `peak ${near.peak} m, closest ${near.closest} m`);
    assert.ok(near.drift < 1.6 * wanderSize(route.kind, false), `drifted ${near.drift} m`);

    // On to where Home takes over as the reference body again.
    const bodies = [];
    const across = fly(route, ship, tip + 60, 80, { each: () => { if (bodies.at(-1) !== referenceBody()) {bodies.push(referenceBody());} } });
    assert.deepEqual(bodies.map(b => b.name), [moon.name, home.name]);
    assert.ok(across.g.error < 15 && across.peak < 15, `peak ${across.peak} m`);
});

test("alongside, slide and rise move the station but never closer than the clearance, crossing sides behind the contact", () =>
{
    const route = byKind("Satellite")[2];
    const ship = shipNear(route, 0, { right: 300, ahead: -300, moving: true });
    const g = startGuide(route, "alongside", ship, 0);
    const { side, behind, clear, reach } = spacing(route.kind);
    assert.deepEqual(g.offset.toArray(), [side, 0, behind]);
    for (let i = 0; i < 600; i++)
    {
        adjustOffset(g, -1, 0);
        assert.ok(g.offset.length() >= 1.5 * clear - 1e-9);
    }
    assert.ok(g.offset.x < -side, "crossed to the other side");
    for (let i = 0; i < 6000; i++) {adjustOffset(g, -1, 1);}
    assert.deepEqual([g.offset.x, g.offset.y], [-reach, reach]);

    // Flying it: the ship ends up there and stays clear on the way.
    const flown = fly(route, shipNear(route, 0, { ahead: -spacing(route.kind).trail, moving: true }), 0, 60, { place: "alongside" });
    assert.ok(flown.g.error < 0.03 * spacing(route.kind).trail && flown.closest > clear);
});

test("the wander repeats, stays within its size, swings over several seconds, gently, and wanders less alongside", () =>
{
    for (const route of [routes[0], byKind("Aircraft")[1], byKind("Freighter")[0], byKind("Relay")[0]])
    {
        const size = wanderSize(route.kind, false);
        const { trail, clear } = spacing(route.kind);
        assert.ok(size > 6 && size < 0.1 * trail + 6);
        // Alongside, where the pilot may bring the station to 1.5 times the clearance, it wanders well inside the margin.
        assert.ok(wanderSize(route.kind, true) < Math.min(size, 0.25 * clear));
        assert.deepEqual(wanderOffset(route, false, 123.4).toArray(), wanderOffset(route, false, 123.4).toArray());
        let crossings = 0;
        let last = 0;
        let hardest = 0;
        const h = 0.05;
        // Ten minutes, enough for the sines to line up, sampled finely enough to find the hardest swing.
        for (let t = 0; t < 600; t += h)
        {
            const w = wanderOffset(route, false, t);
            assert.ok(Math.abs(w.x) <= size && Math.abs(w.y) <= 0.5 * size && Math.abs(w.z) <= 0.35 * size);
            const sideways = (wanderOffset(route, false, t + h).x + wanderOffset(route, false, t - h).x - 2 * w.x) / (h * h);
            hardest = Math.max(hardest, Math.abs(sideways));
            if (Math.sign(w.x) !== Math.sign(last)) {crossings++;}
            last = w.x;
        }
        const swing = 600 / crossings;
        assert.ok(swing > 3 && swing < 16, `${route.kind} swings in ${swing} s`);
        assert.ok(hardest < 4, `${route.kind} swings at up to ${hardest} m/s²`);
    }
    assert.notDeepEqual(wanderOffset(routes[0], false, 50).toArray(), wanderOffset(routes[1], false, 50).toArray());
});

test("the last stretch settles with a small overshoot, never closer than the clearance", () =>
{
    for (const route of [routes[0], byKind("Aircraft")[1]])
    {
        const { trail, drop, clear } = spacing(route.kind);
        const ship = shipNear(route, 0, { ahead: -4 * trail, up: -drop, moving: true });
        let nearest = Infinity;
        const { closest } = fly(route, ship, 0, 40, {
            each: (g, time) =>
            {
                sampleMotion(route, time, motion);
                const behind = -motion.forward.dot(new Vector3(ship.position.x - motion.position.x, ship.position.y - motion.position.y, ship.position.z - motion.position.z));
                nearest = Math.min(nearest, behind - g.offset.z - wanderOffset(route, false, time).z);
            },
        });
        assert.ok(nearest < -0.02 * trail && nearest > -0.15 * trail, `${route.kind} overshot ${-nearest} m`);
        assert.ok(closest > clear);
    }
});

test("an alongside station is held clear of the ground", () =>
{
    const route = byKind("Aircraft")[1];
    const ship = shipNear(route, 0, { right: 40, ahead: -50, moving: true });
    const g = startGuide(route, "alongside", ship, 0);
    for (let i = 0; i < 6000; i++) {adjustOffset(g, 0, -1);}
    const steer = makeSteer();
    let lowest = Infinity;
    for (let i = 0; i < 60 * 40; i++)
    {
        if (i % 60 === 0) {adjustOffset(g, 0, -1);}
        guide(g, ship, i * fixedStep, steer);
        stepShip(ship, idle, assisted, fixedStep, steer);
        lowest = Math.min(lowest, heightAboveGround(ship.position));
    }
    assert.ok(lowest > 30, `lowest ${lowest} m`);
});

test("deliberate input takes over on the next step with the lock kept; noise, slide alongside and Newtonian lock alone don't", () =>
{
    releaseLock();
    const route = byKind("Satellite")[0];
    const ship = shipNear(route, 0, { ahead: -500, moving: true });
    const seen = [{ route, angle: 0, distance: 500 }];
    assert.match(pressFollow(seen, ship, 0, { ...assisted, mode: "newtonian" }), /FOLLOW NEEDS ASSISTED/);
    assert.equal(followState(), "lock");
    assert.equal(stepFollow(ship, 0, idle, calm, { ...assisted, mode: "newtonian" }).steer, undefined);

    assert.equal(pressFollow(seen, ship, 0, assisted), `FOLLOW ${route.kind.toUpperCase()}`);
    assert.ok(stepFollow(ship, 0, idle, calm, assisted).steer);
    assert.equal(pressFormation(ship, 0), "FORMATION");
    assert.ok(stepFollow(ship, 0, { ...idle, strafe: 1 }, { steer: false, translate: true }, assisted).steer);
    assert.equal(pressFormation(ship, 0), "TRAIL");
    assert.equal(stepFollow(ship, 0, idle, { steer: false, translate: true }, assisted).notice, "MANUAL");
    assert.equal(guiding(), false);
    assert.equal(lockedRoute(), route);

    pressFollow(seen, ship, 0, assisted);
    assert.equal(stepFollow(ship, 0, idle, { steer: true, translate: false }, assisted).notice, "MANUAL");
    pressFollow(seen, ship, 0, assisted);
    assert.equal(stepFollow(ship, 0, idle, calm, { ...assisted, mode: "newtonian" }).notice, "MANUAL · NEWTONIAN");
    pressFollow(seen, ship, 0, assisted);
    assert.equal(pressFollow(seen, ship, 0, assisted), "MANUAL · LOCK HELD");
    assert.equal(followState(), "lock");
    releaseLock();
});

test("a contact faster than the ship may fly is turned down, or dropped with a reason", () =>
{
    // A desert freighter near its turnaround outruns the speed limit there.
    const route = byKind("Freighter").find(r => r.rate < byKind("Freighter")[0].rate);
    const tip = (2 * Math.PI * 3 - route.phase) / route.rate % (2 * Math.PI / route.rate);
    assert.equal(startGuide(route, "trail", shipNear(route, tip + 2, { ahead: -2000 }), tip + 2), "TOO FAST");
    const result = fly(route, shipNear(route, tip, { ahead: -700, moving: true }), tip, 20);
    assert.equal(result.gaveUp, "TOO FAST");

    // The lowest aircraft flies at the speed limit over high ground, so it cannot be held all the way round.
    const low = byKind("Aircraft")[0];
    const chase = fly(low, shipNear(low, 0, { ahead: -200, up: 300 }), 0, 2 * Math.PI / low.rate);
    assert.ok(chase.declined === "TOO FAST" || chase.gaveUp === "TOO FAST");
});

test("with guidance off, manual flight is untouched, and Newtonian flight ignores a steer", () =>
{
    const route = routes[0];
    const a = shipNear(route, 0, { up: 3000 });
    const b = shipNear(route, 0, { up: 3000 });
    const steer = makeSteer();
    steer.velocity.set(500, 0, 0);
    steer.forward.set(1, 0, 0);
    steer.up.set(0, 1, 0);
    const newtonian = { ...assisted, mode: "newtonian" };
    for (let i = 0; i < 120; i++)
    {
        stepShip(a, { ...idle, throttle: 0.5, yaw: 0.3 }, assisted);
        stepShip(b, { ...idle, throttle: 0.5, yaw: 0.3 }, assisted, fixedStep, undefined);
    }
    assert.deepEqual(a.position, b.position);
    for (let i = 0; i < 120; i++)
    {
        stepShip(a, { ...idle, throttle: 0.5 }, newtonian);
        stepShip(b, { ...idle, throttle: 0.5 }, newtonian, fixedStep, steer);
    }
    assert.deepEqual(a.position, b.position);
    assert.ok(a.velocity.equals(b.velocity) && planets.length === 3);
    assert.ok(new Vector3().copy(a.velocity).length() > 0);
});
