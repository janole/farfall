// How much of the HUD shows; H and the menu step through the modes. Pure, so it runs in Node.

/** The HUD's modes, in the order the key goes through them. */
export const hudModes = ["full", "minimal", "off"] as const;

/** Everything, only the essentials, or nothing. */
export type HudMode = typeof hudModes[number];

/** The mode the key changes to. */
export function nextHudMode(mode: HudMode): HudMode
{
    return hudModes[(hudModes.indexOf(mode) + 1) % hudModes.length] ?? "full";
}

/** The mode of that name, if there is one. */
export function readHudMode(name: unknown): HudMode | undefined
{
    return hudModes.find(mode => mode === name);
}
