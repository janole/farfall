import { features } from "./features.ts";
import type { Ship } from "./flight.ts";
import { referenceBody } from "./flight.ts";
import type { GroundView } from "./hud-map.ts";
import { mapOrigin } from "./hud-map.ts";
import { overlayElement } from "./hud-overlay.ts";
import type { Look } from "./looks.ts";
import { askPicture, askSheet } from "./map/ask.ts";
import { followNose, fromShip, mapReach, mapReady, mapShare, mostMoved, needsPicture } from "./map/ground-map.ts";
import { makeMapView } from "./map/map-view.ts";
import type { GroundInk } from "./map/paint.ts";
import type { MapSheet } from "./map/sheet.ts";
import type { Direction } from "./settlements/habitability.ts";
import type { PlacesView } from "./settlements/places.ts";
import { unit } from "./settlements/sites.ts";
import type { HudSize } from "./stillpine/hud-canvas.ts";
import type { Planet } from "./system.ts";
import { relative } from "./system.ts";

// The ground map on the HUD, the `groundMap` feature: it shows on the full HUD while the ship flies
// low. A worker draws up a sheet of the ground larger than the map (src/map/), another one paints
// its water and roads as a picture, and here the picture is only moved, turned and scaled under the
// ship by a CSS transform inside a round clip, so that a frame draws none of the ground again. The
// clip lies between the canvases of the instruments and sways with them; what stands upright over
// the ground is an instrument (src/hud-map.ts).

/** A painted sheet. */
interface Picture
{
    sheet: MapSheet;
    image: ImageBitmap;
    /** The look it is painted in, how far the map showed the ground for its lines to have their widths, and how many device pixels a HUD unit had. */
    look: Look;
    shown: number;
    sharpness: number;
    /** Its side in pixels, and how long painting it took in the worker, in milliseconds. */
    side: number;
    milliseconds: number;
}

/** What the checks can read of the map in the last frame. */
export interface GroundMapState extends GroundView
{
    /** How long painting the picture shown took in its worker, in milliseconds, and its side in pixels. */
    painted: { milliseconds: number; side: number };
    /** Where a place on the sheet, in metres right and up from its middle, is in the window, in CSS pixels from its top left corner, without the sway. */
    spot: (x: number, y: number) => { x: number; y: number };
}

/** A sheet reaches this many times as far as the map shows, with this many cells along its side for the water. */
const use = { over: 1.6, cells: 128 } as const;
/** The largest side of a picture, in pixels; in very large windows it is a little soft instead. */
const largestSide = 2048;
/** The map stays as it is until something on it has moved this many device pixels or its strength has changed this much, neither of which can be seen. */
const finest = { move: 0.5, share: 0.02 } as const;
/** How quickly the map's reach follows the ship's height, per second. */
const reachRate = 3;

/** Whether the player wants it. */
let wanted = true;

/** Switches the map on or off. */
export function setGroundMap(on: boolean): void
{
    wanted = on;
}

/** Whether the map is switched on. */
export function groundMapOn(): boolean
{
    return wanted;
}

function inkOf(look: Look, { terrain: { kind } }: Planet): GroundInk
{
    const { colours, glow, map: { bold } } = look;
    const water = kind === "volcanic" ? colours.hudLava : kind === "ice" ? colours.hudIce : colours.hudWater;
    return { water, highway: colours.hud, lane: colours.hudInk, edge: colours.hudEdge, glow, bold };
}

function sameSize(a: HudSize, b: HudSize): boolean
{
    return a.width === b.width && a.height === b.height && a.unit === b.unit && a.ratio === b.ratio;
}

/** Whether both name the same settlements in the same order. */
function samePlaces(a: PlacesView | null, b: PlacesView | null): boolean
{
    return a === b || a !== null && b !== null && a.picked.id === b.picked.id && a.others.length === b.others.length && a.others.every(({ id }, i) => id === b.others[i]?.id);
}

/** Whether a map would look the same in another view, with so many device pixels to its radius. */
function looksSame(before: GroundView, now: GroundView, radius: number): boolean
{
    return before.sheet === now.sheet && samePlaces(before.places, now.places)
        && mostMoved(before, now, radius) < finest.move && Math.abs(now.north.turn - before.north.turn) * radius < finest.move
        && Math.abs(now.north.sure - before.north.sure) < finest.share && Math.abs(now.share - before.share) < finest.share;
}

/** Makes the map, whose ground is shown in the page's own element for it. */
export function createGroundMap()
{
    const disc = overlayElement("#hud-ground");
    const canvas = disc.querySelector("canvas");
    const face = canvas?.getContext("bitmaprenderer");
    if (!canvas || !face) {throw new Error("Farfall needs a canvas in #hud-ground.");}

    /** How far the map shows the ground now, in metres; 0 before it has shown any. */
    let shown = 0;
    let way: Direction | null = null;
    let lastNow = 0;
    let look: Look | null = null;
    let sharpness = 1;
    let body: Planet | null = null;
    let picture: Picture | null = null;
    /** Pictures that came since the last frame. */
    let arrived: Picture[] = [];
    let painting = false;
    let last: { view: GroundView; look: Look; size: HudSize; picture: Picture } | null = null;
    /** What the disc's style was last set for. */
    let placed = "";

    const paint = async (sheet: MapSheet, on: Planet): Promise<void> =>
    {
        if (!look) {return;}
        const side = Math.min(largestSide, Math.ceil(2 * look.map.radius * sharpness * sheet.reach / shown));
        const wish = { sheet, look, shown, sharpness, side };
        const { reach, water, highways, lanes } = sheet;
        const pixels = side / (2 * reach) * shown / look.map.radius;
        const answer = await askPicture({ sheet: { reach, water, highways, lanes }, ink: inkOf(look, on), side, unit: pixels });
        arrived.push({ ...wish, ...answer });
    };
    // A sheet counts as there once its picture is, so that both change in the same frame.
    const viewOf = makeMapView(async question =>
    {
        const on = body;
        const answer = await askSheet(question);
        if (on) {await paint(answer.sheet, on);}
        return answer;
    }, use);

    /** Shows the picture that has come for the sheet in use, and has it painted again when it no longer fits. */
    const keepPicture = (sheet: MapSheet, on: Planet): Picture | null =>
    {
        for (const next of arrived)
        {
            if (next.sheet !== sheet)
            {
                next.image.close();
                continue;
            }
            face.transferFromImageBitmap(next.image);
            picture = next;
        }
        arrived = [];
        if (picture?.sheet !== sheet) {return null;}
        if (!painting && (picture.look !== look || picture.sharpness !== sharpness || needsPicture(picture.shown, shown)))
        {
            painting = true;
            void paint(sheet, on).finally(() => { painting = false; });
        }
        return picture;
    };

    const hide = (): null =>
    {
        if (last) {disc.hidden = true;}
        last = null;
        return null;
    };

    /** Places the disc for a window and a look, and turns the ground in it. */
    const place = ({ sheet, x, y, turn, share }: GroundView, { map, colours }: Look, size: HudSize): void =>
    {
        const { radius, tilt, rim, disc: strength, soft } = map;
        const inner = (radius - rim.width / 2) * size.unit;
        const alpha = Math.round(share * 50) / 50;
        const wish = [size.width, size.height, inner, tilt, alpha, colours.hudDisc].join();
        if (!last) {disc.hidden = false;}
        if (wish !== placed)
        {
            placed = wish;
            const [left, top] = mapOrigin(map, size);
            // A mask that hides nothing gives the disc a layer of its own; without one, turning the ground in the round clip costs the browser some 2 ms a frame.
            const mask = soft < 1 ? `radial-gradient(closest-side, #000 ${String(soft * 100)}%, transparent)` : "linear-gradient(#000, #000)";
            Object.assign(disc.style, {
                left: `${String(left * size.unit - inner)}px`, top: `${String(top * size.unit - inner)}px`, width: `${String(2 * inner)}px`, height: `${String(2 * inner)}px`,
                transform: `scaleY(${String(tilt)})`, opacity: String(alpha), maskImage: mask,
                backgroundColor: `color-mix(in srgb, ${colours.hudDisc} ${String(strength * 100)}%, transparent)`,
            });
        }
        // The canvas is as large as the disc and shows the whole sheet.
        const scale = radius * size.unit * sheet.reach / shown / inner;
        const [c, s] = [scale * Math.cos(turn), scale * Math.sin(turn)];
        const [atX, atY] = [x * inner / sheet.reach, -y * inner / sheet.reach];
        canvas.style.transform = `matrix(${[c, -s, s, c].map(v => v.toFixed(5)).join()},${(-c * atX - s * atY).toFixed(2)},${(s * atX - c * atY).toFixed(2)})`;
    };

    return {
        /** Shows the ground below the ship's drawn pose at a height above it, `now` in milliseconds; call it in every frame that shows the map. Returns what there is to show, or null; the same view again while it looks the same. */
        update: (ship: Ship, height: number, places: PlacesView | null, wear: Look, size: HudSize, now: number): GroundView | null =>
        {
            const seconds = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
            lastNow = now;
            body = referenceBody();
            if (!features.groundMap || !wanted || body.terrain.kind === "gas" || !mapReady(height)) {return hide();}
            look = wear;
            sharpness = size.unit * size.ratio;
            shown = last ? shown + (mapReach(height) - shown) * (1 - Math.exp(-reachRate * seconds)) : mapReach(height);

            const at = relative(body, ship.position);
            const { x: qx, y: qy, z: qz, w } = ship.orientation;
            const nose: Direction = [-2 * (qx * qz + w * qy), -2 * (qy * qz - w * qx), 2 * (qx * qx + qy * qy) - 1];
            way = followNose(way, nose, unit(at), seconds);
            const found = viewOf(body, at, way ?? body.terrain.axis, shown);
            const drawn = found && keepPicture(found.sheet, body);
            const share = mapShare(height);
            if (!drawn || share === 0) {return hide();}
            const view: GroundView = { ...found, share, shown, places };
            if (last?.picture === drawn && last.look === wear && sameSize(last.size, size) && looksSame(last.view, view, wear.map.radius * sharpness)) {return last.view;}
            place(view, wear, size);
            last = { view, look: wear, size, picture: drawn };
            return view;
        },
        /** Takes the map away in frames that don't show it. */
        hide: (): void => { hide(); },
        /** For the checks: what the map showed in the last frame, or null. */
        state: (): GroundMapState | null =>
        {
            if (!last) {return null;}
            const { view, look: { map }, size, picture: { side, milliseconds } } = last;
            const [left, top] = mapOrigin(map, size);
            const scale = map.radius / view.shown;
            return {
                ...view,
                painted: { side, milliseconds },
                spot: (x, y) =>
                {
                    const [right, up] = fromShip([x, y], view);
                    return { x: (left + right * scale) * size.unit, y: (top - up * scale * map.tilt) * size.unit };
                },
            };
        },
    };
}
