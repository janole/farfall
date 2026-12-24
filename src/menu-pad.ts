import { padStart } from "./key-table.ts";
import type { MenuKey } from "./stillpine/menu.ts";

// The gamepad in the menu. Flying stops reading the gamepad while the menu is open, so this reads
// it in every frame, open or not: a button counts once when it goes down, and a direction again
// and again while it is held.

/** What a gamepad button means to the menu; "start" opens it and closes it. */
export type PadPress = MenuKey | "start";

const buttons: readonly (readonly [button: number, press: PadPress])[] = [[padStart, "start"], [0, "choose"], [1, "back"], [12, "ArrowUp"], [13, "ArrowDown"], [14, "ArrowLeft"], [15, "ArrowRight"]];
/** Milliseconds until a held direction repeats, and between repeats. */
const repeatAfter = 400;
const repeatEvery = 110;

/** Reads the menu's buttons: call the result once per frame with what is held down and the time in milliseconds. */
export function makePadReader(): (held: readonly boolean[], now: number) => PadPress[]
{
    const due = new Map<number, number>();
    return (held, now) => buttons.flatMap(([button, press]) =>
    {
        if (!held[button])
        {
            due.delete(button);
            return [];
        }
        const at = due.get(button);
        if (at !== undefined && now < at) {return [];}
        due.set(button, !press.startsWith("Arrow") ? Infinity : now + (at === undefined ? repeatAfter : repeatEvery));
        return [press];
    });
}
