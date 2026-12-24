import { firstPad, releaseControls } from "./controls.ts";
import { makePadReader } from "./menu-pad.ts";
import { controlsPanel, creditsPanel } from "./menu-pages.ts";
import { cssColor } from "./palette.ts";
import type { MenuEntry } from "./stillpine/menu.ts";
import { createMenu, showOnMove } from "./stillpine/menu.ts";
import { recapture } from "./stillpine/pointer-lock.ts";

// The pause menu: what is in it, what opens it (Escape, the button at the top left, Start on the
// gamepad, or Escape letting go of the captured mouse) and what the game does meanwhile. While
// paused() holds, the frame loop steps and draws nothing, so the ship, the traffic and the scene
// clock stand still. A new page of the menu is one more entry in the list below.

/** The pause, as the frame loop sees it. */
export interface Pause {
    /** Whether the game waits behind the menu. */
    paused: () => boolean;
    /** Lets the gamepad open, use and close the menu; call once per frame, paused or not, with the time in milliseconds and whether the picture should stay clear, which leaves the button out until the mouse moves. */
    update: (now: number, clear: boolean) => void;
    /** For the checks: whether the menu is open, and at which entry. */
    state: () => { open: boolean; entry: string | undefined };
}

/** Hands the HUD's colours and lettering to the page's HTML as custom properties, which menu.css uses. */
function dress(page: HTMLElement): void
{
    const values = { ink: cssColor("hudBright"), main: cssColor("hud"), plate: cssColor("hudEdge"), glow: cssColor("hud"), face: "ui-monospace, Menlo, Consolas, monospace", strong: "600", plain: "500" };
    for (const [name, value] of Object.entries(values)) {page.style.setProperty(`--${name}`, value);}
}

/** Builds the menu into the page, with the settings page it is given, and starts listening for what opens it. */
export function startPause(canvas: HTMLCanvasElement, settings: { panel: HTMLElement; refresh: () => void }): Pause
{
    const page = document.querySelector("main");
    const opener = document.querySelector<HTMLButtonElement>("#open-menu");
    const dialog = document.querySelector<HTMLDialogElement>("#menu");
    if (!page || !opener || !dialog) {throw new Error("Farfall needs its <main>, #open-menu and #menu in the page.");}
    dress(page);

    // Its own flag rather than the dialog's: the dialog reports closing a moment after it has
    // closed, and flying must not go on before the controls have been let go of.
    let paused = false;
    // Whether the mouse was steering, so closing the menu captures it again.
    let steering = false;
    let resumeSteering = false;
    const entries: MenuEntry[] = [
        { id: "continue", title: "Continue", act: () => { menu.close(); } },
        { id: "settings", title: "Settings", panel: settings.panel, show: settings.refresh },
        { id: "controls", title: "Controls", panel: controlsPanel() },
        { id: "credits", title: "Credits", panel: creditsPanel() },
    ];
    const menu = createMenu(dialog, entries, "controls", {
        opened: () =>
        {
            paused = true;
            resumeSteering = steering;
            if (document.pointerLockElement) {document.exitPointerLock();}
            page.classList.add("paused");
            // The dialog returns the focus here, so the next key flies instead of pressing the button.
            canvas.focus({ preventScroll: true });
        },
        closed: () =>
        {
            releaseControls();
            paused = false;
            page.classList.remove("paused");
            if (resumeSteering) {void recapture(canvas);}
        },
    });

    opener.addEventListener("click", menu.open);
    showOnMove(opener);
    opener.hidden = false;
    window.addEventListener("keydown", event =>
    {
        if (event.code !== "Escape" || event.repeat || event.metaKey || event.ctrlKey || event.altKey) {return;}
        // Or the same press would close the menu it opens.
        event.preventDefault();
        menu.open();
    });
    document.addEventListener("pointerlockchange", () =>
    {
        const locked = document.pointerLockElement === canvas;
        opener.classList.toggle("hidden", locked);
        // The browser keeps the Escape that lets go of the mouse to itself. Switching windows lets
        // go of it too, and must not open the menu.
        if (!locked && steering && document.hasFocus()) {menu.open();}
        steering = locked;
    });

    const padPresses = makePadReader();
    return {
        paused: () => paused,
        update: (now, clear) =>
        {
            page.classList.toggle("clear-view", clear);
            for (const press of padPresses(firstPad()?.buttons.map(({ pressed }) => pressed) ?? [], now))
            {
                if (!menu.isOpen())
                {
                    if (press === "start") {menu.open();}
                }
                else if (press === "start") {menu.close();}
                else {menu.press(press);}
            }
        },
        state: () =>
        {
            const { open, entry } = menu.state();
            return { open, entry };
        },
    };
}
