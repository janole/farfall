import { button, element } from "./menu-rows.ts";

// The pause menu's shell: a modal <dialog> over the softened picture with a list of entries, each
// with a panel beside it. The dialog makes the page behind it inert and gives the focus back on
// closing; this adds the arrow keys, a Tab that stays inside, and Escape. A "picture" event from a
// row (menu-rows.ts) clears everything but that row for a moment, so its effect can be seen.
// `press` works the menu from a gamepad, which has no keys of its own to send. The styles are in
// menu.css, which also scales the lengths here with the window. Knows nothing about this game. From
// Stillpine; see README.md.

/** An entry of the menu. */
export interface MenuEntry
{
    id: string;
    title: string;
    /** What stands beside the list while the entry is chosen. */
    panel?: HTMLElement;
    /** Called when the panel comes up, and again whenever something may have changed. */
    show?: () => void;
    /** Called when the panel goes, for another one or with the menu. */
    away?: () => void;
    /** Takes a key while the entry is chosen, wherever the focus is; whether it did. */
    key?: (event: KeyboardEvent) => boolean;
    /** Whether the entry is there, asked each time the menu opens; it always is without this. */
    there?: () => boolean;
    /** For an entry without a panel: what pressing it does. */
    act?: () => void;
}

/** What a gamepad can ask of the menu: a direction, to press what has the focus, or a step back. */
export type MenuKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "choose" | "back";

/** What the page does as the menu comes and goes. */
export interface MenuHooks
{
    opened: () => void;
    closed: () => void;
}

/** Milliseconds the picture stays clear after a change, and after letting go of a slider. */
const clearFor = 1400;
const clearAfterDrag = 600;
/** The Escape that released the mouse may still arrive as a key press for this long. */
const sameEscape = 250;
/** The entries hang on an arc of this radius, this far apart, in the units menu.css scales with the window. */
const arc = { radius: 430, spacing: 58, reach: 230 };

/** The ruled arc behind the entries, with a needle that turns to the chosen one. */
function ruledArc(): { svg: Element; point: (offset: number) => void }
{
    const { radius, reach } = arc;
    const span = Math.asin(reach / radius);
    const at = (angle: number, r: number): string => `${(r * Math.cos(angle)).toFixed(2)} ${(r * Math.sin(angle)).toFixed(2)}`;
    const marks = Array.from({ length: 41 }, (_, i) =>
    {
        const angle = -span + 2 * span * i / 40;
        return `M${at(angle, radius)}L${at(angle, radius - (i % 4 ? 8 : 17))}`;
    }).join("");
    const sweep = (from: number, to: number): string => `M${at(from, radius)}A${String(radius)} ${String(radius)} 0 0 1 ${at(to, radius)}`;
    const holder = document.createElement("div");
    holder.innerHTML = `<svg class="arc" viewBox="${String(radius - 84)} ${String(-reach)} 110 ${String(2 * reach)}" aria-hidden="true">`
        + `<path class="scale" d="${marks}${sweep(-span, span)}"/><g><path class="mark" d="${sweep(-0.055, 0.055)}"/><path class="needle" d="M${String(radius - 40)} 0H${String(radius + 9)}"/></g></svg>`;
    const svg = holder.firstElementChild;
    const needle = holder.querySelector("g");
    if (!svg || !needle) {throw new Error("Cannot draw the menu's arc.");}
    return { svg, point: offset => { needle.style.transform = `rotate(${String(Math.asin(offset / radius))}rad)`; } };
}

/** Where the keys can go inside `root`, in order. */
function stops(root: HTMLElement): HTMLElement[]
{
    return [...root.querySelectorAll<HTMLElement>("button, input, a[href], [tabindex='0']")].filter(found =>
        found.tabIndex >= 0 && found.checkVisibility() && !(found instanceof HTMLInputElement && found.type === "radio" && !found.checked));
}

/** The control a row takes the focus with. */
const rowControl = (row: Element): HTMLElement | null => row.querySelector<HTMLElement>("input:checked, input[type=range], button") ?? row.querySelector("input");

/** Builds the menu into `dialog`; `chosen` names the entry it first opens at. */
export function createMenu(dialog: HTMLDialogElement, entries: readonly MenuEntry[], chosen: string, hooks: MenuHooks)
{
    const { svg, point } = ruledArc();
    const buttons = entries.map(({ id, title }) =>
    {
        const made = button(title);
        made.dataset.entry = id;
        return made;
    });
    const buttonsThere = (): HTMLButtonElement[] => buttons.filter(made => !made.hidden);
    /** How far down the arc an entry's button hangs from its middle. */
    const hangs = (made: HTMLButtonElement | undefined, all: readonly HTMLButtonElement[]): number => (all.findIndex(each => each === made) - (all.length - 1) / 2) * arc.spacing;
    /** Hangs the entries that are there now on the arc. */
    const hang = (): void =>
    {
        entries.forEach(({ there }, i) => { buttons[i]?.toggleAttribute("hidden", there?.() === false); });
        const all = buttonsThere();
        for (const made of all) {made.style.setProperty("--x", (Math.sqrt(arc.radius ** 2 - hangs(made, all) ** 2) - arc.radius).toFixed(1));}
    };
    const list = element("nav", "entries", buttons);
    list.ariaLabel = "Menu";
    list.prepend(svg);
    const panel = element("section", "panel");
    const hint = (className: string, ...parts: readonly (readonly [caps: string, does: string])[]): HTMLElement =>
        element("p", `hint ${className}`, parts.flatMap(([caps, does]) => [...caps.split(" ").flatMap(cap => [element("kbd", "", [cap]), " "]), `${does} `]));
    dialog.append(list, panel, hint("by-key", ["↑ ↓", "choose"], ["Enter", "open"], ["Esc", "back to the game"]), hint("by-pad", ["D-pad", "choose"], ["A", "open"], ["B", "back"]));

    let current = entries.find(({ id }) => id === chosen);
    /** The entry whose panel is up. */
    let up: MenuEntry | undefined;
    let openedAt = 0;
    let live: HTMLElement | undefined;
    let dragging = false;
    let timer: number | undefined;

    const choose = (entry: MenuEntry): void =>
    {
        current = entry;
        if (up !== entry) {up?.away?.();}
        up = entry;
        entries.forEach((each, i) =>
        {
            const made = buttons[i];
            if (!made) {return;}
            made.ariaCurrent = String(each === entry);
            // One stop for Tab, so it goes on to the panel; the arrow keys move along the list.
            made.tabIndex = each === entry ? 0 : -1;
        });
        point(hangs(buttons[entries.indexOf(entry)], buttonsThere()));
        panel.hidden = !entry.panel;
        panel.ariaLabel = entry.title;
        panel.replaceChildren(...entry.panel ? [entry.panel] : []);
        entry.show?.();
    };
    const cover = (): void =>
    {
        window.clearTimeout(timer);
        live?.classList.remove("live");
        live = undefined;
        dialog.classList.remove("clear");
    };
    const uncover = (row: HTMLElement): void =>
    {
        window.clearTimeout(timer);
        if (row !== live) {cover();}
        live = row;
        row.classList.add("live");
        dialog.classList.add("clear");
        if (!dragging) {timer = window.setTimeout(cover, clearFor);}
    };
    /** Shows the focus and the hint for a gamepad or for the keyboard. */
    const usedBy = (device: "pad" | "keys"): void => { dialog.dataset.by = device; };
    const close = (): void => { dialog.close(); };
    const open = (): void =>
    {
        if (dialog.open) {return;}
        openedAt = performance.now();
        hooks.opened();
        dialog.showModal();
        hang();
        if (current?.there?.() === false) {current = entries.find(({ id }) => id === chosen);}
        const entry = current ?? entries[0];
        if (entry) {choose(entry);}
        buttons.find(made => made.ariaCurrent === "true")?.focus();
    };
    const intoPanel = (): void =>
    {
        const target = panel.querySelector<HTMLElement>("[role=tab][aria-selected=true]") ?? stops(panel)[0];
        target?.focus();
    };
    const backToList = (): void => { buttons.find(made => made.ariaCurrent === "true")?.focus(); };

    list.addEventListener("click", event =>
    {
        const entry = entries[buttons.findIndex(made => event.target instanceof Node && made.contains(event.target))];
        if (!entry) {return;}
        choose(entry);
        if (entry.act) {entry.act();}
        // Pressed with the keyboard rather than the mouse.
        else if (event.detail === 0) {intoPanel();}
    });
    dialog.addEventListener("picture", event => { if (event.target instanceof HTMLElement) {uncover(event.target);} });
    dialog.addEventListener("pointerdown", event => { dragging = event.target instanceof HTMLInputElement && event.target.type === "range"; });
    for (const type of ["pointerup", "pointercancel"])
    {
        window.addEventListener(type, () =>
        {
            if (!dragging) {return;}
            dragging = false;
            if (live) {timer = window.setTimeout(cover, clearAfterDrag);}
        });
    }
    // Reaching for something else brings the menu back.
    const elsewhere = (event: Event): void =>
    {
        const row = event.target instanceof Element ? event.target.closest(".row, button") : null;
        if (live && !dragging && row && !live.contains(row)) {cover();}
    };
    dialog.addEventListener("pointerover", elsewhere);
    dialog.addEventListener("focusin", elsewhere);

    /** Steps along a list of controls; past an end it stays, or goes round. */
    const step = (controls: readonly (HTMLElement | null | undefined)[], from: Element | null, by: number, round = false): void =>
    {
        const index = controls.findIndex(control => control === from) + by;
        const next = round ? (index + controls.length) % controls.length : Math.max(0, Math.min(controls.length - 1, index));
        controls[next]?.focus();
    };
    /** Moves the focus with an arrow key; false leaves the key to the browser. */
    const move = (key: string): boolean =>
    {
        const here = document.activeElement;
        const vertical = key === "ArrowUp" || key === "ArrowDown";
        const by = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1;
        if (!here || here === dialog)
        {
            backToList();
            return true;
        }
        if (list.contains(here))
        {
            if (vertical)
            {
                step(buttonsThere(), here, by, true);
                const entry = entries[buttons.findIndex(made => made === document.activeElement)];
                if (entry) {choose(entry);}
            }
            else if (by > 0) {intoPanel();}
            return true;
        }
        const tabs = [...panel.querySelectorAll<HTMLElement>("[role=tab]")];
        if (here.role === "tab" && !vertical)
        {
            if (by < 0 && here === tabs[0]) {backToList();}
            else
            {
                step(tabs, here, by);
                if (document.activeElement !== here && document.activeElement instanceof HTMLElement) {document.activeElement.click();}
            }
            return true;
        }
        const row = here.closest(".row");
        if (vertical && (row || here.role === "tab"))
        {
            const rows = [...panel.querySelectorAll(".row")].filter(each => each.checkVisibility());
            const controls = [tabs.find(tab => tab.ariaSelected === "true"), ...rows.map(rowControl)];
            step(controls, row ? controls[rows.indexOf(row) + 1] ?? null : here, by);
            return true;
        }
        if (!vertical && row && here instanceof HTMLButtonElement)
        {
            step([...row.querySelectorAll("button")], here, by);
            return true;
        }
        if (vertical && here instanceof HTMLAnchorElement)
        {
            step(stops(panel), here, by);
            return true;
        }
        if (key === "ArrowLeft" && !row)
        {
            backToList();
            return true;
        }
        return false;
    };
    /** Does what the browser does itself for an arrow key: changes a slider or a choice, or scrolls. */
    const nudge = (key: MenuKey): void =>
    {
        const here = document.activeElement;
        const by = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1;
        if (here instanceof HTMLInputElement)
        {
            const radios = [...here.closest(".row")?.querySelectorAll<HTMLInputElement>("input[type=radio]") ?? []];
            const next = here.type === "radio" ? radios[radios.indexOf(here) + by] : here;
            if (!next) {return;}
            if (next !== here)
            {
                next.checked = true;
                next.focus();
            }
            else if (by > 0) {here.stepUp();}
            else {here.stepDown();}
            next.dispatchEvent(new Event("input", { bubbles: true }));
        }
        else if (key === "ArrowUp" || key === "ArrowDown") {here?.scrollBy({ top: by * here.clientHeight / 5, behavior: "smooth" });}
    };
    const press = (key: MenuKey): void =>
    {
        usedBy("pad");
        const here = document.activeElement;
        if (key === "back")
        {
            if (panel.contains(here)) {backToList();}
            else {close();}
        }
        else if (key !== "choose")
        {
            if (!move(key)) {nudge(key);}
        }
        else if (here instanceof HTMLElement && here !== dialog) {here.click();}
    };
    /** Keeps Tab inside: without this the browser's own toolbar is part of the round. */
    const onTab = (event: KeyboardEvent): void =>
    {
        const all = stops(dialog);
        const here = document.activeElement ?? dialog;
        const further = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
        if (here !== dialog && all.some(stop => here.compareDocumentPosition(stop) & further)) {return;}
        event.preventDefault();
        (event.shiftKey ? all.at(-1) : all[0])?.focus();
    };
    const onKey = (event: KeyboardEvent): void =>
    {
        // The game listens on the window; what is pressed in the menu is not for it.
        event.stopPropagation();
        usedBy("keys");
        if (event.metaKey || event.ctrlKey || event.altKey) {return;}
        if (event.key === "Escape")
        {
            event.preventDefault();
            if (!event.repeat && performance.now() - openedAt > sameEscape) {close();}
            return;
        }
        if (event.key === "Tab")
        {
            onTab(event);
            return;
        }
        if (current?.key?.(event) || event.key.startsWith("Arrow") && move(event.key)) {event.preventDefault();}
    };
    dialog.addEventListener("keydown", onKey);
    // A focused control that goes away leaves the focus on the page, where the game would take the keys.
    document.addEventListener("keydown", event =>
    {
        if (event.target !== document.body || [...document.querySelectorAll("dialog[open]")].at(-1) !== dialog) {return;}
        dialog.focus();
        onKey(event);
    });
    dialog.addEventListener("close", () =>
    {
        cover();
        dragging = false;
        up?.away?.();
        up = undefined;
        // Pressing Continue is no reason to open there next time.
        if (current?.act) {current = entries.find(({ id }) => id === chosen);}
        hooks.closed();
    });

    return {
        open,
        close,
        /** Takes a press from a gamepad while the menu is open. */
        press,
        isOpen: () => dialog.open,
        /** Shows the open panel's values again. */
        refresh: (): void => { if (dialog.open) {current?.show?.();} },
        /** For the checks: whether it is open, at which entry, and whether it has made way for the picture. */
        state: () => ({ open: dialog.open, entry: current?.id, clear: dialog.classList.contains("clear") }),
    };
}

/** Keeps the button that opens the menu out of pictures: it shows only for a while after the mouse moves. */
export function showOnMove(opener: HTMLElement): void
{
    let timer: number | undefined;
    const away = (): void => { opener.classList.add("away"); };
    window.addEventListener("pointermove", () =>
    {
        opener.classList.remove("away");
        window.clearTimeout(timer);
        timer = window.setTimeout(away, 3000);
    });
    away();
}
