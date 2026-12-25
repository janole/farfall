import type { Quaternion } from "three/webgpu";
import { Vector3 } from "three/webgpu";

import { cannonSpeed, gunRange, leadTime } from "./lead.ts";
import type { HudPen } from "./looks.ts";
import { viewBearing } from "./renderer.ts";

// The lead indicator: a pipper where to point the nose so a cannon shot meets the locked contact,
// shown within gun range. It sits in the direction of the meeting point from the ship, as the nose
// mark does, so putting the nose mark on it aims; it turns bright when a shot along the nose would
// pass within the contact's size. The full HUD joins it to the contact with a faint dashed line.

/** What the lead needs: the contact's offset from the ship and velocity relative to it, and its size across, in metres. */
export interface LeadView {
    offset: Vector3;
    velocity: Vector3;
    span: number;
    /** Where the contact is seen, camera-relative. */
    position: Vector3;
}

// In HUD units.
const radius = 9;
const dot = 2;
/** The line stops this far short of both marks and is left out when they are closer than this. */
const lineGap = 16;

const meeting = new Vector3();
const nose = new Vector3();

function screen(position: Vector3): { x: number; y: number } | null
{
    const { x, y, ahead } = viewBearing(position);
    return ahead ? { x: x * innerWidth / 2, y: -y * innerHeight / 2 } : null;
}

function drawLink(pen: HudPen, from: { x: number; y: number }, to: { x: number; y: number }, s: number): void
{
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (length < 2 * lineGap * s) {return;}
    const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length];
    const [dash, space] = [5 * s, 4 * s];
    pen.line(path =>
    {
        for (let d = lineGap * s; d < length - lineGap * s; d += dash + space)
        {
            const end = Math.min(d + dash, length - lineGap * s);
            path.moveTo(from.x + ux * d, from.y + uy * d);
            path.lineTo(from.x + ux * end, from.y + uy * end);
        }
    }, "hudInk", 1.5 * s, { alpha: 0.65 });
}

/** Draws the lead pipper for a contact and the ship's orientation. */
export function drawLead(pen: HudPen, view: LeadView, orientation: Quaternion, s: number, full: boolean): void
{
    if (view.offset.length() > gunRange) {return;}
    if (leadTime(view.offset, view.velocity, cannonSpeed, meeting) === null) {return;}
    const at = screen(nose.copy(meeting).normalize());
    if (!at) {return;}
    nose.set(0, 0, -1).applyQuaternion(orientation);
    const miss = nose.angleTo(meeting) * meeting.length();
    const onTarget = miss < view.span / 2;
    if (full)
    {
        const contact = screen(view.position);
        if (contact) {drawLink(pen, contact, at, s);}
    }
    const role = onTarget ? "hudBright" : "hudInk";
    pen.line(path => { path.arc(at.x, at.y, radius * s, 0, 2 * Math.PI); }, role, (onTarget ? 2.4 : 1.8) * s);
    pen.fill(path => { path.arc(at.x, at.y, dot * s, 0, 2 * Math.PI); }, role);
}
