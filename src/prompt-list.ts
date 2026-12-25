import type { Rect } from "./hud-callouts.ts";
import { overlayElement } from "./hud-overlay.ts";
import { capOf } from "./key-table.ts";
import type { PromptId } from "./prompts.ts";
import { promptParts, startPrompts } from "./prompts.ts";
import { element } from "./stillpine/menu-rows.ts";

// The key prompts as a list in the page, under the Menu button and in the HUD's look (menu.css).
// The page is touched only when what shows has changed: rows that go fade out where they are, and
// once they are gone the ones below move up and new ones come in, so no two rows ever share a place.

/** How long the rows take to move, in milliseconds. */
const moveTime = 150;

/** The list, as the frame loop sees it. */
export interface PromptList {
    /** Shows these prompts, top first, with the gamepad's buttons or the keys. */
    show: (prompts: readonly PromptId[], onPad: boolean) => void;
    /** The room the list takes, in CSS pixels from the window's centre, or null while it is empty. */
    room: () => Rect | null;
    /** What shows now, for the checks. */
    shown: () => readonly PromptId[];
}

function contents(id: PromptId, onPad: boolean): (Node | string)[]
{
    const parts = promptParts[id];
    return parts.flatMap(({ asks, says }, i) => [...asks.map(ask => element("kbd", "", [capOf(ask, onPad)])), i < parts.length - 1 ? `${says} ·` : says]);
}

/** Takes over the page's list. */
export function startPromptList(): PromptList
{
    const list = overlayElement("#prompts");
    const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
    const rows = new Map<PromptId, HTMLLIElement>();
    const fading = new Set<PromptId>();
    let shown: readonly PromptId[] = [];
    let onPad = false;
    let box = { left: 0, top: 0, width: 0, height: 0 };
    // Also when the window or the typeface changes.
    new ResizeObserver(() => { box = { left: list.offsetLeft, top: list.offsetTop, width: list.offsetWidth, height: list.offsetHeight }; }).observe(list);

    function fadeOut(id: PromptId, row: HTMLLIElement): void
    {
        fading.add(id);
        row.classList.add("leaving");
        void Promise.allSettled(row.getAnimations().map(({ finished }) => finished)).then(() =>
        {
            fading.delete(id);
            if (fading.size === 0) {arrange();}
        });
    }

    function add(id: PromptId, place: number): void
    {
        const row = element("li", "", contents(id, onPad));
        if (startPrompts.includes(id)) {row.ariaHidden = "true";}
        rows.set(id, row);
        list.insertBefore(row, list.children[place] ?? null);
    }

    // Once nothing fades any more: clears what has gone, adds what is new and moves the rest there.
    function arrange(): void
    {
        const before = new Map([...rows].map(([id, row]) => [id, row.offsetTop]));
        for (const [id, row] of rows)
        {
            if (!row.classList.contains("leaving")) {continue;}
            row.remove();
            rows.delete(id);
            before.delete(id);
        }
        shown.forEach((id, place) => { if (!rows.has(id)) {add(id, place);} });
        if (lessMotion.matches) {return;}
        for (const [id, top] of before)
        {
            const row = rows.get(id);
            const moved = row ? top - row.offsetTop : 0;
            if (moved !== 0) {row?.animate({ translate: [`0 ${String(moved)}px`, "0 0"] }, { duration: moveTime, easing: "ease-out" });}
        }
    }

    return {
        show: (prompts, pad) =>
        {
            if (pad !== onPad)
            {
                onPad = pad;
                for (const [id, row] of rows) {row.replaceChildren(...contents(id, onPad));}
            }
            if (prompts.length === shown.length && prompts.every((id, i) => id === shown[i])) {return;}
            shown = prompts;
            for (const [id, row] of rows) {if (!shown.includes(id) && !fading.has(id)) {fadeOut(id, row);}}
            if (fading.size === 0) {arrange();}
        },
        room: () =>
        {
            if (box.height === 0) {return null;}
            const [left, top] = [box.left - innerWidth / 2, box.top - innerHeight / 2];
            return { left, top, right: left + box.width, bottom: top + box.height };
        },
        shown: () => shown,
    };
}
