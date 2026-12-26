import assert from "node:assert/strict";
import { test } from "node:test";

import { Quaternion, Vector3 } from "three/webgpu";

import { createBattle } from "../src/combat/battle.ts";
import { crashDamage, mend, ownStrength, shieldTiming, strengths, strike, whole } from "../src/combat/damage.ts";
import { aimPoint, cooled, guns, makeTrigger, onTarget, pointsAt, pullTrigger } from "../src/combat/guns.ts";
import { hulls, ownBoxes, reachOf, sweep } from "../src/combat/hulls.ts";
import { flareTuning, fullRack, missileTuning, reloadRack, seek } from "../src/combat/missiles.ts";
import { heatTuning, stepHeat } from "../src/vitals.ts";

const dt = 1 / 60;
const at = (x, y, z) => new Vector3(x, y, z);
const posed = (position, orientation = new Quaternion()) => ({ position: position.clone(), orientation: orientation.clone() });

/** A ship of a kind for the battle, flying straight. */
function body(id, kind, position, velocity = at(0, 0, 0))
{
    const boxes = hulls[kind];
    const strength = kind === "Aircraft" ? ownStrength : strengths[kind];
    return { id, boxes, reach: reachOf(boxes), strength, health: whole(strength), before: posed(position), now: posed(position), velocity };
}

function fly(bodies)
{
    for (const { before, now, velocity } of bodies)
    {
        before.position.copy(now.position);
        now.position.addScaledVector(velocity, dt);
    }
}

/** Runs a battle until something happens that `wanted` picks, or the time is up. */
function until(battle, bodies, seconds, wanted, each = () => {})
{
    for (let i = 0; i < seconds / dt; i++)
    {
        fly(bodies);
        each(i);
        battle.step(dt, bodies);
        const found = battle.events().find(wanted);
        if (found) {return { ...found, seconds: i * dt };}
    }
    return null;
}

test("damage takes the shields first, spills over into the hull and destroys at nothing", () =>
{
    const strength = { shield: 100, hull: 100 };
    const health = whole(strength);
    assert.equal(strike(health, strength, "missile", 40), "shield");
    assert.ok(Math.abs(health.shield - 0.6) < 1e-9);
    assert.equal(health.hull, 1);
    assert.equal(strike(health, strength, "missile", 90), "hull");
    assert.equal(health.shield, 0);
    assert.ok(Math.abs(health.hull - 0.7) < 1e-9);
    assert.equal(strike(health, strength, "missile", 500), "destroyed");
    assert.equal(health.hull, 0);
});

test("lasers are better against shields and the cannon against hulls, also within one hit that breaks through", () =>
{
    const strength = { shield: 100, hull: 100 };
    const struck = (harm, shield) =>
    {
        const health = { ...whole(strength), shield };
        strike(health, strength, harm, 20);
        return health;
    };
    assert.ok(struck("laser", 1).shield < struck("cannon", 1).shield);
    assert.ok(struck("laser", 0).hull > struck("cannon", 0).hull);
    // 14 points of shield stop 10 of the laser's 20, and the rest works on the hull at its own share.
    assert.ok(Math.abs(struck("laser", 0.14).hull - 0.93) < 1e-9);
    assert.equal(whole(strengths.Satellite).shield, null);
});

test("shields come back after a while without a hit, whatever the steps, and a hit starts the wait afresh", () =>
{
    const strength = { shield: 100, hull: 100 };
    const after = (seconds, step) =>
    {
        const health = whole(strength);
        strike(health, strength, "missile", 150);
        for (let i = 0; i < Math.round(seconds / step); i++) {mend(health, step);}
        return health;
    };
    assert.equal(after(shieldTiming.delay - 0.1, dt).shield, 0);
    for (const step of [dt, 0.5]) {assert.ok(Math.abs(after(shieldTiming.delay + shieldTiming.refill / 2, step).shield - 0.5) < 1e-6);}
    assert.equal(after(shieldTiming.delay + shieldTiming.refill + 1, dt).shield, 1);
    assert.ok(Math.abs(after(60, dt).hull - 0.5) < 1e-9, "The hull doesn't mend itself.");

    const health = after(shieldTiming.delay + 1, dt);
    const { shield } = health;
    strike(health, strength, "missile", 1);
    mend(health, shieldTiming.delay - 0.1);
    assert.ok(health.shield < shield);
});

test("knocking against something slowly costs nothing and a fast crash is the end", () =>
{
    assert.equal(crashDamage(8), 0);
    assert.ok(crashDamage(40) > 0 && crashDamage(40) < ownStrength.shield);
    assert.ok(crashDamage(200) > ownStrength.shield + ownStrength.hull);
});

test("the sweep finds the first box on the way and the side it is entered from, however fast and however the ship is turned", () =>
{
    const still = posed(at(0, 0, 0));
    const reach = reachOf(ownBoxes);
    const nose = sweep(ownBoxes, reach, still, still, at(0, 0, -5000), at(0, 0, 5000), 0);
    assert.ok(Math.abs(nose.at - 4993 / 10_000) < 1e-9);
    assert.ok(nose.normal.distanceTo(at(0, 0, -1)) < 1e-9);
    assert.equal(sweep(ownBoxes, reach, still, still, at(3, 0, -5000), at(3, 0, -1), 0), null);
    assert.ok(sweep(ownBoxes, reach, still, still, at(3, 0, -5000), at(3, 0, 10), 0), "The wing is there.");
    assert.equal(sweep(ownBoxes, reach, still, still, at(3, 2, -5000), at(3, 2, 10), 0), null);
    assert.ok(sweep(ownBoxes, reach, still, still, at(3, 2, -5000), at(3, 2, 10), 2), "Something round reaches further.");

    const turned = posed(at(100, 50, 0), new Quaternion().setFromAxisAngle(at(0, 1, 0), Math.PI / 2));
    const side = sweep(ownBoxes, reach, turned, turned, at(-100, 50, 0), at(300, 50, 0), 0);
    assert.ok(Math.abs(side.at * 400 - 193) < 1e-6);
    assert.ok(side.normal.distanceTo(at(-1, 0, 0)) < 1e-9);
});

test("the sweep counts the ship's own motion during the step", () =>
{
    const [before, now] = [posed(at(-50, 0, 0)), posed(at(50, 0, 0))];
    const hit = sweep(ownBoxes, reachOf(ownBoxes), before, now, at(0, 0, 0), at(0, 0, 0), 0);
    assert.ok(hit, "It flies through a point at rest.");
    assert.equal(sweep(ownBoxes, reachOf(ownBoxes), before, now, at(-50, 5, 0), at(50, 5, 0), 0), null, "Something flying along above isn't touched.");
});

test("a cannon shot at the lead point meets a crossing target while the ship moves too, and one at the target itself misses", () =>
{
    const [ownVelocity, velocity] = [at(40, -20, -150), at(120, 30, -90)];
    for (const lead of [true, false])
    {
        const battle = createBattle();
        const target = body(3, "Drone", at(200, 100, -1500), velocity);
        const aim = at(0, 0, 0);
        assert.ok(aimPoint(guns.cannon, target.now.position, velocity.clone().sub(ownVelocity), aim));
        battle.fire(-1, guns.cannon, at(0, 0, 0), (lead ? aim : target.now.position.clone()).normalize(), ownVelocity, [target]);
        const hit = until(battle, [target], 3, ({ type }) => type === "hit");
        assert.equal(hit?.id, lead ? 3 : undefined);
        if (lead) {assert.ok(target.health.shield < 1);}
    }
});

test("shots end at their range and spare whoever fired them", () =>
{
    const battle = createBattle();
    const own = body(-1, "Aircraft", at(0, 0, 0));
    battle.fire(-1, guns.cannon, at(0, 0, 0), at(0, 0, -1), at(0, 0, 0), [own]);
    assert.equal(until(battle, [own], guns.cannon.range / guns.cannon.speed + 0.2, ({ type }) => type === "hit"), null);
    assert.equal(battle.shots.length, 0);
});

test("a laser hits at once whatever is first on its way, weaker from afar, and the ground stops it", () =>
{
    const battle = createBattle();
    const [near, far] = [body(1, "Drone", at(0, 0, -500)), body(2, "Drone", at(0, 0, -900))];
    battle.fire(-1, guns.laser, at(0, 0, 0), at(0, 0, -1), at(0, 0, 0), [far, near]);
    const [hit, beam] = battle.events();
    assert.equal(hit.id, 1);
    assert.ok(Math.abs(beam.to.z + 496) < 1);
    assert.equal(far.health.shield, 1);
    assert.equal(pointsAt(guns.laser, 100), guns.laser.points);
    assert.ok(pointsAt(guns.laser, guns.laser.range) < guns.laser.points / 2);

    battle.fire(-1, guns.laser, at(0, 0, 0), at(0, 0, -1), at(0, 0, 0), [near], () => at(0, 0, -300));
    assert.equal(battle.events().find(({ type }) => type === "hit").outcome, "ground");
});

test("the guns reach the lead mark only from close by, a larger target from further", () =>
{
    const nose = at(0, 0, -1);
    assert.ok(onTarget(nose, at(15, 0, -1000), 13));
    assert.ok(!onTarget(nose, at(80, 0, -1000), 13));
    assert.ok(onTarget(nose, at(80, 0, -1000), 280));
    assert.equal(aimPoint(guns.laser, at(0, 0, -guns.laser.range - 1), at(0, 0, 0), at(0, 0, 0)), null);
});

test("holding the trigger fires at the gun's rate until it overheats, then not before it has cooled", () =>
{
    const vitals = { heat: heatTuning.rest };
    const trigger = makeTrigger();
    const run = (seconds, held) =>
    {
        let shots = 0;
        for (let i = 0; i < Math.round(seconds / dt); i++)
        {
            stepHeat(vitals, 0, false, dt);
            shots += Number(pullTrigger(trigger, guns.laser, vitals, held, dt));
        }
        return shots;
    };
    const first = run(1.5, true);
    assert.ok(Math.abs(first - 1.5 / guns.laser.every) <= 1);
    run(6, true);
    // By now it has locked up at least once.
    while (!trigger.overheated) {run(dt, true);}
    assert.equal(run(1, true), 0);
    assert.ok(vitals.heat > cooled);
    run(3, false);
    assert.equal(run(dt, true), 1);
});

test("the seeker needs its target ahead for a while and lets go faster", () =>
{
    let share = 0;
    const nose = at(0, 0, -1);
    for (let t = 0; t < missileTuning.seekerTime / 2; t += dt) {share = seek(share, nose, at(100, 0, -2000), dt);}
    assert.ok(share > 0.45 && share < 0.55);
    for (let t = 0; t < missileTuning.seekerTime / 2 + dt; t += dt) {share = seek(share, nose, at(100, 0, -2000), dt);}
    assert.equal(share, 1);
    assert.ok(seek(share, nose, at(2000, 0, -2000), 0.1) < 1);
    assert.ok(seek(share, nose, at(0, 0, -9000), 0.1) < 1);
    assert.ok(seek(share, nose, null, 0.1) < 1);
});

test("a missile runs down a target that turns away, and flares draw it off", () =>
{
    const chase = drop =>
    {
        const battle = createBattle();
        const own = body(-1, "Aircraft", at(0, 0, 0), at(0, 0, -200));
        const target = body(4, "Drone", at(300, 100, -2500), at(250, 0, 0));
        battle.launch(-1, 4, at(0, -1, 0), at(0, 0, -1), own.velocity);
        const hit = until(battle, [own, target], missileTuning.life + 1, ({ type }) => type === "hit" || type === "blast", i =>
        {
            target.velocity.applyAxisAngle(at(0, 1, 0), 0.6 * dt);
            const [missile] = battle.missiles;
            if (drop && i > 60 && battle.flares.length === 0 && missile.position.distanceTo(target.now.position) < 1200) {battle.dropFlares(4, target.now, target.velocity);}
        });
        // The blast comes first, the hit with it.
        const hurt = battle.events().some(({ type }) => type === "hit") || target.health.shield < 1;
        return { hit, hurt };
    };
    const run = chase(false);
    assert.ok(run.hurt, "It hits.");
    assert.ok(run.hit.seconds < 9, `It took ${run.hit.seconds} s.`);
    assert.ok(!chase(true).hurt, "The flares fool it.");
});

test("flares dropped too late fool nothing", () =>
{
    const battle = createBattle();
    const target = body(4, "Drone", at(0, 0, -1000));
    battle.launch(-1, 4, at(0, 0, 0), at(0, 0, -1), at(0, 0, 0));
    until(battle, [target], 10, () => false, () =>
    {
        const [missile] = battle.missiles;
        if (missile && battle.flares.length === 0 && missile.position.distanceTo(target.now.position) < flareTuning.near) {battle.dropFlares(4, target.now, target.velocity);}
    });
    assert.ok(target.health.shield < 1);
});

test("racks refill one charge at a time", () =>
{
    const rack = fullRack(flareTuning);
    rack.left = 1;
    for (let t = 0; t < flareTuning.reload * 2 + 0.1; t += dt) {reloadRack(rack, flareTuning, dt);}
    assert.equal(rack.left, 3);
    for (let t = 0; t < flareTuning.reload * 5; t += dt) {reloadRack(rack, flareTuning, dt);}
    assert.equal(rack.left, flareTuning.carried);
});

test("running into a freighter bounces the ship off its hull and hurts both, a gentle touch neither", () =>
{
    for (const speed of [60, 5])
    {
        const battle = createBattle();
        const freighter = body(9, "Freighter", at(0, 0, 0));
        const own = body(-1, "Aircraft", at(0, 10, 145), at(0, 0, -speed));
        let touched = false;
        for (let i = 0; i < 300; i++)
        {
            fly([own, freighter]);
            touched = battle.ram(own, [freighter]) || touched;
        }
        assert.ok(touched);
        assert.ok(own.velocity.z > 0 && own.now.position.z > 138, "It is outside and leaves.");
        assert.equal(own.health.shield < 1, speed === 60);
        assert.equal(freighter.health.shield < 1, speed === 60);
    }
});

test("a destroyed ship is told once, by whoever did it", () =>
{
    const battle = createBattle();
    const target = body(5, "Drone", at(0, 0, -300));
    for (let i = 0; i < 60; i++) {battle.fire(-1, guns.laser, at(0, 0, 0), at(0, 0, -1), at(0, 0, 0), [target]);}
    const gone = battle.events().filter(({ type }) => type === "destroyed");
    assert.equal(gone.length, 1);
    assert.deepEqual([gone[0].id, gone[0].by], [5, -1]);
});
