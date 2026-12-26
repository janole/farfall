import type { HudDrawing, HudPart } from "./hud-part.ts";
import type { HudPen, Look, MapStyle } from "./looks.ts";
import { worded } from "./looks.ts";
import type { SheetPoint } from "./map/frame.ts";
import { onSheet } from "./map/frame.ts";
import type { NameCandidate } from "./map/ground-map.ts";
import { fromShip, pickNames } from "./map/ground-map.ts";
import type { MapView } from "./map/map-view.ts";
import { distanceReading } from "./readings.ts";
import type { PlacesView } from "./settlements/places.ts";
import { unit } from "./settlements/sites.ts";

// The ground map in the HUD's lower right corner, as far as it is an instrument: its rim on the
// backdrop, and over the ground everything that stays upright while the ground turns: the
// settlements with their names, the pad flown to, the ship, north and how far the map reaches. The
// ground itself lies between the two as a picture that is only moved (src/ground-map.ts). How the
// disc looks is in src/looks.ts.

/** How far the disc keeps from the window's right and lower edges: low enough for the lines under the altitude to stay clear of it at the largest size in a small window. */
const margin = { side: 26, bottom: 30 } as const;
/** The room beside the rim for the north mark and an arrow, and below it for the range. */
const beyond = { side: 17, top: 19, bottom: 25 } as const;
/** Marks move in steps of a quarter of a HUD unit, too fine to see. */
const steps = 4;
/** A settlement's mark needs this much room to the rim. */
const markRoom = 8;
/** How far over its mark a name is, and the height it takes. */
const nameLift = 17;
const nameHigh = 17;
/** The room the ship's mark takes to each side of the disc's middle, and how much of it is above and below. */
const shipRoom = { wide: 8, high: 18 } as const;
/** How far in from the rim the north mark goes for an arrow at its place. */
const northAside = 22;
/** The sizes of texts. */
const sizes = { picked: 16, other: 14, north: 18, plate: 15, range: 15 } as const;

/** The ground below the ship, as the map shows it in a frame. */
export interface GroundView extends MapView {
    /** How strongly the map shows, up to 1. */
    share: number;
    /** How far it shows the ground, in metres. */
    shown: number;
    /** The settlements round the ship, or null without names. */
    places: PlacesView | null;
}

/** Where the disc's middle is in a window measured in HUD units. */
export function mapOrigin({ radius, tilt }: MapStyle, { width, height }: { width: number; height: number }): readonly [x: number, y: number]
{
    return [width - radius - margin.side, height - radius * tilt - margin.bottom];
}

/** The disc's rim over a soft shade. */
function rimPart({ map }: Look): HudPart
{
    const { radius, tilt, rim, lit, ring, shade } = map;
    const wide = 1.4 * radius;
    return {
        name: "mapRim",
        create: () =>
        {
            let alpha = 0;
            return {
                origin: size => mapOrigin(map, size),
                box: [-wide, -wide * tilt, wide, wide * tilt],
                read: ({ mode, ground }) =>
                {
                    if (mode !== "full" || !ground) {return undefined;}
                    alpha = Math.round(ground.share * 20) / 20;
                    return String(alpha);
                },
                draw: pen =>
                {
                    if (shade > 0) {pen.shade(0, 0, wide, shade * alpha, tilt);}
                    pen.line(path => { path.ellipse(0, 0, radius, radius * tilt, 0, 0, 2 * Math.PI); }, rim.role, rim.width, { alpha: rim.alpha * alpha });
                    if (ring) {pen.line(path => { path.ellipse(0, 0, radius / 2, radius / 2 * tilt, 0, 0, 2 * Math.PI); }, rim.role, 1, { alpha: 0.35 * alpha });}
                    if (lit > 0) {pen.line(path => { path.ellipse(0, 0, radius, radius * tilt, 0, -Math.PI * 0.72, -Math.PI * 0.28); }, "hud", lit, { alpha, glow: 1 });}
                },
            };
        },
    };
}

/** Where a place is on the disc, right and down from its middle, both as if the disc faced the pilot. */
type Spot = readonly [x: number, y: number];

/** Draws what stands on the ground, and an arrow towards the picked settlement when that lies beyond the rim. Returns the arrow's angle, if there is one, and which settlements are named, given those that were. */
function drawMarks(pen: HudPen, ground: GroundView, named: Set<number>): { named: Set<number>; arrow: number | null }
{
    const { sheet, shown, share: alpha, places } = ground;
    const { radius, tilt } = pen.style().map;
    const spot = (at: SheetPoint): Spot =>
    {
        const [x, y] = fromShip(at, ground);
        return [x * radius / shown, -y * radius / shown];
    };
    const inside = ([x, y]: Spot, room: number): boolean => Math.hypot(x, y) < radius - room;
    const picked = places?.picked ?? null;
    const sites = sheet.sites.flatMap(site =>
    {
        const at = spot([site.x, site.y]);
        return inside(at, markRoom) ? [{ ...site, at }] : [];
    });

    const marks = (chosen: boolean, big: boolean): void =>
    {
        const some = sites.filter(({ id, kind }) => (id === picked?.id) === chosen && (kind === "city" || kind === "town") === big);
        if (some.length === 0) {return;}
        pen.line(path =>
        {
            for (const { kind, at: [x, flat] } of some)
            {
                const y = flat * tilt;
                if (kind === "plant" || kind === "mine" || kind === "geothermal") {path.rect(x - 4, y - 4, 8, 8);}
                else
                {
                    const r = big ? 6 : 3.4;
                    path.moveTo(x + r, y);
                    path.arc(x, y, r, 0, 2 * Math.PI);
                }
            }
        }, chosen ? "hudTarget" : "hudInk", big ? 2.4 : 1.8, { alpha });
    };
    marks(false, false);
    marks(false, true);
    marks(true, false);
    marks(true, true);
    const pad = sheet.pads.find(({ site }) => site === picked?.id);
    const landing = pad && spot([pad.x, pad.y]);
    if (landing && inside(landing, markRoom)) {drawPad(pen, landing[0], landing[1] * tilt, alpha);}

    if (!places || !picked) {return { named, arrow: null };}
    // The settlements the HUD knows, in its order, so that both name the same ones.
    const candidates = [picked, ...places.others].flatMap(({ id }): (NameCandidate & { name: string })[] =>
    {
        const site = sites.find(each => each.id === id);
        if (!site) {return [];}
        const name = worded(pen.style(), site.name);
        return [{ id, kind: site.kind, name, x: site.at[0], y: site.at[1], half: pen.measure(name, id === picked.id ? sizes.picked : sizes.other) / 2 + 4 }];
    });
    const names = pickNames(candidates, picked.id, named, { radius, tilt, high: nameHigh });
    for (const { id, name, x, y, half } of candidates)
    {
        if (!names.has(id)) {continue;}
        const chosen = id === picked.id;
        const most = Math.max(0, radius + beyond.side - half);
        const middle = Math.max(-most, Math.min(most, x));
        const mark = y * tilt;
        // Under its mark where it would cover the ship.
        const covers = Math.abs(middle) < half + shipRoom.wide && mark > nameLift - shipRoom.high + 3 && mark < nameLift + shipRoom.high;
        pen.text(name, middle, covers ? mark + nameLift : mark - nameLift, chosen ? sizes.picked : sizes.other, chosen ? "hudTarget" : "hudInk", { alpha, kept: true });
    }
    const goal = spot(onSheet(sheet.frame, unit(picked.centre)));
    const arrow = inside(goal, markRoom) ? null : Math.atan2(goal[1], goal[0]);
    if (arrow !== null) {drawArrow(pen, arrow, alpha);}
    return { named: names, arrow };
}

/** The landing pad flown to: small corners round a dot. */
function drawPad(pen: HudPen, x: number, y: number, alpha: number): void
{
    pen.line(path =>
    {
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
        {
            path.moveTo(x + sx * 7, y + sy * 3);
            path.lineTo(x + sx * 7, y + sy * 7);
            path.lineTo(x + sx * 3, y + sy * 7);
        }
    }, "hudTarget", 1.8, { alpha });
    pen.fill(path => { path.arc(x, y, 2.4, 0, 2 * Math.PI); }, "hudTarget", alpha);
}

/** An arrow on the rim towards a place beyond it. */
function drawArrow(pen: HudPen, angle: number, alpha: number): void
{
    const { radius, tilt } = pen.style().map;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    pen.fill(path =>
    {
        for (const [i, [out, side]] of ([[9, 0], [-9, -9], [-5, 0], [-9, 9]] as const).entries())
        {
            const [x, y] = [(radius + out) * c - side * s, ((radius + out) * s + side * c) * tilt];
            if (i === 0) {path.moveTo(x, y);}
            else {path.lineTo(x, y);}
        }
        path.closePath();
    }, "hudTarget", alpha);
}

/** The north mark, `turn` clockwise from the far side of the rim; it makes way inwards for an arrow there. */
function drawNorth(pen: HudPen, turn: number, arrow: number | null, alpha: number): void
{
    const { plates, map: { radius, tilt } } = pen.style();
    const apart = arrow === null ? Infinity : radius * Math.acos(Math.min(1, Math.max(-1, Math.sin(turn) * Math.cos(arrow) - Math.cos(turn) * Math.sin(arrow))));
    const from = radius + 1 - northAside * Math.max(0, 1 - apart / (1.5 * northAside));
    const [x, y] = [from * Math.sin(turn), -from * Math.cos(turn) * tilt];
    if (plates) {pen.plate("N", x, y, sizes.plate, "hudInk", { alpha });}
    else {pen.text("N", x, y, sizes.north, "hudInk", { alpha, kept: true });}
}

/** What lies over the ground. */
function marksPart({ map }: Look): HudPart
{
    const { radius, tilt } = map;
    return {
        name: "map",
        create: () =>
        {
            let ground: GroundView | null = null;
            let named = new Set<number>();
            let range = "";
            const box: HudDrawing["box"] = [-radius - beyond.side, -radius * tilt - beyond.top, radius + beyond.side, radius * tilt + beyond.bottom];
            return {
                origin: size => mapOrigin(map, size),
                box,
                read: frame =>
                {
                    ground = frame.mode === "full" ? frame.ground : null;
                    if (!ground)
                    {
                        named = new Set();
                        return undefined;
                    }
                    const { sheet, shown, x, y, turn, north, share, places } = ground;
                    const { value, unit: of } = distanceReading(Math.round(shown / 100) * 100);
                    range = `${value} ${of}`;
                    const fine = [x * radius / shown, y * radius / shown, turn * radius, north.turn * radius, radius * sheet.reach / shown].map(v => Math.round(v * steps));
                    return [range, ...fine, share.toFixed(2), north.sure.toFixed(2), sheet.frame.middle.join(), places?.picked.id, places?.others.length].join("|");
                },
                draw: pen =>
                {
                    if (!ground) {return;}
                    const { share, turn, north } = ground;
                    const marks = drawMarks(pen, ground, named);
                    named = marks.named;
                    pen.fill(path =>
                    {
                        const flat = (1 + tilt) / 2;
                        path.moveTo(0, -11 * flat);
                        path.lineTo(8, 9 * flat);
                        path.lineTo(0, 4.4 * flat);
                        path.lineTo(-8, 9 * flat);
                        path.closePath();
                    }, "hudInk", share);
                    if (north.sure > 0) {drawNorth(pen, north.turn - turn, marks.arrow, share * north.sure);}
                    pen.text(range, 0, radius * tilt + 17, sizes.range, "hudInk", { alpha: share, kept: true });
                },
            };
        },
    };
}

/** The map's parts in a look. */
export function mapParts(look: Look): { backdrop: HudPart[]; parts: HudPart[] }
{
    return { backdrop: [rimPart(look)], parts: [marksPart(look)] };
}
