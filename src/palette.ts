// Every colour in the game under a role name: drawing code and materials ask for a role, never a
// literal colour.
const roles = {
    space: 0x05060c,
    star: 0xdfe8ff,
    dust: 0xb8c4dc,
    sunlight: 0xfff1dc,
    spaceFill: 0x1a2240,
    abyss: 0x061a36,
    deepSea: 0x0a2240,
    shallowSea: 0x1c6878,
    seaIce: 0xdfeaf2,
    seaSky: 0x9dbad6,
    cloud: 0xf4f6f8,
    cloudShade: 0x8a9bb4,
    cloudSunset: 0xff8a7a,
    cloudGold: 0xffc27a,
    foam: 0xe4ecef,
    beach: 0xd4c7a0,
    dryland: 0xc2a170,
    savanna: 0x9a9455,
    grassland: 0x4f8a3a,
    forest: 0x2e5628,
    taiga: 0x2b4632,
    tundra: 0x7b785c,
    rock: 0x8a7a66,
    snow: 0xe8edf2,
    moonHighland: 0x8f9092,
    moonMare: 0x3c3d42,
    moonRock: 0x66676b,
    moonEjecta: 0xb9bbbd,
    desertSand: 0xa8532c,
    desertDust: 0xc98e5c,
    desertRock: 0x6b3424,
    desertDark: 0x4a2c24,
    desertStratum: 0xc7956a,
    desertFrost: 0xeadfd4,
    ship: 0x9aa3b5,
    shipTrim: 0xd8643a,
    marker: 0xff4fd8,
    hud: 0x6dffa4,
    hudTarget: 0xffc861,
    hudEdge: 0x02100a,
    cockpitFrame: 0x14181f,
    cockpitShade: 0x07090d,
    cockpitRim: 0x4b5666,
} as const;

/** A colour's role name. */
export type Role = keyof typeof roles;

/** The colour for a role, as a 0xRRGGBB number. */
export function color(role: Role): number
{
    return roles[role];
}

/** The colour for a role as CSS, for drawing on a 2D canvas. */
export function cssColor(role: Role): string
{
    return `#${roles[role].toString(16).padStart(6, "0")}`;
}
