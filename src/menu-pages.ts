import type { Control } from "./key-table.ts";
import { controlGroups, keyName, padName } from "./key-table.ts";
import { element } from "./stillpine/menu-rows.ts";

// The menu's reading pages: every key and gamepad button, and who made what. The licence texts are
// at the top of index.html and in the repository.

const caps = (names: readonly string[]): HTMLElement[] => names.map(name => element("kbd", "", [name]));

function controlLine({ does, keys, pad = [] }: Control): HTMLElement
{
    const title = element("th", "", [does]);
    title.scope = "row";
    return element("tr", "", [title, element("td", "", caps(keys.map(keyName))), element("td", "", caps(pad.map(padName)))]);
}

/** Every key and gamepad button, from the table the controls read. */
export function controlsPanel(): HTMLElement
{
    const head = element("thead", "", [element("tr", "", ["", "Keys", "Gamepad"].map(title => element("td", "", [title])))]);
    const groups = controlGroups.map(({ title, controls }) =>
    {
        const heading = element("th", "group", [title]);
        heading.colSpan = 3;
        heading.scope = "rowgroup";
        return element("tbody", "", [element("tr", "", [heading]), ...controls.map(controlLine)]);
    });
    const lists = element("div", "lists", [element("table", "", [head, ...groups])]);
    // It scrolls, so the keys must be able to reach it.
    lists.tabIndex = 0;
    lists.role = "region";
    lists.ariaLabel = "All controls";
    return element("div", "controls", [element("h2", "", ["Controls"]), lists]);
}

function link(text: string, href: string): HTMLAnchorElement
{
    const made = element("a", "", [text]);
    made.href = href;
    made.target = "_blank";
    made.rel = "noopener";
    return made;
}

/** Who made Farfall and what it is built from. */
export function creditsPanel(): HTMLElement
{
    return element("div", "credits", [
        element("h2", "", ["Credits"]),
        element("p", "", [link("Farfall", "https://github.com/janole/farfall"), " is made by janole. Everything in it but its typefaces and the grain of its ground is made in code."]),
        element("p", "", ["Drawn with ", link("three.js", "https://threejs.org"), ", under the MIT License."]),
        element("p", "", ["The trees, the forest floor, the water and this menu come from ", link("Stillpine", "https://github.com/janole/stillpine"), ", a walk through a Finnish forest."]),
        element("p", "", ["The colour of clear water follows ", link("Sierra Water", "https://patch.gg/rehan/sierra-water"), " by rehan, under the MIT License."]),
        element("p", "", ["The grain of turf, soil, gravel, rock and sand comes from scans by ", link("ambientCG", "https://ambientcg.com"), ", in the public domain under CC0."]),
        element("p", "", ["The HUD and this menu are set in ", link("Saira", "./saira-license.txt"), ", ", link("Barlow", "./barlow-license.txt"), " or ", link("Overpass", "./overpass-license.txt"), ", each under the SIL Open Font License."]),
    ]);
}
