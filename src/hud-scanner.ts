import type { Quaternion } from "three/webgpu";
import { Vector3 } from "three/webgpu";

import { fill, stroke, write } from "./hud-pen.ts";
import { scannerRange } from "./readings.ts";
import type { Contact } from "./traffic.ts";

// The 3D scanner in the HUD's lower left corner: a tilted disc in the ship's own level, its nose
// towards the far rim, with every nearby contact placed on it by bearing and range and raised on
// a stalk to its height above or below that level: a filled mark above, a hollow one below, the
// locked contact boxed. The range steps through fixed scales to keep the locked or nearest
// contact well inside the rim, and only steps back in once it is clearly nearer, so marks don't
// jump to and fro. Contacts past the rim sit on it, dimmed.

// Sizes in HUD units (CSS pixels in a 1600 x 900 window, scaled with it), from the lower left corner.
/** The disc's centre from the window's left and bottom edges, and its half width and half depth. */
export const scannerCentre = { left: 235, bottom: 100 };
const halfWidth = 150;
const halfDepth = 48;
/** A stalk's length for a contact as far above the level as the rim is away, and the longest stalk. */
const stalkScale = 62;
const stalkReach = 44;
const markSize = 7;

let scale = 2000;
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
}

function drawDisc(x: number, y: number, s: number, full: boolean): void
{
    const [w, d] = [halfWidth * s, halfDepth * s];
    fill(path => { path.ellipse(x, y, w, d, 0, 0, 2 * Math.PI); }, { role: "hudEdge", alpha: 0.6 });
    stroke(path =>
    {
        path.ellipse(x, y, w, d, 0, 0, 2 * Math.PI);
        // A notch at the far rim, where the nose points.
        path.moveTo(x - 6 * s, y - d - 6 * s);
        path.lineTo(x, y - d);
        path.lineTo(x + 6 * s, y - d - 6 * s);
    }, { alpha: 0.6, size: 1.4 * s });
    if (!full) {return;}
    stroke(path =>
    {
        path.ellipse(x, y, w / 2, d / 2, 0, 0, 2 * Math.PI);
        path.moveTo(x - w, y);
        path.lineTo(x + w, y);
        path.moveTo(x, y - d);
        path.lineTo(x, y + d);
    }, { alpha: 0.35, size: 1 * s });
    // The forward quarter's edges, out to the rim.
    stroke(path =>
    {
        for (const side of [-1, 1])
        {
            path.moveTo(x, y);
            path.lineTo(x + side * w * Math.SQRT1_2, y - d * Math.SQRT1_2);
        }
    }, { alpha: 0.6, size: 1 * s });
    write(`${String(scale / 1000)} km`, x - w * 0.86, y - d - 8 * s, { alpha: 0.8, size: 12 * s, align: "left" });
}

function drawOwnMark(x: number, y: number, s: number): void
{
    fill(path =>
    {
        path.moveTo(x, y - 5 * s);
        path.lineTo(x + 4 * s, y + 3 * s);
        path.lineTo(x - 4 * s, y + 3 * s);
        path.closePath();
    }, { alpha: 0.9 });
}

function drawContact(x: number, y: number, rise: number, locked: boolean, alpha: number, s: number): void
{
    const top = y - rise;
    const half = markSize / 2 * s;
    const role = "hudTraffic";
    stroke(path =>
    {
        path.moveTo(x, y);
        path.lineTo(x, top);
        path.moveTo(x - 2.5 * s, y);
        path.lineTo(x + 2.5 * s, y);
    }, { role, alpha: alpha * 0.7, size: 1.2 * s });
    if (rise >= 0) {fill(path => { path.rect(x - half, top - half, 2 * half, 2 * half); }, { role, alpha });}
    else {stroke(path => { path.rect(x - half, top - half, 2 * half, 2 * half); }, { role, alpha, size: 1.4 * s });}
    if (!locked) {return;}
    const [box, corner] = [half + 4 * s, 3.5 * s];
    stroke(path =>
    {
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
        {
            path.moveTo(x + sx * box, top + sy * (box - corner));
            path.lineTo(x + sx * box, top + sy * box);
            path.lineTo(x + sx * (box - corner), top + sy * box);
        }
    }, { role, size: 1.6 * s });
}

/** Draws the scanner; the minimal HUD leaves out its rings and range. */
export function drawScanner(view: ScannerView, s: number, full: boolean): void
{
    const x = -innerWidth / 2 + scannerCentre.left * s;
    const y = innerHeight / 2 - scannerCentre.bottom * s;
    const lockedContact = view.contacts.find(contact => contact.route.id === view.locked);
    const nearest = Math.min(...view.contacts.map(contact => contact.distance));
    const focus = lockedContact?.distance ?? nearest;
    if (Number.isFinite(focus)) {scale = scannerRange(scale, focus);}
    drawDisc(x, y, s, full);
    right.set(1, 0, 0).applyQuaternion(view.orientation);
    ahead.set(0, 0, -1).applyQuaternion(view.orientation);
    up.set(0, 1, 0).applyQuaternion(view.orientation);
    // Behind first, so marks nearer the viewer cover those further off.
    const placed = view.contacts.map(contact =>
    {
        offset.subVectors(contact.position, view.ship).divideScalar(scale);
        const [across, along, above] = [offset.dot(right), offset.dot(ahead), offset.dot(up)];
        const flat = Math.hypot(across, along);
        const shrinkTo = flat > 1 ? 1 / flat : 1;
        return {
            x: x + across * shrinkTo * halfWidth * s,
            y: y - along * shrinkTo * halfDepth * s,
            rise: Math.max(-stalkReach, Math.min(stalkReach, above * shrinkTo * stalkScale)) * s,
            alpha: flat > 1 ? 0.45 : 1,
            locked: contact === lockedContact,
        };
    }).sort((a, b) => a.y - b.y);
    drawOwnMark(x, y, s);
    for (const mark of placed) {drawContact(mark.x, mark.y, mark.rise, mark.locked, mark.alpha, s);}
}
