import type { WeaponsView } from "./combat/combat.ts";
import { flareTuning, missileTuning } from "./combat/missiles.ts";
import type { HudPart } from "./hud-part.ts";
import { scannerCentre } from "./hud-scanner.ts";
import type { HudPen } from "./looks.ts";
import type { HudRole } from "./palette.ts";

// The weapons on the HUD, in the combat drive only: one row with the gun in use, the missiles and
// the flares left, over the ship's shields, hull and heat. Out of a charge, its name warns.

/** Where things are along the row, in HUD units from its left end; the row is centred on y. */
const row = { missiles: 78, flares: 180, width: 260, name: 38, apart: 10 };

/** A missile's sign: a slim body with a pointed nose, upright. */
function missileSign(path: CanvasPath, x: number): void
{
    path.moveTo(x, -8);
    path.lineTo(x + 2.5, -4);
    path.lineTo(x + 2.5, 7);
    path.lineTo(x - 2.5, 7);
    path.lineTo(x - 2.5, -4);
    path.closePath();
}

/** A flare's sign: a spark with four points. */
function flareSign(path: CanvasPath, x: number): void
{
    for (let i = 0; i < 8; i++)
    {
        const [r, angle] = [i % 2 === 0 ? 7 : 2.4, i * Math.PI / 4];
        if (i === 0) {path.moveTo(x + r, 0);}
        else {path.lineTo(x + r * Math.cos(angle), r * Math.sin(angle));}
    }
    path.closePath();
}

function drawRack(pen: HudPen, name: string, left: number, count: number, most: number, apart: number, sign: (path: CanvasPath, x: number) => void): void
{
    pen.text(name, left, 0, 14, count === 0 ? "hudCaution" : "hud", { align: "left" });
    const signs = (first: number, last: number, role: HudRole, alpha: number): void =>
    {
        if (last > first) {pen.fill(path => { for (let i = first; i < last; i++) {sign(path, left + row.name + (i + 0.5) * apart);} }, role, alpha);}
    };
    signs(0, count, "hudInk", 1);
    signs(count, most, "hud", 0.25);
}

/** The weapons over the rows beside the scanner. */
export const weaponsPart: HudPart = {
    name: "weapons",
    create: () =>
    {
        let view: WeaponsView | null = null;
        return {
            origin: ({ height }) => [scannerCentre.left + 175, height - scannerCentre.bottom - 53],
            box: [-4, -12, row.width + 4, 12],
            read: ({ mode, weapons }) =>
            {
                view = weapons;
                if (mode === "off" || !view) {return undefined;}
                const { gun, overheated, missiles, flares } = view;
                return [gun, overheated, missiles, flares].join(" ");
            },
            draw: pen =>
            {
                if (!view) {return;}
                const { gun, overheated, missiles, flares } = view;
                pen.text(overheated ? "TOO HOT" : gun.toUpperCase(), 0, 0, 15, overheated ? "hudDanger" : "hudInk", { align: "left" });
                drawRack(pen, "MSL", row.missiles, missiles, missileTuning.carried, row.apart, missileSign);
                drawRack(pen, "FLR", row.flares, flares, flareTuning.carried, row.apart, flareSign);
            },
        };
    },
};
