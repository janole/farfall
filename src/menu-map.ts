import { deliveries } from "./deliveries.ts";
import { features } from "./features.ts";
import type { Ship } from "./flight.ts";
import { heightAboveGround, referenceBody } from "./flight.ts";
import type { HudPen, Look } from "./looks.ts";
import { worded } from "./looks.ts";
import { askSheet } from "./map/ask.ts";
import { onSheet, turnOn } from "./map/frame.ts";
import { followNose } from "./map/ground-map.ts";
import type { StepPicture } from "./map/map-pictures.ts";
import { makeMapPictures } from "./map/map-pictures.ts";
import { isBig, traceShip, traceSite } from "./map/marks.ts";
import type { Box, NamedMark } from "./map/menu-map.ts";
import { makeWheelSteps, menuMapShows, menuReaches, openingStep, placeNames, scaleLength } from "./map/menu-map.ts";
import type { PictureAnswer } from "./map/paint-worker.ts";
import { paintSheet } from "./map/picture.ts";
import type { SheetSite } from "./map/sheet.ts";
import { distanceReading } from "./readings.ts";
import type { Direction } from "./settlements/habitability.ts";
import { isWorks, unit } from "./settlements/sites.ts";
import { createPen } from "./stillpine/hud-pen.ts";
import type { MenuEntry } from "./stillpine/menu.ts";
import { button, element } from "./stillpine/menu-rows.ts";
import type { Planet } from "./system.ts";
import { relative } from "./system.ts";

// The Map page of the pause menu, the `menuMap` feature: the land round the ship, north up, as a
// round map like the one on the HUD, zoomed in steps. The ground comes as pictures from the maps'
// workers (src/map/map-pictures.ts); the settlements, their names and the ship are drawn over it.
// The ship stands still behind the menu, so nothing runs here but on a zoom, an answer, a new size
// or another look, and leaving the page lets go of everything. Lengths are in the menu's unit
// (menu.css).

/** What the checks can read of the map. */
export interface MenuMapState {
    /** How far it shows the ground, in metres, and the reach of the picture it shows. */
    reach: number;
    pictured: number;
    /** Whether a better picture is on its way. */
    waiting: boolean;
    sites: readonly SheetSite[];
    /** The ids of the settlements named. */
    named: readonly number[];
    /** Where a place on the sheet, in metres right and up from the ship, is in the window, in CSS pixels. */
    spot: (x: number, y: number) => { x: number; y: number };
}

/** What a picture's painting depends on. */
interface Dress {
    key: string;
    look: Look;
    radius: number;
    unit: number;
}

/** The map while it is open. */
interface Session {
    body: Planet;
    at: Direction;
    /** The unit way of the ship's nose along the ground, or null while it points nearly straight up or down. */
    way: Direction | null;
    steps: number[];
    step: number;
    pictures: ReturnType<typeof makeMapPictures<Dress, PictureAnswer>>;
    named: readonly number[];
}

/** The menu's text size in its unit, which tells the unit's length on this page. */
const textSize = 15;
/** The room round the rim, and a mark's to it. */
const margin = 13;
const markRoom = 7;
/** Maps that reach further than this, in metres, have only the bigger places (src/map/sheet.ts), and roads thinner by this much, as there are many. */
const wide = { from: 70_000, thin: 0.7 } as const;
/** From which share of the radius on the ground fades towards the rim in looks whose ground map does. */
const softFrom = 0.95;
const sizes = { big: 15, small: 12.5, pole: 13, north: 18 } as const;
/** How far a delivered place's mark reaches, and the radius of a farm's or hamlet's on a map with many. */
const markSizes = { delivered: 8, big: 7, small: 4.5 } as const;
const maxRatio = 2;

/** The legend's marks, drawn as on the map. */
const legend = [
    ["big", "City or town", "<circle cx=\"10\" cy=\"10\" r=\"6\" class=\"ring\" stroke-width=\"2.4\"/>"],
    ["small", "Smaller place", "<circle cx=\"10\" cy=\"10\" r=\"3.4\" class=\"ring\" stroke-width=\"1.8\"/>"],
    ["works", "Plant or mine", "<path d=\"M6 6h8v8H6z\" class=\"ring\" stroke-width=\"1.8\"/>"],
    ["delivered", "Delivered to", "<circle cx=\"10\" cy=\"10\" r=\"8\" class=\"full\"/><path d=\"M6 10.4l2.8 2.8 5-6\" class=\"tick\"/>"],
] as const;
type LegendKey = typeof legend[number][0];

function kindOf({ kind }: SheetSite): LegendKey
{
    return isBig(kind) ? "big" : isWorks(kind) ? "works" : "small";
}

function lengthText(metres: number): string
{
    const { value, unit: of } = metres >= 1000 ? { value: String(Math.round(metres / 1000)), unit: "km" } : distanceReading(metres);
    return `${value} ${of}`;
}

/** How many of the places shown are delivered to; of how many only where all of them show. */
function countText(done: number, all: number, reach: number): string
{
    if (all === 0) {return "Nobody lives here.";}
    if (done === 0) {return "No deliveries here yet.";}
    return `Delivered to ${String(done)}${reach > wide.from ? "" : ` of ${String(all)}`} place${done === 1 && reach > wide.from ? "" : "s"} here.`;
}

/** Draws the places that are delivered to: full discs with a tick, so that they also differ in shape. */
function drawDelivered(pen: HudPen, x: number, y: number): void
{
    pen.fill(path => { path.arc(x, y, markSizes.delivered, 0, 2 * Math.PI); }, "hud");
    pen.line(path =>
    {
        path.moveTo(x - 4, y + 0.4);
        path.lineTo(x - 1.2, y + 3.2);
        path.lineTo(x + 3.8, y - 2.8);
    }, "hudEdge", 2.2, { edge: 0 });
}

/** Makes the map's entry in the menu, for the drawn pose of the ship and the look it is to wear. */
export function createMenuMap(ship: () => Ship, look: () => Look)
{
    const canvas = element("canvas");
    canvas.role = "img";
    const context = canvas.getContext("2d");
    if (!context) {throw new Error("Farfall needs a 2D canvas for the menu's map.");}
    const pen: HudPen = createPen(context, look());
    const waiting = element("p", "waiting");
    waiting.role = "status";
    const ground = element("div", "ground", [canvas, waiting]);
    const bodyName = element("p", "status");
    const reachText = element("strong");
    const ruler = element("span", "ruler");
    const rulerText = element("span");
    const zoomOut = button("−");
    const zoomIn = button("+");
    zoomOut.ariaLabel = "Zoom out";
    zoomIn.ariaLabel = "Zoom in";
    const count = element("p", "count");
    const keys = legend.map(([key, title, shape]) =>
    {
        const line = element("li");
        line.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true">${shape}</svg>`;
        line.append(title);
        return { key, line };
    });
    const panel = element("div", "map", [
        element("header", "", [element("h2", "", ["Map"]), bodyName]),
        element("div", "sides", [
            ground,
            element("div", "legend", [
                element("p", "", [reachText, " around the ship"]),
                element("p", "scale", [ruler, rulerText]),
                element("div", "row zoom", [element("div", "choices", [zoomOut, zoomIn])]),
                element("ul", "", keys.map(({ line }) => line)),
                count,
            ]),
        ]),
    ]);

    let session: Session | null = null;

    /** The map's middle and radius on the canvas in the menu's unit, the length of that in CSS pixels and the device pixels in one of those. */
    const measure = (): { x: number; y: number; radius: number; css: number; ratio: number } =>
    {
        const css = Number.parseFloat(getComputedStyle(canvas).fontSize) / textSize;
        const [x, y] = [canvas.clientWidth / css / 2, canvas.clientHeight / css / 2];
        return { x, y, radius: Math.max(1, Math.min(x, y) - margin), css, ratio: Math.min(devicePixelRatio, maxRatio) };
    };

    /** The settlements on the map, in its unit from its middle. */
    const marksOf = ({ sheet }: StepPicture<PictureAnswer>, reach: number, radius: number, wear: Look): (NamedMark & { site: SheetSite; name: string; size: number })[] =>
    {
        const done = new Set(deliveries().map(({ site }) => site));
        const scale = radius / reach;
        return sheet.sites.flatMap(site =>
        {
            const [x, y] = [site.x * scale, -site.y * scale];
            if (Math.hypot(x, y) > radius - markRoom) {return [];}
            const { id, kind } = site;
            const delivered = done.has(id);
            const size = isBig(kind) ? sizes.big : sizes.small;
            const name = worded(wear, site.name);
            return [{ site, name, size, id, kind, delivered, x, y, half: pen.measure(name, size) / 2, high: size * 0.6, mark: delivered ? markSizes.delivered : isBig(kind) ? markSizes.big : markSizes.small }];
        });
    };

    const drawGround = (picture: StepPicture<PictureAnswer>, reach: number, radius: number, { colours, map }: Look): void =>
    {
        const half = radius * picture.sheet.reach / reach;
        context.save();
        context.beginPath();
        context.arc(0, 0, radius, 0, 2 * Math.PI);
        context.clip();
        context.globalAlpha = 1;
        context.drawImage(picture.image.image, -half, -half, 2 * half, 2 * half);
        if (map.soft < 1)
        {
            const fade = context.createRadialGradient(0, 0, radius * softFrom, 0, 0, radius);
            fade.addColorStop(0, "#000");
            fade.addColorStop(1, "#0000");
            context.globalCompositeOperation = "destination-in";
            context.fillStyle = fade;
            context.fillRect(-radius, -radius, 2 * radius, 2 * radius);
        }
        // Under the ground, so that the fade leaves it whole.
        context.globalCompositeOperation = "destination-over";
        context.globalAlpha = map.disc;
        context.fillStyle = colours.hudDisc;
        context.fillRect(-radius, -radius, 2 * radius, 2 * radius);
        context.restore();
    };

    const drawRim = (radius: number, { map: { rim, lit, ring } }: Look): void =>
    {
        pen.line(path => { path.arc(0, 0, radius, 0, 2 * Math.PI); }, rim.role, rim.width, { alpha: rim.alpha });
        if (ring) {pen.line(path => { path.arc(0, 0, radius / 2, 0, 2 * Math.PI); }, rim.role, 1, { alpha: 0.35 });}
        if (lit > 0) {pen.line(path => { path.arc(0, 0, radius, -Math.PI * 0.72, -Math.PI * 0.28); }, "hud", lit, { glow: 1 });}
    };

    /** North on the rim, or the pole itself where the map shows it, as beyond it up is no longer north. */
    const drawNorth = ({ body }: Session, picture: StepPicture<PictureAnswer>, reach: number, radius: number, wear: Look): Box =>
    {
        const [x, y] = onSheet(picture.sheet.frame, body.terrain.axis);
        if (Math.hypot(x, y) < reach)
        {
            const [px, py] = [x * radius / reach, -y * radius / reach];
            pen.line(path =>
            {
                path.moveTo(px - 5, py);
                path.lineTo(px + 5, py);
                path.moveTo(px, py - 5);
                path.lineTo(px, py + 5);
            }, "hudInk", 1.8);
            const title = worded(wear, "North pole");
            pen.text(title, px, py + 18, sizes.pole, "hudInk");
            return [px, py + 10, pen.measure(title, sizes.pole) / 2 + 3, 16];
        }
        if (wear.plates) {pen.plate("N", 0, -radius, textSize, "hudInk");}
        else {pen.text("N", 0, -radius, sizes.north, "hudInk");}
        return [0, -radius, 12, 12];
    };

    const drawShip = ({ at, way }: Session, { sheet: { frame } }: StepPicture<PictureAnswer>): void =>
    {
        if (way) {pen.turned(0, 0, turnOn(frame, at, way), () => { pen.fill(path => { traceShip(path); }, "hudBright"); });}
        else {pen.fill(path => { path.arc(0, 0, 6, 0, 2 * Math.PI); }, "hudBright");}
    };

    const drawMarks = (marks: ReturnType<typeof marksOf>, radius: number, kept: Box): number[] =>
    {
        for (const big of [false, true])
        {
            const some = marks.filter(({ kind, delivered }) => isBig(kind) === big && !delivered);
            if (some.length > 0) {pen.line(path => { for (const { kind, x, y } of some) {traceSite(path, kind, x, y);} }, "hudInk", big ? 2.4 : 1.8, { alpha: big ? 1 : 0.8 });}
        }
        for (const { delivered, x, y } of marks) {if (delivered) {drawDelivered(pen, x, y);}}
        const names = placeNames(marks, radius, [kept]);
        for (const { id, name, size } of marks)
        {
            const spot = names.get(id);
            if (spot) {pen.text(name, spot.x, spot.y, size, "hudInk");}
        }
        return [...names.keys()];
    };

    /** Writes what stands beside the map. */
    const writeLegend = ({ body, steps, step, named }: Session, reach: number, radius: number, marks: ReturnType<typeof marksOf> | null): void =>
    {
        const length = scaleLength(reach);
        bodyName.textContent = body.name;
        reachText.textContent = lengthText(reach);
        rulerText.textContent = lengthText(length);
        ruler.style.setProperty("--long", String(radius * length / reach));
        zoomOut.ariaDisabled = String(step === steps.length - 1);
        zoomIn.ariaDisabled = String(step === 0);
        const done = marks?.filter(({ delivered }) => delivered).length ?? 0;
        const there = new Set<LegendKey>(marks?.map(({ site, delivered }) => delivered ? "delivered" : kindOf(site)));
        for (const { key, line } of keys) {line.hidden = !there.has(key);}
        count.textContent = marks ? countText(done, marks.length, reach) : "";
        const names = marks?.filter(({ id }) => named.includes(id)).map(({ name, delivered }) => delivered ? `${name} (delivered to)` : name) ?? [];
        canvas.ariaLabel = `Map of ${body.name}, ${lengthText(reach)} around the ship, north up${names.length > 0 ? `, with ${names.join(", ")}` : ""}`;
    };

    const draw = (): void =>
    {
        if (!session) {return;}
        const { x, y, radius, css, ratio } = measure();
        const wear = look();
        const reach = session.steps[session.step] ?? 0;
        const scale = css * ratio;
        const thin = reach > wide.from ? wide.thin : 1;
        session.pictures.want(reach, { key: `${wear.name} ${(radius * scale).toFixed(1)}`, look: wear, radius: radius * scale, unit: scale * thin });
        const picture = session.pictures.shown();

        canvas.width = Math.round(canvas.clientWidth * ratio);
        canvas.height = Math.round(canvas.clientHeight * ratio);
        pen.restyle(wear);
        pen.place(x * scale, y * scale, scale, css);
        let marks: ReturnType<typeof marksOf> | null = null;
        if (picture)
        {
            drawGround(picture, reach, radius, wear);
            drawRim(radius, wear);
            marks = marksOf(picture, reach, radius, wear);
            session.named = drawMarks(marks, radius, drawNorth(session, picture, reach, radius, wear));
            drawShip(session, picture);
        }
        else {drawRim(radius, wear);}
        ground.classList.toggle("empty", !picture);
        const words = !picture || picture.waiting ? "Drawing the map…" : "";
        if (waiting.textContent !== words) {waiting.textContent = words;}
        writeLegend(session, reach, radius, marks);
    };

    const open = (): Session =>
    {
        const body = referenceBody();
        const { position, orientation: { x, y, z, w } } = ship();
        const place = relative(body, position);
        const at = unit(place);
        const steps = menuReaches(body.radius);
        const always = deliveries().filter(delivery => delivery.body === body.name).map(({ site }) => site);
        return {
            body, at, steps,
            way: followNose(null, [-2 * (x * z + w * y), -2 * (y * z - w * x), 2 * (x * x + y * y) - 1], at, 0),
            step: openingStep(steps),
            named: [],
            pictures: makeMapPictures<Dress, PictureAnswer>({
                sheet: async reach => (await askSheet({ body: body.index, at: place, reach, cells: 256, always })).sheet,
                paint: (sheet, { look: wear, radius, unit: width }) => paintSheet(sheet, body, wear, { radius, shown: sheet.reach, unit: width }),
                drop: ({ image }) => { image.close(); },
                changed: draw,
            }),
        };
    };

    /** Goes a step further out or closer in; there is none past the ends. */
    const zoom = (by: number): void =>
    {
        if (!session) {return;}
        const step = Math.max(0, Math.min(session.steps.length - 1, session.step + by));
        if (step === session.step) {return;}
        session.step = step;
        draw();
    };
    zoomOut.addEventListener("click", () => { zoom(1); });
    zoomIn.addEventListener("click", () => { zoom(-1); });
    const wheelSteps = makeWheelSteps();
    ground.addEventListener("wheel", event =>
    {
        event.preventDefault();
        const lines = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 30;
        zoom(wheelSteps(event.deltaY * lines, event.timeStamp));
    }, { passive: false });
    new ResizeObserver(draw).observe(ground);

    const entry: MenuEntry = {
        id: "map",
        title: "Map",
        panel,
        there: () =>
        {
            const { terrain: { kind }, radius } = referenceBody();
            return features.menuMap && menuMapShows(kind, heightAboveGround(ship().position) / radius);
        },
        show: () =>
        {
            session ??= open();
            draw();
        },
        away: () =>
        {
            session?.pictures.close();
            session = null;
            // The canvas' memory goes with its size.
            canvas.width = canvas.height = 0;
        },
        key: ({ key, repeat }) =>
        {
            const by = { "+": -1, "=": -1, "-": 1 }[key];
            // Held keys don't run through all steps, and the Enter that opened the page doesn't go on to press its first button.
            if (repeat) {return by !== undefined || key === "Enter";}
            if (by === undefined) {return false;}
            zoom(by);
            return true;
        },
    };
    return {
        entry,
        /** Draws it again if it is open, after the look has changed. */
        refresh: draw,
        /** For the checks: what it shows. */
        state: (): MenuMapState | null =>
        {
            const picture = session?.pictures.shown();
            if (!session || !picture) {return null;}
            const { x, y, radius, css } = measure();
            const { left, top } = canvas.getBoundingClientRect();
            const reach = session.steps[session.step] ?? 0;
            const { sheet, waiting: more } = picture;
            return {
                reach, pictured: sheet.reach, waiting: more, sites: sheet.sites, named: session.named,
                spot: (right, up) => ({ x: left + (x + right * radius / reach) * css, y: top + (y - up * radius / reach) * css }),
            };
        },
    };
}
