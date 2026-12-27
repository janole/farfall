import type { CloudDebug } from "../cloud-layer.ts";
import type { CloudPoseName, CloudSun } from "../cloud-poses.ts";
import type { CheckRun, Game } from "./check.ts";
import type { Picture } from "./picture.ts";
import { acrossEdges, difference, mean, readPicture } from "./picture.ts";

// Poses each fixed cloud view at the start sun (37°) and at sunset and reports, per view:
//
// - the frame time until the GPU is done, with the clouds on and off;
// - hand-over: the luminance jump where the near march fades into the painted far clouds (30 to
//   50 km), a few pixels either side of the first place in each column where the two give as much of
//   a pixel's alpha, mean |near - far| and the signed mean;
// - silhouette: the clouds' alpha a pixel either side of the edge between sky and ground in each
//   column, mean |sky - ground|, apart for edges whose clouds on both sides come from the near march
//   (in front of the edge, should agree) and from the painting (the limb, where the layer may be
//   thinner than a pixel, so part of the difference is real);
// - deck (`tops`): the standard deviation of the luminance of the opaque deck;
// - ghosting (`descent`, flying level at 1.5 km/s) and hovering (`under`, `tops`, `ground`, with only
//   the clock running): the mean luminance difference from frame to frame over 60 frames, and how far
//   the last one is from the settled picture at the same place.
//
// Luminance and alpha are linear, 0 to 1. The clouds build up over a few frames and start again when
// the view or the pose changes, so every still picture is taken after `settleDraws`. No measure
// fails the check: it fails on page errors and on ground that never finishes loading.

/** Draws before a picture counts: two rounds of the four-frame march after the history is full. */
const settleDraws = 16;
/** Frames timed with the clouds on and off, after a few that don't count. */
const timedFrames = 15;
const untimedFrames = 3;
/** Frames a moving view is watched for. */
const movingFrames = 60;
const suns: readonly CloudSun[] = ["37", "sunset"];

/** Measures every fixed cloud view. */
export async function checkClouds(run: CheckRun): Promise<void>
{
    const { game } = run;
    const views = game.cloudViews;
    try
    {
        for (const [i, view] of views.entries())
        {
            for (const sun of suns)
            {
                run.doing(`${view} at sun ${sun}, view ${String(i + 1)} of ${String(views.length)}`);
                const { sunElevation } = await game.cloudPose(view, { sun, between: run.next });
                if (game.planet().waiting > 0) {throw new Error(`the ground never finished loading at ${view}`);}
                const measured = await measure(run, view, sun);
                run.report([`${view} ${sun}, sun ${sunElevation.toFixed(1)}° up`, ...measured].join(" · "));
            }
        }
    }
    finally
    {
        game.setCloudDebug("off");
        game.setClouds(true);
    }
}

async function measure(run: CheckRun, view: CloudPoseName, sun: CloudSun): Promise<string[]>
{
    const lines: string[] = [];
    if (sun === "37") {lines.push(await timing(run));}
    const split = await settled(run, "handover");
    lines.push(await handOver(run, split), await silhouette(run, split));
    if (view === "tops") {lines.push(await deck(run));}
    if (view === "descent") {lines.push(`ghosting at 1.5 km/s: ${await moving(run, levelFlight(run.game))}`);}
    if (view === "under" || view === "tops" || view === "ground") {lines.push(`hovering: ${await moving(run, () => undefined)}`);}
    return lines;
}

/** A cloud debug view, or the normal picture, once its history has settled. */
async function settled({ game, next }: CheckRun, view: CloudDebug): Promise<Picture>
{
    game.setCloudDebug(view);
    for (let i = 1; i < settleDraws; i++)
    {
        game.draw();
        await next();
    }
    return grab(game);
}

// Drawn and read in the same task, before the browser clears the canvas.
function grab(game: Game): Picture
{
    game.draw();
    return readPicture(game.canvas);
}

async function timing({ game, next }: CheckRun): Promise<string>
{
    game.setCloudDebug("off");
    const time = async (): Promise<string> =>
    {
        const times: number[] = [];
        for (let i = -untimedFrames; i < timedFrames; i++)
        {
            const start = performance.now();
            game.draw();
            await game.finish();
            if (i >= 0) {times.push(performance.now() - start);}
            await next();
        }
        times.sort((a, b) => a - b);
        return `${(times[Math.floor(times.length / 2)] ?? 0).toFixed(1)}/${(times.at(-1) ?? 0).toFixed(1)}`;
    };
    const on = await time();
    game.setClouds(false);
    const off = await time();
    game.setClouds(true);
    return `frame ms on ${on}, off ${off} (median/worst)`;
}

async function handOver(run: CheckRun, { red, blue }: Picture): Promise<string>
{
    const { luminance, height, width } = await settled(run, "nodither");
    // First: the near march gives most of a cloudy pixel's alpha; second: the painting.
    const pairs = acrossEdges({ width, height }, Math.max(2, Math.round(height / 135)), i =>
    {
        const [near = 0, far = 0] = [red[i], blue[i]];
        if (near + far < 0.3) {return null;}
        return near > far ? "first" : "second";
    });
    if (pairs.length === 0) {return "hand-over n/a (no edge)";}
    const jumps = pairs.map(([near, far]) => (luminance[near] ?? 0) - (luminance[far] ?? 0));
    return `hand-over jump ${mean(jumps.map(Math.abs)).toFixed(3)} (near-far ${mean(jumps).toFixed(3)}) over ${String(pairs.length)} columns`;
}

async function silhouette(run: CheckRun, split: Picture): Promise<string>
{
    const { width, height, red: sky, green: ground, blue: alpha } = await settled(run, "skyground");
    const pairs = acrossEdges({ width, height }, 1, i =>
    {
        const [above = 0, below = 0] = [sky[i], ground[i]];
        if (Math.max(above, below) < 1e-4) {return null;}
        return above > below ? "first" : "second";
    });
    const source = (i: number): "near" | "far" | null =>
    {
        const [near = 0, far = 0] = [split.red[i], split.blue[i]];
        if (near + far < 0.05) {return null;}
        return near > far ? "near" : "far";
    };
    const part = (name: "near" | "far"): string =>
    {
        const steps = pairs.filter(([a, b]) => Math.max(alpha[a] ?? 0, alpha[b] ?? 0) > 0.05 && source(a) === name && source(b) === name)
            .map(([a, b]) => Math.abs((alpha[a] ?? 0) - (alpha[b] ?? 0)));
        return `${name} ${steps.length > 0 ? `${mean(steps).toFixed(3)} over ${String(steps.length)} columns` : "n/a"}`;
    };
    return `silhouette alpha diff ${part("near")}, ${part("far")}`;
}

async function deck(run: CheckRun): Promise<string>
{
    const { luminance } = await settled(run, "nodither");
    const { red: alpha } = await settled(run, "alpha");
    const opaque = luminance.filter((_, i) => (alpha[i] ?? 0) > 0.9);
    const average = mean(opaque);
    const spread = Math.sqrt(mean(opaque.map(v => (v - average) ** 2)));
    return `deck luminance spread ${spread.toFixed(3)} over ${(opaque.length / luminance.length * 100).toFixed(0)}% of the view`;
}

/** Moves the ship on by a frame of level flight at 1.5 km/s along the view's heading, from where it is now. */
function levelFlight(game: Game): (frame: number) => void
{
    const { position: p, orientation, velocity } = game.ship();
    const centre = game.bodies.find(({ name }) => name === "Home")?.centre ?? p;
    const forward = velocity.clone().set(0, 0, -1).applyQuaternion(orientation);
    const up = velocity.clone().set(p.x - centre.x, p.y - centre.y, p.z - centre.z).normalize();
    const { x, y, z } = forward.projectOnPlane(up).normalize().multiplyScalar(1500 / 60);
    return i => { game.poseShip({ position: { x: p.x + x * i, y: p.y + y * i, z: p.z + z * i } }); };
}

async function moving(run: CheckRun, move: (frame: number) => void): Promise<string>
{
    const { game, next } = run;
    await settled(run, "off");
    const steps: number[] = [];
    const start = game.time();
    let previous: Float32Array | null = null;
    for (let i = 0; i <= movingFrames; i++)
    {
        game.setClock({ play: start + i / 60 });
        move(i);
        const { luminance } = grab(game);
        if (previous) {steps.push(difference(luminance, previous));}
        previous = luminance;
        await next();
    }
    const { luminance } = await settled(run, "off");
    const left = previous ? difference(luminance, previous) : 0;
    return `mean frame-to-frame diff ${mean(steps).toFixed(4)}, worst ${Math.max(...steps).toFixed(4)}, last frame off the settled picture by ${left.toFixed(4)}`;
}
