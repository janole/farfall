import { features } from "../features.ts";
import type { FighterKind } from "../routes.ts";
import { hashCell } from "../settlements/sites.ts";
import type { Planet } from "../system.ts";
import { centreDistance, home, moon, planets, relative, surfaceDistance } from "../system.ts";
import { random } from "../terrain.ts";
import type { WorldVec } from "../world.ts";
import type { Skill } from "./pilot.ts";

// Where there are fights and who is in them, the same on every visit: a group waits beside the place
// a jump to a planet arrives at, one in low orbit over its pole, and more are scattered over the low
// orbits, found cell by cell from the planet's seed, so nothing far away needs working out. Only the
// sky over Home where the game begins is peaceful. How many there are and how good depends on the
// planet. No drawing, so it runs in Node.

/** One ship of a group: pirate or patrol by its kind. */
export interface Crew {
    kind: FighterKind;
    skill: Skill;
}

/** A group and the place it circles. */
export interface Encounter {
    /** Tells it from every other. */
    id: string;
    position: WorldVec;
    crews: readonly Crew[];
    /** What its pilots' choices come from. */
    seed: number;
}

const crew = (kind: FighterKind, skill: Skill): Crew => ({ kind, skill });
const [wasp, raider] = [crew("Wasp", "rookie"), crew("Raider", "rookie")];
const [keenWasp, keenRaider, brute, patrol] = [crew("Wasp", "seasoned"), crew("Raider", "seasoned"), crew("Brute", "seasoned"), crew("Patrol", "seasoned")];
const [raiderAce, patrolAce] = [crew("Raider", "ace"), crew("Patrol", "ace")];

/** Three rookies against the player alone. */
const threeRookies = [wasp, wasp, raider];
/** Two pirates against the player and a patrol. */
const twoAndTwo = [keenRaider, wasp, patrol];

/** The groups to meet by how dangerous a planet is. */
const groups: readonly (readonly (readonly Crew[])[])[] = [
    [[wasp, wasp], [raider, wasp], threeRookies, twoAndTwo],
    [[keenRaider, keenWasp], [keenRaider, wasp, wasp], [brute, wasp, patrol], [keenRaider, keenRaider, wasp, patrol]],
    [[raiderAce, keenWasp, keenWasp], [brute, keenRaider, keenWasp, patrol], [brute, keenWasp, keenWasp], [raiderAce, keenRaider, keenWasp, keenWasp, patrolAce, patrol]],
];

/** How dangerous each planet is, as an index into the groups; 1 for any not named. */
const dangers: Readonly<Record<string, number>> = { "Home": 0, "Moon": 0, "Lava": 2, "Inner Moon": 2, "Outer Moon": 2, "Giant": 2 };

/** Where a jump to a planet arrives, in radii above the pole, and the low orbit jump's height in metres. */
const arrival = 10 / 3;
const lowOrbit = 100_000;
/** How far a waiting group is from there: ahead of the nose, which points down, and to the side, in metres. */
const beside = { ahead: 8000, side: 4500 };
/** The scattered groups: how large a cell is, the share of cells with one, more with the danger, and the heights they keep to, in metres. */
const scattered = { cell: 90_000, share: 0.16, more: 0.07, lowest: 45_000, highest: 300_000 };

function danger(body: Planet): number
{
    return dangers[body.name] ?? 1;
}

function makeEncounter(body: Planet, name: string, seed: number, from: WorldVec, crews?: readonly Crew[]): Encounter
{
    const choices = groups[danger(body)] ?? [];
    const { x, y, z } = body.position;
    return {
        id: `${body.name} ${name}`,
        position: { x: x + from.x, y: y + from.y, z: z + from.z },
        crews: crews ?? choices[Math.floor(random(seed)() * choices.length)] ?? threeRookies,
        seed,
    };
}

function placed(): Encounter[]
{
    const found: Encounter[] = [];
    for (const body of planets)
    {
        const [first, second] = hashCell(body.terrain.perm[0] ?? 0, body.index);
        const { ahead, side } = beside;
        if (body !== home) {found.push(makeEncounter(body, "arrival", first, { x: side, y: body.radius * (1 + arrival) - ahead, z: 0 }, body === moon ? threeRookies : undefined));}
        found.push(makeEncounter(body, "orbit", second, { x: -side, y: body.radius + lowOrbit - ahead, z: 0 }, body === home ? twoAndTwo : undefined));
    }
    return found;
}

const fixed = features.opponents ? placed() : [];

/** The scattered group of a cell round a planet, if it holds one. */
function inCell(body: Planet, i: number, j: number, k: number): Encounter | null
{
    const [first, second] = hashCell(body.terrain.perm[1] ?? 0, body.index, i, j, k);
    const dice = random(first);
    if (dice() > scattered.share + scattered.more * danger(body)) {return null;}
    const { cell } = scattered;
    const place = { x: (i + 0.2 + 0.6 * dice()) * cell, y: (j + 0.2 + 0.6 * dice()) * cell, z: (k + 0.2 + 0.6 * dice()) * cell };
    const height = Math.hypot(place.x, place.y, place.z) - body.radius;
    if (height < scattered.lowest || height > scattered.highest) {return null;}
    return makeEncounter(body, [i, j, k].join(" "), second, place);
}

function gap(a: WorldVec, b: WorldVec): number
{
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** The groups within a distance of a world position, the nearest first. */
export function encountersNear(position: WorldVec, distance: number): Encounter[]
{
    const found = fixed.filter(encounter => gap(encounter.position, position) < distance);
    for (const body of planets)
    {
        const height = surfaceDistance(body, position);
        if (height < scattered.lowest - distance || height > scattered.highest + distance || centreDistance(body, position) === 0) {continue;}
        const { x, y, z } = relative(body, position);
        const [low, high] = [-distance, distance].map(way => [x, y, z].map(value => Math.floor((value + way) / scattered.cell))) as [number[], number[]];
        for (let i = low[0] ?? 0; i <= (high[0] ?? -1); i++)
        {
            for (let j = low[1] ?? 0; j <= (high[1] ?? -1); j++)
            {
                for (let k = low[2] ?? 0; k <= (high[2] ?? -1); k++)
                {
                    const encounter = inCell(body, i, j, k);
                    if (encounter && gap(encounter.position, position) < distance) {found.push(encounter);}
                }
            }
        }
    }
    return found.sort((a, b) => gap(a.position, position) - gap(b.position, position));
}
