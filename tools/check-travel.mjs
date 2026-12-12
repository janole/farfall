import { chromium } from "playwright";
import { serveDist } from "./serve-dist.mjs";

// Flies the built game from 50 m above the home planet to 50 m above the desert planet and back
// through the `window.farfall` hooks, with the frame loop held so only the check steps and draws.
// Each leg leaves straight up from the side of one planet that faces the other and arrives straight
// down on the other's near side, in assisted mode at full throttle with the nose on the destination,
// easing off over its last seconds as the descent check does. It fails on page errors, a position or
// velocity that is not a number, a hole in the ground, patches or triangles over the budget, the
// reference body not handing over exactly once per leg, or a ground point near the resting ship
// moving more than half a pixel over 120 frames at either end. Leg times are printed. Frame times
// are not budgeted: headless Chromium renders in software.
const viewport = { width: 960, height: 540 };

const server = await serveDist();
const gamePage = server.origin + "/index.html";
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
    const context = await browser.newContext({ viewport });
    await context.route(url => url.origin !== server.origin, route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error));
    page.on("console", message => { if (message.type() === "error") errors.push(new Error(message.text())); });

    await page.goto(gamePage + "?renderer=webgl");
    await page.waitForFunction(() => typeof window.farfall?.hold === "function");

    const result = await page.evaluate(async () => {
        const f = window.farfall;
        const failures = [];
        const frameTimes = [];
        const settleLimit = 600;
        const tick = () => new Promise(resolve => setTimeout(resolve, 0));
        const body = name => f.bodies.find(b => b.name === name);
        const home = body("Home");
        const desert = body("Desert");
        const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
        const length = v => Math.hypot(v.x, v.y, v.z);
        const along = (p, v, s) => ({ x: p.x + v.x * s, y: p.y + v.y * s, z: p.z + v.z * s });
        const unit = v => along({ x: 0, y: 0, z: 0 }, v, 1 / length(v));
        // Vector3 and Quaternion come from the page's own three.js, through the ship's state.
        const probe = f.ship();
        const Vector3 = probe.velocity.constructor;
        const Quaternion = probe.orientation.constructor;
        const vector = v => new Vector3(v.x, v.y, v.z);

        // 50 m above the ground of a planet's side that faces another.
        const facing = (from, to) => {
            const direction = unit(sub(to.centre, from.centre));
            const ground = f.ground(along(from.centre, direction, from.radius));
            return along(ground, direction, 50);
        };
        const heightAt = (planet, position) => length(sub(position, planet.centre)) - length(sub(f.ground(position), planet.centre));

        const finite = where => {
            const { position, velocity } = f.ship();
            if (![position.x, position.y, position.z, velocity.x, velocity.y, velocity.z].every(Number.isFinite)) {
                failures.push(`the ship's state is not a number ${where}`);
            }
        };
        const frame = async where => {
            const start = performance.now();
            f.draw();
            frameTimes.push(performance.now() - start);
            await tick();
            const stats = f.planet();
            if (stats.holes > 0) failures.push(`${stats.holes} holes ${where}`);
            if (stats.patches > f.budget.patches) failures.push(`${stats.patches} patches ${where}`);
            if (stats.triangles > f.budget.triangles) failures.push(`${stats.triangles} triangles ${where}`);
            return stats;
        };
        const settle = async where => {
            for (let i = 0; i < settleLimit; i++) {
                const stats = await frame(where);
                if (stats.waiting === 0) return stats;
            }
            failures.push(`the planets never finished loading ${where}`);
            return f.planet();
        };
        // Points the nose at a world position with no spin.
        const aim = position => {
            const ship = f.ship();
            ship.orientation.setFromUnitVectors(new Vector3(0, 0, -1), vector(unit(sub(position, ship.position))));
            ship.spin.set(0, 0, 0);
            f.poseShip(ship);
        };

        // Rests level over a planet and follows a ground point 150 m ahead over 120 frames.
        const hold = async (planet, where) => {
            const ship = f.ship();
            const up = vector(unit(sub(ship.position, planet.centre)));
            ship.orientation.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), up));
            ship.velocity.set(0, 0, 0);
            ship.spin.set(0, 0, 0);
            f.poseShip(ship);
            f.step(120);
            await settle(where);
            const rest = f.ship();
            const ahead = new Vector3(0, 0, -150).applyQuaternion(rest.orientation);
            const point = f.ground(along(rest.position, ahead, 1));
            let first = null;
            let drift = 0;
            for (let i = 0; i < 120; i++) {
                f.step(1);
                await frame(where);
                const screen = f.screenOf(point);
                first ??= screen;
                drift = Math.max(drift, Math.hypot(screen.x - first.x, screen.y - first.y));
            }
            finite(where);
            if (drift > 0.5) failures.push(`the ground point ahead moved ${drift.toFixed(2)} px over 120 frames ${where}`);
            const onScreen = first.x >= 0 && first.x <= f.canvas.width && first.y >= 0 && first.y <= f.canvas.height;
            if (!onScreen) failures.push(`the ground point ahead is off screen ${where}`);
            return drift;
        };

        // Full throttle at the destination point, easing off so the distance closes with a 3 s time constant.
        const fly = async (from, to) => {
            const goal = facing(to, from);
            const references = [f.reference()];
            let steps = 0;
            let top = 0;
            let distance = length(sub(goal, f.ship().position));
            while (distance > 1 && steps < 60 * 600) {
                aim(goal);
                const h = Math.min(heightAt(from, f.ship().position), heightAt(to, f.ship().position));
                const throttle = Math.min(1, distance / 3 / f.speedLimit(h));
                const chunk = h > 2000 ? 60 : 15;
                f.step(chunk, { throttle });
                steps += chunk;
                finite(`${(steps / 60).toFixed(0)} s out from ${from.name}`);
                if (failures.length) break;
                top = Math.max(top, f.ship().velocity.length());
                if (f.reference() !== references.at(-1)) references.push(f.reference());
                distance = length(sub(goal, f.ship().position));
                await frame(`${(steps / 60).toFixed(0)} s out from ${from.name}`);
            }
            const time = steps / 60;
            if (distance > 1) failures.push(`still ${distance.toFixed(0)} m from 50 m above ${to.name} after ${time} s`);
            if (references.join(" → ") !== `${from.name} → ${to.name}`) failures.push(`the reference went ${references.join(" → ")} on the way to ${to.name}`);
            return { from: from.name, to: to.name, time, top };
        };

        f.hold(true);
        // The clouds hide nothing this check measures and cost most of each software-rendered frame; clouds:check covers them.
        f.setClouds(false);
        f.settings.mode = "assisted";
        f.settings.gravity = true;
        f.settings.air = true;
        f.setTarget("Desert");
        f.jumpTo("Home", 1000);
        const start = f.ship();
        start.position = facing(home, desert);
        f.poseShip(start);
        aim(desert.centre);
        // The roots come first; until they arrive the ground has holes by design.
        for (let i = 0; i < settleLimit && f.planet().cached < 6 * f.bodies.length; i++) {
            f.draw();
            await tick();
        }
        await settle("at the start");
        f.resetPlanet();

        const legs = [];
        const drifts = [];
        legs.push(await fly(home, desert));
        if (!failures.length) drifts.push(await hold(desert, "resting above Desert"));
        if (!failures.length) {
            aim(home.centre);
            legs.push(await fly(desert, home));
        }
        if (!failures.length) drifts.push(await hold(home, "resting above Home"));

        const stats = f.planet();
        frameTimes.sort((a, b) => a - b);
        return {
            failures,
            backend: f.backend,
            legs,
            drifts,
            peakPatches: stats.peakPatches,
            peakTriangles: stats.peakTriangles,
            budget: f.budget,
            frames: frameTimes.length,
            medianFrameMs: frameTimes[Math.floor(frameTimes.length / 2)],
            worstFrameMs: frameTimes.at(-1),
        };
    });

    if (errors.length) throw errors[0];
    if (result.failures.length) throw new Error(`travel: ${result.failures.join("; ")}`);
    for (const { from, to, time, top } of result.legs) {
        console.log(`travel: ${from} to ${to}, 50 m to 50 m, in ${time.toFixed(1)} s of simulation, top speed ${(top / 1000).toLocaleString("en", { maximumFractionDigits: 0 })} km/s`);
    }
    console.log(`travel: ok on ${result.backend}, peak ${result.peakPatches} patches / ${result.peakTriangles} triangles (budget ${result.budget.patches} / ${result.budget.triangles}), `
        + `no holes, ground point ahead held to ${result.drifts.map(d => d.toFixed(3)).join(" / ")} px over 120 frames at Desert / Home, `
        + `${result.frames} frames drawn in software, CPU time per draw median ${result.medianFrameMs.toFixed(1)} ms, worst ${result.worstFrameMs.toFixed(1)} ms (not budgeted)`);
} finally {
    await browser.close();
    await server.close();
}
