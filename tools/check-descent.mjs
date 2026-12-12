import { chromium } from "playwright";
import { serveDist } from "./serve-dist.mjs";

// Flies the built game from 2,000 km above the home planet's north pole down to 50 m above the ground through
// the `window.farfall` hooks, with the frame loop held so only the check steps and draws. It fails
// on page errors, a position or velocity that is not a number, a hole in the ground, patches or
// triangles over the budget, or a ground point near the resting ship that moves more than half a
// pixel over 120 frames. At 100 km, 10 km, 1 km and 50 m it lets the planet finish loading before
// counting, and at 50 m it also looks level in four headings, where the most patches show. Frame
// times are printed, not budgeted: headless Chromium renders in software.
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
        const checkpoints = [];
        const settleLimit = 600;
        const tick = () => new Promise(resolve => setTimeout(resolve, 0));
        const home = f.bodies.find(body => body.name === "Home");
        const c = home.centre;
        // Distance from the home planet's centre; positions are in the sun-centred world frame.
        const fromCentre = v => Math.hypot(v.x - c.x, v.y - c.y, v.z - c.z);
        const height = () => {
            const { position } = f.ship();
            return fromCentre(position) - fromCentre(f.ground(position));
        };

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
        // Draws until the planet has asked for nothing more, so the count is the settled one.
        const settle = async where => {
            for (let i = 0; i < settleLimit; i++) {
                const stats = await frame(where);
                if (stats.waiting === 0) return { ...stats, frames: i + 1 };
            }
            failures.push(`the planet never finished loading ${where}`);
            return f.planet();
        };

        f.hold(true);
        // The clouds hide nothing this check measures and cost most of each software-rendered frame; clouds:check covers them.
        f.setClouds(false);
        f.settings.mode = "assisted";
        f.settings.gravity = true;
        f.settings.air = true;
        // 2,000 km above the pole with the nose on the planet, as the game starts.
        const start = f.ship();
        start.position = { x: c.x, y: f.ground({ x: c.x, y: c.y + home.radius, z: c.z }).y + 2_000_000, z: c.z };
        start.velocity.set(0, 0, 0);
        start.spin.set(0, 0, 0);
        start.orientation.setFromAxisAngle(start.velocity.clone().set(1, 0, 0), -Math.PI / 2);
        f.poseShip(start);
        // The roots come first; until they arrive the ground has holes by design.
        for (let i = 0; i < settleLimit && f.planet().cached < 6; i++) {
            f.draw();
            await tick();
        }
        f.resetPlanet();

        // Full throttle nose down, easing off so the height closes on 50 m with a 3 s time constant.
        const target = 50;
        const marks = [100_000, 10_000, 1000];
        let steps = 0;
        while (height() > target + 0.5 && steps < 60 * 600) {
            const h = height();
            const throttle = Math.min(1, (h - target) / 3 / f.speedLimit(h));
            const chunk = h > 2000 ? 60 : 15;
            f.step(chunk, { throttle });
            steps += chunk;
            finite(`after ${(steps / 60).toFixed(1)} s`);
            if (failures.length) break;
            if (marks.length && height() < marks[0]) {
                const mark = marks.shift();
                const stats = await settle(`at ${mark} m`);
                checkpoints.push({ where: `${mark / 1000} km nose down`, patches: stats.patches, frames: stats.frames });
            } else {
                await frame(`at ${height().toFixed(0)} m`);
            }
        }
        const descent = steps / 60;
        if (height() > target + 0.5) failures.push(`still ${height().toFixed(0)} m up after ${descent} s`);

        // Rest, level the nose (the descent ran straight down the pole, so level is the ship's
        // own axes), then turn round in four headings.
        f.step(300);
        const levelled = f.ship();
        levelled.orientation.identity();
        levelled.spin.set(0, 0, 0);
        f.poseShip(levelled);
        f.step(60);
        const forward = levelled.velocity.clone().set(0, 0, -1).applyQuaternion(f.ship().orientation);
        const up = levelled.velocity.clone().set(levelled.position.x - c.x, levelled.position.y - c.y, levelled.position.z - c.z).normalize();
        const tilt = Math.asin(forward.dot(up)) * 180 / Math.PI;
        if (Math.abs(tilt) > 2) failures.push(`the nose ended ${tilt.toFixed(1)}° from level`);
        for (const heading of [0, 90, 180, 270]) {
            if (heading > 0) {
                f.step(Math.round(60 * Math.PI / 2 / 0.6), { yaw: 1 });
                f.step(120);
            }
            const stats = await settle(`at 50 m level, heading ${heading}°`);
            checkpoints.push({ where: `50 m level, heading ${heading}°`, patches: stats.patches, frames: stats.frames });
        }

        // A ground point 150 m ahead of the resting ship over 120 frames of one step each.
        const ship = f.ship();
        const ahead = ship.velocity.clone().set(0, 0, -150).applyQuaternion(ship.orientation);
        const point = f.ground({ x: ship.position.x + ahead.x, y: ship.position.y + ahead.y, z: ship.position.z + ahead.z });
        let first = null;
        let drift = 0;
        for (let i = 0; i < 120; i++) {
            f.step(1);
            await frame("while resting");
            const screen = f.screenOf(point);
            first ??= screen;
            drift = Math.max(drift, Math.hypot(screen.x - first.x, screen.y - first.y));
        }
        finite("while resting");
        if (drift > 0.5) failures.push(`the ground point ahead moved ${drift.toFixed(2)} px over 120 frames`);
        const onScreen = first.x >= 0 && first.x <= f.canvas.width && first.y >= 0 && first.y <= f.canvas.height;
        if (!onScreen) failures.push("the ground point ahead is off screen");

        const stats = f.planet();
        frameTimes.sort((a, b) => a - b);
        return {
            failures,
            backend: f.backend,
            descent,
            tilt,
            drift,
            checkpoints,
            peakPatches: stats.peakPatches,
            peakTriangles: stats.peakTriangles,
            budget: f.budget,
            meanBuildMs: stats.meanBuildMs,
            frames: frameTimes.length,
            medianFrameMs: frameTimes[Math.floor(frameTimes.length / 2)],
            worstFrameMs: frameTimes.at(-1),
        };
    });

    if (errors.length) throw errors[0];
    if (result.failures.length) throw new Error(`descent: ${result.failures.join("; ")}`);
    for (const { where, patches, frames } of result.checkpoints) console.log(`descent: ${where}: ${patches} patches after ${frames} frames`);
    console.log(`descent: ok on ${result.backend}, 2,000 km to 50 m in ${result.descent.toFixed(0)} s of simulation, `
        + `peak ${result.peakPatches} patches / ${result.peakTriangles} triangles (budget ${result.budget.patches} / ${result.budget.triangles}), `
        + `no holes, ground point ahead held to ${result.drift.toFixed(3)} px over 120 frames (nose ${result.tilt.toFixed(1)}° from level), `
        + `worker ${result.meanBuildMs.toFixed(1)} ms per patch, `
        + `${result.frames} frames drawn in software, CPU time per draw median ${result.medianFrameMs.toFixed(1)} ms, worst ${result.worstFrameMs.toFixed(1)} ms (not budgeted)`);
} finally {
    await browser.close();
    await server.close();
}
