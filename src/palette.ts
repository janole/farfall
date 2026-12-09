// Every colour in the game under a role name: drawing code and materials ask for a role, never a
// literal colour.
const roles = {
    space: 0x05060c,
    star: 0xdfe8ff,
    dust: 0xb8c4dc,
    sunlight: 0xfff1dc,
    spaceFill: 0x1a2240,
    lowland: 0x9a8e62,
    planetLand: 0x6f8f5a,
    rock: 0x8a7a66,
    snow: 0xe8edf2,
    ship: 0x9aa3b5,
    shipTrim: 0xd8643a,
    marker: 0xff4fd8,
} as const;

/** A colour's role name. */
export type Role = keyof typeof roles;

/** The colour for a role, as a 0xRRGGBB number. */
export function color(role: Role): number
{
    return roles[role];
}
