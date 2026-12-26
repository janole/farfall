import type { Quaternion } from "three/webgpu";
import { Vector3 } from "three/webgpu";

import { contactRole } from "./hud-callouts.ts";
import type { HudDrawing, HudPart } from "./hud-part.ts";
import type { HudPen, Look, ScannerStyle } from "./looks.ts";
import type { HudRole } from "./palette.ts";
import { scannerRange } from "./readings.ts";
import type { Contact } from "./traffic.ts";

// The 3D scanner in the HUD's lower left corner: a tilted disc in the ship's own level, its nose
// towards the far rim, with every nearby contact placed on it by bearing and range and raised on
// a stalk to its height above or below that level: a filled mark above, a hollow one below, the
// locked contact boxed, and the settlement or landing pad ahead as a ring with its name below the
// disc. The range steps through fixed scales to keep the locked contact, or
// the nearest contact or place, well inside the rim, and only steps back in once it is clearly nearer, so marks don't
// jump to and fro. Contacts past the rim sit on it, dimmed.

// Looks with a backdrop keep the disc there; how it is drawn is in src/looks.ts.

/** The disc's centre from the window's left and bottom edges, and its half width; how flat it lies is the look's. */
export const scannerCentre = { left: 235, bottom: 100 };
const halfWidth = 150;
/** A stalk's length for a contact as far above the level as the rim is away, and how far the longest stalk reaches from the disc's middle at its near and far rims. */
const stalkScale = 62;
const reach = 92;
/** Marks move in steps of a twentieth of a HUD unit, too fine to see. */
const round = (v: number): number => Math.round(v * 20) / 20;

const right = new Vector3();
const ahead = new Vector3();
const up = new Vector3();
const offset = new Vector3();

/** What the scanner shows: the contacts, the ship's camera-relative position and orientation, and the locked contact's route id. */
export interface ScannerView {
    contacts: readonly Contact[];
    ship: Vector3;
    orientation: Quaternion;
    locked: number | null;
    /** The settlement or landing pad the pilot means, relative to the camera, with its distance and what to call it. */
    place: { position: Vector3; distance: number; caption: string } | null;
}

function drawDisc(pen: HudPen, full: boolean): void
{
    const { depth, rim, lit, disc } = pen.style().scanner;
    const [w, d] = [halfWidth, depth];
    pen.fill(path => { path.ellipse(0, 0, w, d, 0, 0, 2 * Math.PI); }, "hudDisc", disc);
    pen.line(path =>
    {
        path.ellipse(0, 0, w, d, 0, 0, 2 * Math.PI);
        // A notch at the far rim, where the nose points.
        path.moveTo(-6, -d - 6);
        path.lineTo(0, -d);
        path.lineTo(6, -d - 6);
    }, rim.role, rim.width, { alpha: rim.alpha });
    if (lit > 0) {pen.line(path => { path.ellipse(0, 0, w, d, 0, -Math.PI * 0.75, -Math.PI * 0.25); }, "hud", lit, { glow: 1 });}
    if (!full) {return;}
    pen.line(path =>
    {
        path.ellipse(0, 0, w / 2, d / 2, 0, 0, 2 * Math.PI);
        path.moveTo(-w, 0);
        path.lineTo(w, 0);
        path.moveTo(0, -d);
        path.lineTo(0, d);
    }, rim.role, 1, { alpha: 0.35 });
    // The forward quarter's edges, out to the rim.
    pen.line(path =>
    {
        for (const side of [-1, 1])
        {
            path.moveTo(0, 0);
            path.lineTo(side * w * Math.SQRT1_2, -d * Math.SQRT1_2);
        }
    }, rim.role, 1, { alpha: 0.6 });
}

function drawRange(pen: HudPen, scale: number, kept: boolean): void
{
    const { depth, range } = pen.style().scanner;
    pen.text(`${String(scale / 1000)} km`, -halfWidth * 0.86, -depth - 8, range, "hudInk", { align: "left", alpha: 0.8, kept });
}

function drawOwnMark(pen: HudPen): void
{
    pen.fill(path =>
    {
        path.moveTo(0, -5);
        path.lineTo(4, 3);
        path.lineTo(-4, 3);
        path.closePath();
    }, "hudInk", 0.9);
}

function drawContact(pen: HudPen, x: number, y: number, rise: number, locked: boolean, alpha: number, role: HudRole): void
{
    const top = y - rise;
    const half = pen.style().scanner.mark / 2;
    pen.line(path =>
    {
        path.moveTo(x, y);
        path.lineTo(x, top);
        path.moveTo(x - 2.5, y);
        path.lineTo(x + 2.5, y);
    }, role, 1.2, { alpha: alpha * 0.7 });
    if (rise >= 0) {pen.fill(path => { path.rect(x - half, top - half, 2 * half, 2 * half); }, role, alpha);}
    else {pen.line(path => { path.rect(x - half, top - half, 2 * half, 2 * half); }, role, 1.4, { alpha });}
    if (!locked) {return;}
    const [box, corner] = [half + 4, 3.5];
    pen.line(path =>
    {
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
        {
            path.moveTo(x + sx * box, top + sy * (box - corner));
            path.lineTo(x + sx * box, top + sy * box);
            path.lineTo(x + sx * (box - corner), top + sy * box);
        }
    }, role, 1.6);
}

// A place on the ground: a ring where a contact has a square.
function drawPlace(pen: HudPen, x: number, y: number, rise: number, alpha: number): void
{
    const top = y - rise;
    const r = 4;
    pen.line(path =>
    {
        if (Math.abs(rise) > r)
        {
            path.moveTo(x, y);
            path.lineTo(x, top + Math.sign(rise) * r);
        }
        path.moveTo(x + r, top);
        path.arc(x, top, r, 0, 2 * Math.PI);
    }, "hudTarget", 1.6, { alpha });
}

/** Where a mark stands on the disc, how high its stalk is and how strongly it shows. */
interface Spot {
    x: number;
    y: number;
    rise: number;
    alpha: number;
}

/** Puts a part round the disc's centre. */
const origin: HudDrawing["origin"] = ({ height }) => [scannerCentre.left, height - scannerCentre.bottom];

/** The scanner of a look; the minimal HUD leaves out its rings and range. */
function scannerPart({ depth, caption }: ScannerStyle, discBelow: boolean): HudPart
{
    const stalkReach = reach - depth;
    return {
        name: "scanner",
        create: () =>
        {
            let scale = 2000;
            let full = true;
            let found: Spot & { caption: string } | null = null;
            let marks: (Spot & { locked: boolean; role: HudRole })[] = [];
            const place = (position: Vector3, ship: Vector3): Spot =>
            {
                offset.subVectors(position, ship).divideScalar(scale);
                const [across, along, above] = [offset.dot(right), offset.dot(ahead), offset.dot(up)];
                const flat = Math.hypot(across, along);
                const shrinkTo = flat > 1 ? 1 / flat : 1;
                return {
                    x: round(across * shrinkTo * halfWidth),
                    y: round(-along * shrinkTo * depth),
                    rise: round(Math.max(-stalkReach, Math.min(stalkReach, above * shrinkTo * stalkScale))),
                    alpha: flat > 1 ? 0.45 : 1,
                };
            };
            return {
                origin,
                box: [-halfWidth - 12, -reach - 12, halfWidth + 12, reach + 12],
                read: ({ mode, ground: map, scanner: { contacts, ship, orientation, locked, place: ground } }) =>
                {
                    if (mode === "off") {return undefined;}
                    full = mode === "full";
                    const lockedContact = contacts.find(contact => contact.route.id === locked);
                    const nearest = Math.min(...contacts.map(contact => contact.distance));
                    const focus = lockedContact?.distance ?? Math.min(nearest, ground?.distance ?? Infinity);
                    if (Number.isFinite(focus)) {scale = scannerRange(scale, focus);}
                    right.set(1, 0, 0).applyQuaternion(orientation);
                    ahead.set(0, 0, -1).applyQuaternion(orientation);
                    up.set(0, 1, 0).applyQuaternion(orientation);
                    // The ground map names the place where it lies.
                    found = ground && { ...place(ground.position, ship), caption: map ? "" : ground.caption };
                    // Behind first, so marks nearer the viewer cover those further off.
                    marks = contacts.map(contact => ({ ...place(contact.position, ship), locked: contact === lockedContact, role: contactRole(contact.kind) })).sort((a, b) => a.y - b.y);
                    return JSON.stringify([full, scale, found, marks]);
                },
                draw: pen =>
                {
                    if (!discBelow) {drawDisc(pen, full);}
                    if (full) {drawRange(pen, scale, discBelow);}
                    if (found)
                    {
                        drawPlace(pen, found.x, found.y, found.rise, found.alpha);
                        const under = depth + 24;
                        if (found.caption && pen.style().plates) {pen.plate(found.caption, 0, under, caption, "hudTarget");}
                        else if (found.caption) {pen.text(found.caption, 0, under, caption, "hudTarget", { kept: discBelow });}
                    }
                    if (!discBelow) {drawOwnMark(pen);}
                    for (const mark of marks) {drawContact(pen, mark.x, mark.y, mark.rise, mark.locked, mark.alpha, mark.role);}
                },
            };
        },
    };
}

/** The disc on the backdrop, over a soft shade. */
const discPart: HudPart = {
    name: "scannerDisc",
    create: () =>
    {
        let full = true;
        return {
            origin,
            box: [-220, -110, 220, 110],
            read: ({ mode }) =>
            {
                full = mode === "full";
                return mode === "off" ? undefined : mode;
            },
            draw: pen =>
            {
                pen.shade(0, 0, 220, 0.35, 0.5);
                drawDisc(pen, full);
                drawOwnMark(pen);
            },
        };
    },
};

/** The scanner's parts in a look: all in one, or with the disc on the backdrop. */
export function scannerParts({ scanner }: Look, discBelow: boolean): { backdrop: HudPart[]; parts: HudPart[] }
{
    return { backdrop: discBelow ? [discPart] : [], parts: [scannerPart(scanner, discBelow)] };
}
