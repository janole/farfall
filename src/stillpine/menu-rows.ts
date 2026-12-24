// The rows of a settings page: a ruled slider, a choice of a few options, or a line of buttons.
// Each is made of the browser's own controls and reads and writes one value through `get` and
// `set`. A row whose change shows in the picture says so with a "picture" event, and the menu
// (menu.ts) then clears the view. Knows nothing about this game. From Stillpine;
// see README.md.

/** A row on the page. */
export interface Row
{
    element: HTMLElement;
    /** Shows the value again, after something else may have changed it. */
    refresh: () => void;
}

interface Common<Value>
{
    /** The control's name in the form. */
    name: string;
    title: string;
    get: () => Value;
    /** Takes on a value; a promise resolves once the picture shows it. */
    set: (value: Value) => void | Promise<void>;
    /** Whether the change shows in the picture as it stands now. */
    picture?: () => boolean;
}

/** A number on a scale. */
export interface SliderSpec extends Common<number>
{
    min: number;
    max: number;
    step: number;
    text: (value: number) => string;
}

/** One of a few named options. */
export interface ChoiceSpec extends Common<string>
{
    options: readonly (readonly [value: string, label: string])[];
}

/** A button on a line of them. */
export interface ActionSpec
{
    name: string;
    label: () => string;
    act: () => void;
    enabled?: () => boolean;
    picture?: boolean;
}

/** An element with a class, holding the children. */
export function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className = "", children: readonly (Node | string)[] = []): HTMLElementTagNameMap[Tag]
{
    const made = document.createElement(tag);
    if (className) {made.className = className;}
    made.append(...children);
    return made;
}

/** A button that never submits a form. */
export function button(label: string, act?: () => void): HTMLButtonElement
{
    const made = element("button", "", [label]);
    made.type = "button";
    if (act) {made.addEventListener("click", act);}
    return made;
}

/** Tells the menu that the picture has just changed because of this row. */
const announce = (row: HTMLElement): void => { row.dispatchEvent(new CustomEvent("picture", { bubbles: true })); };

function write<Value>({ set, picture }: Common<Value>, value: Value, row: HTMLElement): void
{
    const done = set(value);
    if (!picture?.()) {return;}
    announce(row);
    void done?.then(() => { announce(row); });
}

/** A slider with its value beside it. */
export function sliderRow(spec: SliderSpec): Row
{
    const { name, title, min, max, step, text, get } = spec;
    const input = element("input");
    Object.assign(input, { type: "range", name, min: String(min), max: String(max), step: String(step) });
    const output = element("output");
    const row = element("label", "row", [element("span", "", [title]), input, output]);
    const refresh = (): void =>
    {
        const value = get();
        input.value = String(value);
        input.style.setProperty("--at", `${String(100 * (value - min) / (max - min))}%`);
        output.textContent = text(value);
        input.ariaValueText = text(value);
    };
    input.addEventListener("input", () =>
    {
        write(spec, input.valueAsNumber, row);
        refresh();
    });
    return { element: row, refresh };
}

/** Radio buttons side by side. */
export function choiceRow(spec: ChoiceSpec): Row
{
    const { name, title, options, get } = spec;
    const inputs = options.map(([value]) =>
    {
        const input = element("input");
        Object.assign(input, { type: "radio", name, value });
        return input;
    });
    const choices = element("div", "choices", options.map(([, label], i) => element("label", "", [inputs[i] ?? "", element("span", "", [label])])));
    const row = element("div", "row", [element("span", "", [title]), choices]);
    row.role = "radiogroup";
    row.ariaLabel = title;
    row.addEventListener("input", event =>
    {
        if (event.target instanceof HTMLInputElement) {write(spec, event.target.value, row);}
    });
    return { element: row, refresh: () => { for (const input of inputs) {input.checked = input.value === get();} } };
}

/** A choice between off and on. */
export function switchRow({ get, set, ...rest }: Common<boolean>): Row
{
    return choiceRow({ ...rest, options: [["off", "Off"], ["on", "On"]], get: () => get() ? "on" : "off", set: value => set(value === "on") });
}

/** Buttons side by side. */
export function actionRow(title: string, actions: readonly ActionSpec[]): Row
{
    const buttons = actions.map(({ name, label, act, picture }) =>
    {
        const made = button(label(), () =>
        {
            act();
            if (picture) {announce(row);}
        });
        made.name = name;
        return made;
    });
    const row = element("div", "row", [element("span", "", [title]), element("div", "choices", buttons)]);
    row.role = "group";
    row.ariaLabel = title;
    const refresh = (): void =>
    {
        actions.forEach(({ label, enabled }, i) =>
        {
            const made = buttons[i];
            if (!made) {return;}
            made.textContent = label();
            // Not `disabled`, which would drop the focus of the button just pressed.
            made.ariaDisabled = String(enabled?.() === false);
        });
    };
    return { element: row, refresh };
}
