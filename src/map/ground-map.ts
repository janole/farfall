import type { Direction } from "../settlements/habitability.ts";
import type { SiteKind } from "../settlements/sites.ts";
import { smoothstep } from "../terrain.ts";
import type { SheetPoint } from "./frame.ts";

// What the ground map on the HUD decides, as plain functions: how far it reaches, when it shows,
// which way is up while the nose is straight up or down, when its picture is painted again and
// which settlements are named. No page and no three.js, so it runs in Node.

/** The map reaches this many times the ship's height, within limits in metres. */
const reachPerHeight = 4;
const reaches = { least: 2000, most: 40_000 } as const;
/** Between these heights above the ground the map fades out, and below the last one its first sheet is asked for, in metres. */
const fade = { from: 9000, to: 11_000, ready: 13_000 } as const;

/** How far the map shows the ground from a height above it, in metres. */
export function mapReach(height: number): number
{
    return Math.max(reaches.least, Math.min(reaches.most, reachPerHeight * height));
}

/** How strongly the map shows at a height above the ground, from 0 to 1. */
export function mapShare(height: number): number
{
    return 1 - smoothstep(fade.from, fade.to, height);
}

/** Whether the map should have a sheet at a height above the ground, so that it is there once the map shows. */
export function mapReady(height: number): boolean
{
    return height < fade.ready;
}

/** A picture stretched or shrunk by more than this is painted again, so that its lines keep their widths. */
const mostStretch = 1.15;

/** Whether a picture painted for a map as far as `painted` metres is painted again for one as far as `shown`. */
export function needsPicture(painted: number, shown: number): boolean
{
    return Math.max(painted / shown, shown / painted) > mostStretch;
}

/** How level the nose has to be for the map to turn with it at once, and at all: the share of it that lies along the ground. */
const levelShare = { free: 0.35, held: 0.1 } as const;
/** How quickly the map catches up in between, per second. */
const catchUp = 60;

/** The unit way along the ground that is up on the map, from the one before; the last one stays while the nose is nearly straight up or down, where the least turn would swing it round. Null until the nose was level enough once. */
export function followNose(before: Direction | null, nose: Direction, up: Direction, seconds: number): Direction | null
{
    const level = ([x, y, z]: Direction): { way: Direction; share: number } =>
    {
        const rise = x * up[0] + y * up[1] + z * up[2];
        const [a, b, c] = [x - rise * up[0], y - rise * up[1], z - rise * up[2]];
        const share = Math.hypot(a, b, c);
        return { way: share > 0 ? [a / share, b / share, c / share] : [0, 0, 0], share };
    };
    const { way, share } = level(nose);
    if (share >= levelShare.free || !before && share >= levelShare.held) {return way;}
    if (!before) {return null;}
    const kept = level(before).way;
    const freedom = Math.max(0, (share - levelShare.held) / (levelShare.free - levelShare.held));
    const pull = 1 - Math.exp(-catchUp * freedom * freedom * seconds);
    // Turned about the vertical, so that it also comes round to the opposite way after a loop.
    const side: Direction = [up[1] * kept[2] - up[2] * kept[1], up[2] * kept[0] - up[0] * kept[2], up[0] * kept[1] - up[1] * kept[0]];
    const along = (to: Direction): number => way[0] * to[0] + way[1] * to[1] + way[2] * to[2];
    const angle = pull * Math.atan2(along(side), along(kept));
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    return [kept[0] * c + side[0] * s, kept[1] * c + side[1] * s, kept[2] * c + side[2] * s];
}

/** Where a place on a sheet lies from the ship on a map turned by `turn`, in the sheet's metres right and up. */
export function fromShip([x, y]: SheetPoint, ship: { x: number; y: number; turn: number }): SheetPoint
{
    const [c, s] = [Math.cos(ship.turn), Math.sin(ship.turn)];
    const [dx, dy] = [x - ship.x, y - ship.y];
    return [dx * c - dy * s, dx * s + dy * c];
}

/** What a map shows of its sheet: the ship's place on it in metres and turn, and how far the map reaches. */
export interface MapPose
{
    x: number;
    y: number;
    turn: number;
    shown: number;
}

/** How far anything on a map with a radius has moved between two poses on the same sheet, at most, in the radius's unit. */
export function mostMoved(before: MapPose, now: MapPose, radius: number): number
{
    const along = Math.hypot(now.x - before.x, now.y - before.y) / now.shown;
    return radius * (along + Math.abs(now.turn - before.turn) + Math.abs(before.shown / now.shown - 1));
}

/** A settlement that may be named, with where its mark is from the map's middle, both ways along the ground, and half its name's width. */
export interface NameCandidate {
    id: number;
    kind: SiteKind;
    x: number;
    y: number;
    half: number;
}

/** The disc names have to fit on. */
export interface NameRoom {
    radius: number;
    /** How many times as high as wide the disc is drawn. */
    tilt: number;
    /** The height of a name. */
    high: number;
}

/** At most this many settlements but the picked one are named. */
const mostNames = 3;
/** The kinds that are never named unless picked. */
const unnamed: readonly SiteKind[] = ["farm"];
/** A name that isn't there yet needs this much more room than one that is. */
const newcomer = 1.12;
/** The share of a name's half width that has to fit between its place and the rim. */
const rimShare = 0.8;

/**
 * Picks the settlements to name from those in sight, the bigger kinds first: the picked one always,
 * the others only where no turn of the map brings two names together or one over the rim, so none
 * comes or goes as the map turns. A name stays before others of its kind.
 */
export function pickNames(candidates: readonly NameCandidate[], picked: number | null, before: ReadonlySet<number>, { radius, tilt, high }: NameRoom): Set<number>
{
    const kinds = [...new Set(candidates.filter(({ id }) => id !== picked).map(({ kind }) => kind))];
    const rank = ({ id, kind }: NameCandidate): number => id === picked ? -1 : 2 * kinds.indexOf(kind) + (before.has(id) ? 0 : 1);
    const named: NameCandidate[] = [];
    const reach = ({ x, y }: NameCandidate): number => Math.hypot(x, y);
    // How far the picked one's name may be moved in from the rim.
    const moved = (one: NameCandidate): number => one.id === picked ? Math.max(0, reach(one) + one.half - radius) : 0;
    for (const one of candidates.map((each, n) => ({ each, n })).sort((a, b) => rank(a.each) - rank(b.each) || a.n - b.n).map(({ each }) => each))
    {
        const spare = before.has(one.id) ? 1 : newcomer;
        const fits = reach(one) + rimShare * one.half * spare < radius
            && named.every(other => Math.hypot(one.x - other.x, one.y - other.y) > spare * (Math.hypot(one.half + other.half, high / tilt) + moved(other)));
        const others = named.length - (named[0]?.id === picked ? 1 : 0);
        if (one.id === picked || !unnamed.includes(one.kind) && others < mostNames && fits) {named.push(one);}
    }
    return new Set(named.map(({ id }) => id));
}
