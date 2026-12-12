import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveDist } from "./serve-dist.mjs";

// Poses the built game at each fixed cloud view (`window.farfall.cloudPose`) on WebGL 2, at the
// start sun (37°) and at sunset, saves screenshots of the normal picture and every cloud debug view,
// and prints per view the frame time with the clouds on and off and four measures:
//
// - hand-over: the luminance jump where the near march fades into the painted far clouds (30 to 50 km), from
//   the `handover` view: the normal picture's luminance a few pixels either side of the first place
//   in each column where the two give as much of a pixel's alpha, mean |near - far| and the signed mean;
// - silhouette: the clouds' alpha a pixel either side of the edge between sky-shell and haze
//   (ground) pixels in each column, from the `skyground` view, mean |sky - ground|, apart for edges
//   whose clouds on both sides come from the near march (in front of the edge, should agree) and
//   from the painting (the limb; the layer may be thinner than a pixel there);
// - deck (tops only): the standard deviation of the luminance of the opaque deck (alpha > 0.9), with
//   the dither off;
// - ghosting (descent only): the mean frame-to-frame luminance difference over 60 frames while flying
//   level at 1.5 km/s through the descent view, and how far the last moving frame is from the settled
//   picture at the same place (what the reprojected history left behind or lost);
// - hovering (under, tops and ground): the same over 60 frames with the ship still and only the clock
//   running, so the clouds sail and churn past it, and the last frame against the settled picture.
//
// The clouds build up over a few frames and start again when the view or the pose changes, so every
// picture is taken after `settle` draws.
//
// Nothing fails on a measure; it fails only on page errors. Headless Chromium renders in software, so
// its frame times only say how views compare, not what a real GPU takes. It is manual: not part of
// test:browser or CI. Screenshots go to --out <dir> (default a new folder in the system's tmp dir);
// --views and --suns pick a subset (comma-separated), --frames sets the frames timed per case and
// --shots skips the timing and measures.
const viewport = { width: 960, height: 540 };

const allViews = ["far", "distant", "orbit", "hundred", "limb", "high", "descent", "tops", "inside", "under", "ground"];
const allSuns = ["37", "sunset"];
const debugModes = ["alpha", "steps", "lighting", "skyground", "nodither", "handover", "history"];
// Draws before a picture counts: two rounds of the four-frame march after the history is full.
const settle = 16;

const args = process.argv.slice(2);
const option = name => {
    const at = args.indexOf(`--${name}`);
    return at >= 0 ? args[at + 1] : undefined;
};
const out = option("out") ?? join(tmpdir(), `farfall-clouds-${new Date().toISOString().replace(/[:.]/g, "-")}`);
const views = option("views")?.split(",") ?? allViews;
const suns = option("suns")?.split(",") ?? allSuns;
const frames = Number(option("frames") ?? 15);
const shotsOnly = args.includes("--shots");
mkdirSync(out, { recursive: true });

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
    await page.waitForFunction(() => typeof window.farfall?.cloudPose === "function");
    // The HUD, status line and target marker would cover the clouds.
    await page.addStyleTag({ content: "main > :not(canvas) { display: none !important; }" });
    await page.evaluate(settle => {
        const f = window.farfall;
        f.hold(true);
        const linear = v => { const s = v / 255; return s <= 0.040_45 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
        const scratch = document.createElement("canvas");
        // Draws one frame and reads it back in the same task, as linear channels and luminance.
        const grab = () => {
            f.draw();
            scratch.width = f.canvas.width;
            scratch.height = f.canvas.height;
            const g = scratch.getContext("2d", { willReadFrequently: true });
            g.drawImage(f.canvas, 0, 0);
            const data = g.getImageData(0, 0, scratch.width, scratch.height).data;
            const n = data.length / 4;
            const [r, gr, b, lum] = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
            for (let i = 0; i < n; i++) {
                r[i] = linear(data[i * 4]);
                gr[i] = linear(data[i * 4 + 1]);
                b[i] = linear(data[i * 4 + 2]);
                lum[i] = 0.2126 * r[i] + 0.7152 * gr[i] + 0.0722 * b[i];
            }
            return { width: scratch.width, height: scratch.height, r, g: gr, b, lum };
        };
        const settled = () => {
            for (let i = 1; i < settle; i++) f.draw();
            return grab();
        };
        const view = mode => {
            f.setCloudDebug(mode);
            return settled();
        };
        const mean = values => values.reduce((sum, v) => sum + v, 0) / Math.max(values.length, 1);
        // For each column, the first vertical edge between two kinds of pixel; values a few pixels to either side.
        const acrossEdges = (picture, kind, value, gap = Math.max(2, Math.round(picture.height / 135))) => {
            const pairs = [];
            for (let x = 0; x < picture.width; x++) {
                for (let y = gap; y + gap + 1 < picture.height; y++) {
                    const [a, b] = [kind(y * picture.width + x), kind((y + 1) * picture.width + x)];
                    if (!a || !b || a === b) continue;
                    const [i, j] = [(y - gap) * picture.width + x, (y + 1 + gap) * picture.width + x];
                    if (kind(i) !== a || kind(j) !== b) continue;
                    pairs.push(a === "first" ? [value(i), value(j)] : [value(j), value(i)]);
                    break;
                }
            }
            return pairs;
        };
        window.cloudCheck = {
            async time(count) {
                const times = [];
                for (let i = 0; i < count + 3; i++) {
                    const start = performance.now();
                    f.draw();
                    await f.finish();
                    if (i >= 3) times.push(performance.now() - start);
                    await new Promise(resolve => setTimeout(resolve, 0));
                }
                times.sort((a, b) => a - b);
                return { median: times[Math.floor(times.length / 2)], worst: times.at(-1) };
            },
            handOver() {
                const split = view("handover");
                const normal = view("nodither");
                f.setCloudDebug("off");
                // first: the near march gives most of a cloudy pixel's alpha; second: the painting.
                const kind = i => split.r[i] + split.b[i] < 0.3 ? null : (split.r[i] > split.b[i] ? "first" : "second");
                const pairs = acrossEdges(split, kind, i => normal.lum[i]);
                return { columns: pairs.length, jump: mean(pairs.map(([near, far]) => Math.abs(near - far))), signed: mean(pairs.map(([near, far]) => near - far)) };
            },
            // Split by what gives the alpha on both sides: the near march (a cloud in front of the
            // edge, where the two should agree) or the painting (the limb, where the layer can be
            // thinner than the pixel gap, so part of a difference there is real).
            silhouette() {
                const sides = view("skyground");
                const split = view("handover");
                f.setCloudDebug("off");
                const kind = i => {
                    if (Math.max(sides.r[i], sides.g[i]) < 1e-4) return null;
                    return sides.r[i] > sides.g[i] ? "first" : "second";
                };
                const source = i => split.r[i] + split.b[i] < 0.05 ? null : (split.r[i] > split.b[i] ? "near" : "far");
                const pairs = acrossEdges(sides, kind, i => i, 1).filter(([sky, ground]) => Math.max(sides.b[sky], sides.b[ground]) > 0.05);
                const part = name => {
                    const chosen = pairs.filter(([sky, ground]) => source(sky) === name && source(ground) === name);
                    return { columns: chosen.length, difference: mean(chosen.map(([sky, ground]) => Math.abs(sides.b[sky] - sides.b[ground]))) };
                };
                return { near: part("near"), far: part("far") };
            },
            deck() {
                const normal = view("nodither");
                const alpha = view("alpha");
                f.setCloudDebug("off");
                const opaque = [...normal.lum].filter((_, i) => alpha.r[i] > 0.9);
                const average = mean(opaque);
                return { spread: Math.sqrt(mean(opaque.map(v => (v - average) ** 2))), share: opaque.length / normal.lum.length };
            },
            // The ship held still for 60 frames of 1/60 s while the clouds move.
            hovering() {
                f.setCloudDebug("off");
                let previous = null;
                const differences = [];
                for (let i = 0; i <= 60; i++) {
                    f.setClock({ play: 1000 + i / 60 });
                    const { lum } = grab();
                    if (previous) {
                        let sum = 0;
                        for (let k = 0; k < lum.length; k++) sum += Math.abs(lum[k] - previous[k]);
                        differences.push(sum / lum.length);
                    }
                    previous = lum;
                }
                const still = settled().lum;
                let left = 0;
                for (let k = 0; k < still.length; k++) left += Math.abs(still[k] - previous[k]);
                return { mean: mean(differences), worst: Math.max(...differences), left: left / still.length };
            },
            // Level flight at 1.5 km/s along the view's heading from the descent pose, one 1/60 s step a frame.
            ghosting() {
                f.setCloudDebug("off");
                const ship = f.ship();
                const forward = ship.velocity.clone().set(0, 0, -1).applyQuaternion(ship.orientation);
                const p = ship.position;
                const up = forward.clone().set(p.x - f.bodies[0].centre.x, p.y - f.bodies[0].centre.y, p.z - f.bodies[0].centre.z).normalize();
                const level = forward.clone().addScaledVector(up, -forward.dot(up)).normalize();
                const stride = 1500 / 60;
                let previous = null;
                const differences = [];
                for (let i = 0; i <= 60; i++) {
                    f.setClock({ play: 1000 + i / 60 });
                    f.poseShip({ position: { x: p.x + level.x * stride * i, y: p.y + level.y * stride * i, z: p.z + level.z * stride * i } });
                    const { lum } = grab();
                    if (previous) {
                        let sum = 0;
                        for (let k = 0; k < lum.length; k++) sum += Math.abs(lum[k] - previous[k]);
                        differences.push(sum / lum.length);
                    }
                    previous = lum;
                }
                const still = settled().lum;
                let left = 0;
                for (let k = 0; k < still.length; k++) left += Math.abs(still[k] - previous[k]);
                return { mean: mean(differences), worst: Math.max(...differences), left: left / still.length };
            },
        };
    }, settle);

    const lines = [];
    const show = mode => page.evaluate(([mode, settle]) =>
    {
        window.farfall.setCloudDebug(mode);
        for (let i = 0; i < settle; i++) window.farfall.draw();
    }, [mode, settle]);
    const fmt = (v, digits = 3) => (v === undefined || Number.isNaN(v) ? "n/a" : v.toFixed(digits));
    for (const view of views) {
        for (const sun of suns) {
            const posed = await page.evaluate(([name, sun]) => window.farfall.cloudPose(name, { sun }), [view, sun]);
            const name = `${view}-${sun}`;
            await show("off");
            await page.screenshot({ path: join(out, `${name}.png`) });
            for (const mode of debugModes) {
                await show(mode);
                await page.screenshot({ path: join(out, `${name}-${mode}.png`) });
            }
            await show("off");
            let line = `${name.padEnd(15)} sun ${posed.sunAngle.toFixed(1)}° (${posed.sunElevation.toFixed(1)}° above the horizon)`;
            if (!shotsOnly) {
                const measured = await page.evaluate(async ([view, sun, count]) => {
                    const f = window.farfall;
                    const c = window.cloudCheck;
                    const result = { handOver: c.handOver(), silhouette: c.silhouette() };
                    if (view === "tops") result.deck = c.deck();
                    if (sun === "37") {
                        result.on = await c.time(count);
                        f.setClouds(false);
                        result.off = await c.time(count);
                        f.setClouds(true);
                    }
                    if (view === "descent") result.ghosting = c.ghosting();
                    if (["under", "tops", "ground"].includes(view)) result.hovering = c.hovering();
                    return result;
                }, [view, sun, frames]);
                const { handOver, silhouette, deck, on, off, ghosting, hovering } = measured;
                if (on) line += ` · frame ms on ${fmt(on.median, 1)}/${fmt(on.worst, 1)}, off ${fmt(off.median, 1)}/${fmt(off.worst, 1)} (median/worst)`;
                line += ` · hand-over jump ${handOver.columns ? `${fmt(handOver.jump)} (near-far ${fmt(handOver.signed)}) over ${handOver.columns} columns` : "n/a (no edge)"}`;
                const edge = ({ columns, difference }) => (columns ? `${fmt(difference)} over ${columns} columns` : "n/a");
                line += ` · silhouette alpha diff near ${edge(silhouette.near)}, far ${edge(silhouette.far)}`;
                if (deck) line += ` · deck luminance spread ${fmt(deck.spread)} over ${(deck.share * 100).toFixed(0)}% of the view`;
                if (ghosting) line += ` · ghosting at 1.5 km/s: mean frame-to-frame diff ${fmt(ghosting.mean, 4)}, worst ${fmt(ghosting.worst, 4)}, last frame off the settled picture by ${fmt(ghosting.left, 4)}`;
                if (hovering) line += ` · hovering: mean frame-to-frame diff ${fmt(hovering.mean, 4)}, worst ${fmt(hovering.worst, 4)}, last frame off the settled picture by ${fmt(hovering.left, 4)}`;
            }
            console.log(`clouds: ${line}`);
            lines.push(line);
            if (errors.length) throw errors[0];
        }
    }
    console.log(`clouds: screenshots in ${out}`);
    if (!shotsOnly) console.log("clouds: frame times are CPU+GPU per draw in headless software rendering (SwiftShader) at 960x540: only indicative, compare views, not budgets.");
    console.log("clouds: luminance and alpha are linear 0-1; hand-over and silhouette use the first edge in each column.");
} finally {
    await browser.close();
    await server.close();
}
