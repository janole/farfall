import type { SiteKind } from "./sites.ts";

// Which of the settlements near the ship is the one the pilot means: the HUD and the scanner give
// that one's name in full. It is the one nearest the nose, a bigger place winning over the farms
// round it, and it is kept until another is clearly nearer the nose, or for good while the ship is
// right at it, so it doesn't change on the way to its pad. No three.js, so it runs in Node.

/** A settlement that may be picked: how far it is off the nose in radians, and its distance and radius in metres. */
export interface PickCandidate {
    id: number;
    kind: SiteKind;
    angle: number;
    distance: number;
    radius: number;
}

/** Only places this near the nose are picked over the one before, in radians. */
const aside = 0.5;
/** How much further off the nose a kind may be than a farm and still win. */
const weights: Record<SiteKind, number> = { city: 3, town: 2, outpost: 2, hamlet: 1.2, farm: 1 };
/** Angles are compared with this added, in radians, so places close to the nose don't take turns. */
const jitter = 0.02;
/** Another place has to be this share of the way off the nose to take over. */
const clearly = 0.6;
/** A place is kept whatever the nose does within this many of its radii and this many metres. */
const hold = { radii: 1.2, metres: 800 } as const;

/** Picks a place's id from those near the ship, given the one picked before; null when there are none. */
export function pickPlace(candidates: readonly PickCandidate[], before: number | null): number | null
{
    const offNose = ({ kind, angle }: PickCandidate): number => (angle + jitter) / weights[kind];
    const kept = candidates.find(({ id }) => id === before);
    if (kept && kept.distance < hold.radii * kept.radius + hold.metres) {return kept.id;}
    const least = (of: readonly PickCandidate[], cost: (candidate: PickCandidate) => number): PickCandidate | undefined => [...of].sort((a, b) => cost(a) - cost(b))[0];
    const best = least(candidates.filter(({ angle }) => angle < aside), offNose);
    if (!kept) {return (best ?? least(candidates, ({ distance }) => distance))?.id ?? null;}
    return best && offNose(best) < clearly * offNose(kept) ? best.id : kept.id;
}
