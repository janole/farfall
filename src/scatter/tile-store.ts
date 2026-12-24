import type { Planet } from "../system.ts";
import type { WorldVec } from "../world.ts";
import { seenFrom } from "./rings.ts";
import type { TileData, TileRequest } from "./tiles.ts";
import { layers, tilesNear } from "./tiles.ts";

// Which scatter tiles are wanted round a place, which are asked for, and which page of the picker's
// store each loaded one has. No three.js, so it also runs in Node.

/** A loaded tile. */
export interface StoredTile {
    /** Its page, or null for one without objects, which only has to be known to be so. */
    page: number | null;
    body: Planet;
    origin: WorldVec;
    count: number;
    /** The frame it came. */
    since: number;
}

/** The tiles round the last surveyed place. */
export interface TileStore {
    /** By key. */
    tiles: ReadonlyMap<string, StoredTile>;
    /** Works out what a place calls for once it is far enough from the last one, and forgets tiles that are now too far away; `at` is from the body's centre, `height` over its ground. */
    survey: (body: Planet, at: WorldVec, height: () => number) => void;
    /** The tiles to ask for now. */
    ask: () => TileRequest[];
    /** Takes a tile that has come; gives the page its objects go in, if any. */
    take: (data: TileData, frame: number) => number | null;
    /** How many tiles are still to come. */
    missing: () => number;
}

/** Tiles asked for at a time: few, as the ground's patches wait for the same worker. */
const inFlight = 4;
/** The tiles wanted are worked out again once the camera has moved this far, in metres. */
const surveyStep = 40;
/** Tiles are kept until they are this much further away than where they are asked for. */
const keepTo = 1.15;

/** Makes a store of a number of pages. */
export function makeTileStore(pageCount: number): TileStore
{
    const tiles = new Map<string, StoredTile>();
    const waiting = new Set<string>();
    /** Came when every page was taken; not asked for again before the next survey. */
    const refused = new Set<string>();
    const freePages = Array.from({ length: pageCount }, (_, n) => pageCount - 1 - n);
    let wanted = new Map<string, TileRequest>();
    let surveyed: { body: Planet; at: WorldVec } | null = null;

    const forget = (key: string, { page }: StoredTile): void =>
    {
        tiles.delete(key);
        if (page === null) {return;}
        freePages.push(page);
        freePages.sort((a, b) => b - a);
    };

    // The tiles within a share of the distance they are seen from, a list per size class, nearest first.
    const near = ({ radius, index, terrain }: Planet, at: WorldVec, height: number, share: number): TileRequest[][] =>
    {
        const away = Math.hypot(at.x, at.y, at.z);
        return layers.flatMap((layer, l) => layer.foundOn(terrain) ? layer.classes.map((_, size) =>
        {
            const seen = seenFrom(layer, size);
            return height < seen ? tilesNear(radius, index, l, size, [at.x / away, at.y / away, at.z / away], Math.sqrt(seen * seen - height * height) * share) : [];
        }) : []);
    };

    return {
        tiles,
        survey: (body, at, height) =>
        {
            if (surveyed?.body === body && Math.hypot(at.x - surveyed.at.x, at.y - surveyed.at.y, at.z - surveyed.at.z) < surveyStep) {return;}
            surveyed = { body, at: { ...at } };
            refused.clear();
            const above = Math.max(0, height());
            // Every size class comes in from near to far at the same time.
            const turns = near(body, at, above, 1).flatMap(list => list.map((tile, n) => ({ tile, turn: n / list.length }))).sort((a, b) => a.turn - b.turn);
            wanted = new Map(turns.map(({ tile }) => [tile.key, tile]));
            const kept = new Set(near(body, at, above, keepTo).flat().map(({ key }) => key));
            for (const [key, tile] of tiles) {if (!kept.has(key)) {forget(key, tile);}}
        },
        ask: () =>
        {
            const asked: TileRequest[] = [];
            for (const [key, tile] of wanted)
            {
                if (waiting.size >= inFlight) {break;}
                if (tiles.has(key) || waiting.has(key) || refused.has(key)) {continue;}
                waiting.add(key);
                asked.push(tile);
            }
            return asked;
        },
        take: ({ key, origin: [x, y, z], count }, frame) =>
        {
            waiting.delete(key);
            // The camera may have left since; then it is asked for again when it is needed.
            if (!surveyed || !wanted.has(key)) {return null;}
            // With every page taken, one that is only kept makes room.
            if (count > 0 && freePages.length === 0)
            {
                for (const [other, tile] of tiles) {if (tile.page !== null && !wanted.has(other)) {forget(other, tile); break;}}
            }
            const page = count > 0 ? freePages.pop() : null;
            if (page === undefined)
            {
                refused.add(key);
                return null;
            }
            tiles.set(key, { page, body: surveyed.body, origin: { x, y, z }, count, since: frame });
            return page;
        },
        missing: () => [...wanted.keys()].filter(key => !tiles.has(key) && !refused.has(key)).length,
    };
}
