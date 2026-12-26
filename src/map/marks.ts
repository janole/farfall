import type { SiteKind } from "../settlements/sites.ts";
import { isWorks } from "../settlements/sites.ts";

// The shapes of what stands upright on both maps, on the HUD and in the menu, so that the same
// thing looks the same on them. No page, so it runs in Node.

/** Whether a kind of settlement has the larger mark. */
export function isBig(kind: SiteKind): boolean
{
    return kind === "city" || kind === "town";
}

/** Adds a settlement's mark to a path: a square for works, else a ring by its size. */
export function traceSite(path: CanvasPath, kind: SiteKind, x: number, y: number): void
{
    if (isWorks(kind))
    {
        path.rect(x - 4, y - 4, 8, 8);
        return;
    }
    const r = isBig(kind) ? 6 : 3.4;
    path.moveTo(x + r, y);
    path.arc(x, y, r, 0, 2 * Math.PI);
}

/** Adds the ship with its nose up to a path, round the origin, `flat` times as high as on a map that faces the pilot. */
export function traceShip(path: CanvasPath, flat = 1): void
{
    path.moveTo(0, -11 * flat);
    path.lineTo(8, 9 * flat);
    path.lineTo(0, 4.4 * flat);
    path.lineTo(-8, 9 * flat);
    path.closePath();
}
