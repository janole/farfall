import type { HudPen } from "./looks.ts";
import type { HudRole } from "./palette.ts";
import type { TrafficKind } from "./routes.ts";
import { isHostile } from "./routes.ts";

// What the HUD's marks in the world share: the brackets round one, its lines beside it, and the
// arrow with lines at the window's edge towards one out of view, all kept off the instruments and
// off each other. Places are in CSS pixels from the middle of the window, `s` is the size of a HUD
// unit. Nothing here knows the renderer, so it runs in Node.

/** The space kept free round the nose mark, half its width and height in HUD units. */
const sightClear = { x: 60, y: 45 };
/** Marks nearer the middle than this have their lines beside them, in HUD units. */
const middle = 200;
/** How far a name on a plate is raised over the lines under it, in HUD units. */
const plateLift = 4;

/** The colour of everything about a contact: pirates have their own. */
export function contactRole(kind: TrafficKind): HudRole
{
    return isHostile(kind) ? "hudHostile" : "hudTraffic";
}

/** Which side of its place a text is on. */
export type Align = "left" | "center" | "right";

/** Writes a mark's lines, the first larger, centred on a height. */
export function writeLines(pen: HudPen, lines: string[], x: number, y: number, align: Align, s: number, role: HudRole = "hudTarget"): void
{
    const { plates, marks: { text: { first, rest, spacing } } } = pen.style();
    lines.forEach((line, i) =>
    {
        const at = y + (i - (lines.length - 1) / 2) * spacing * s;
        if (i === 0 && plates) {pen.plate(line, x, at - plateLift * s, first * s, role, { align });}
        else {pen.text(line, x, at, (i === 0 ? first : rest) * s, role, { align });}
    });
}

/** A part of the HUD that is taken, in CSS pixels from the window's centre. */
export interface Rect {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

/** Whether two parts of the HUD cover each other. */
export function overlap(a: Rect, b: Rect): boolean
{
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** Whether a mark at px, py from the centre is far enough inside the window to be drawn there rather than as an edge arrow. */
export function inReach(px: number, py: number, s: number, { bottom }: EdgeLimits): boolean
{
    return Math.abs(px) <= innerWidth / 2 - 48 * s && py >= -(innerHeight / 2 - 100 * s) && py <= innerHeight / 2 - bottom * s;
}

/** How wide a mark's text gets: every figure counts as the widest, so that names don't move as a distance changes. */
export function lineWidth(pen: HudPen, line: string, size: number): number
{
    return pen.measure(line.replace(/\d/g, "0"), size);
}

function linesHeight(pen: HudPen, lines: string[], s: number): number
{
    return lines.length * pen.style().marks.text.spacing * s;
}

/** The room lines take that are aligned on x. */
export function linesRect(pen: HudPen, lines: string[], x: number, y: number, s: number, align: Align = "left"): Rect
{
    const { plates, marks: { text: { first, rest } } } = pen.style();
    const width = Math.max(...lines.map((line, i) => i === 0 && plates ? pen.measure(line, first * s, true) + first * s : lineWidth(pen, line, (i === 0 ? first : rest) * s)));
    const height = linesHeight(pen, lines, s);
    const left = align === "right" ? x - width : align === "center" ? x - width / 2 : x;
    return { left, right: left + width, top: y - height / 2 - (plates ? 3 * plateLift * s : 0), bottom: y + height / 2 };
}

/** How far a mark or its lines have to go down to stay below the key prompts. */
function belowPrompts(rect: Rect, { prompts }: EdgeLimits, s: number): number
{
    return prompts && overlap(rect, prompts) ? prompts.bottom + 6 * s - rect.top : 0;
}

/** How far a mark or its lines have to go up to stay above the instruments at the bottom, as a negative number. */
function aboveFeet(rect: Rect, { feet }: EdgeLimits, s: number): number
{
    return Math.min(0, ...feet.filter(foot => overlap(rect, foot)).map(foot => foot.top - 6 * s - rect.bottom));
}

/** How far lines have to go down to stay below the arc of a trip or the key prompts, or up to stay above an instrument at the bottom. */
export function outOfTheWay(rect: Rect, edge: EdgeLimits, s: number): number
{
    const { arc } = edge;
    return arc && overlap(rect, arc) ? arc.bottom + 6 * s - rect.top : belowPrompts(rect, edge, s) || aboveFeet(rect, edge, s);
}

// The height to centre the lines beside the mark on, moved above the nose mark (below when that
// leaves the window) when they would cover it, so the aim stays clear.
function clearOfSight(pen: HudPen, lines: string[], x: number, y: number, sight: { x: number; y: number } | null, s: number, align: Align): number
{
    if (!sight) {return y;}
    const [clearX, clearY] = [sightClear.x * s, sightClear.y * s];
    if (!overlap(linesRect(pen, lines, x, y, s, align), { left: sight.x - clearX, right: sight.x + clearX, top: sight.y - clearY, bottom: sight.y + clearY })) {return y;}
    const height = linesHeight(pen, lines, s);
    const above = sight.y - clearY - height / 2;
    return above - height / 2 > -innerHeight / 2 + 100 * s ? above : sight.y + clearY + height / 2;
}

/** Lines placed but not written yet. */
interface PlacedLines
{
    x: number;
    y: number;
    align: Align;
    rect: Rect;
}

/** Lines on a side of a mark, level with it as far as the nose mark, the arc, the prompts and the instruments at the bottom allow. */
function placeBeside(pen: HudPen, lines: string[], px: number, py: number, half: number, side: -1 | 1, s: number, edge: EdgeLimits, sight: { x: number; y: number } | null): PlacedLines
{
    const align = side > 0 ? "left" : "right";
    const x = px + side * (half + 12 * s);
    const beside = clearOfSight(pen, lines, x, py, sight, s, align);
    const y = beside + outOfTheWay(linesRect(pen, lines, x, beside, s, align), edge, s);
    return { x, y, align, rect: linesRect(pen, lines, x, y, s, align) };
}

/** Lines moved one way until they are clear of `taken`. */
function pushed(placed: PlacedLines, [dx, dy]: readonly [number, number], taken: readonly Rect[], s: number): PlacedLines
{
    let { x, y, rect } = placed;
    // One step takes them out of a box, into the next at worst.
    for (let tries = 0; tries < 3; tries++)
    {
        const covering = taken.filter(other => overlap(rect, other));
        if (covering.length === 0) {break;}
        const step = 6 * s + Math.max(...covering.map(other =>
            dx > 0 ? other.right - rect.left : dx < 0 ? rect.right - other.left : dy > 0 ? other.bottom - rect.top : rect.bottom - other.top));
        x += dx * step;
        y += dy * step;
        rect = { left: rect.left + dx * step, right: rect.right + dx * step, top: rect.top + dy * step, bottom: rect.bottom + dy * step };
    }
    return { ...placed, x, y, rect };
}

/** How far a place is from a part of the HUD. */
function distanceTo({ left, right, top, bottom }: Rect, x: number, y: number): number
{
    return Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
}

/** Lines under a mark, or over it near the bottom. */
function placeUnder(pen: HudPen, lines: string[], px: number, py: number, half: number, s: number, edge: EdgeLimits): PlacedLines
{
    const height = linesHeight(pen, lines, s);
    const under = py + half + 10 * s + height / 2;
    const free = under + height / 2 < innerHeight / 2 - edge.bottom * s && aboveFeet(linesRect(pen, lines, px, under, s, "center"), edge, s) === 0;
    const beside = free ? under : py - (half + 10 * s + height / 2);
    const room = linesRect(pen, lines, px, beside, s, "center");
    const y = beside + (belowPrompts(room, edge, s) || aboveFeet(room, edge, s));
    return { x: px, y, align: "center", rect: linesRect(pen, lines, px, y, s, "center") };
}

/**
 * Writes a mark's lines and returns the part of the HUD they take: beside the mark between the
 * tapes, clear of the ship below it and of the nose mark at `sight`; out past the tapes, under the
 * mark (over it near the bottom), so the lines never cross a tape. Where they would run into one of
 * the instruments in `taken`, they go to the nearest place clear of those, at its sides,
 * above or below.
 */
export function writeBeside(pen: HudPen, lines: string[], px: number, py: number, half: number, s: number, edge: EdgeLimits, sight: { x: number; y: number } | null, role: HudRole, taken: readonly Rect[] = []): Rect
{
    const inner = Math.abs(px) < middle * s;
    let placed = inner ? placeBeside(pen, lines, px, py, half, 1, s, edge, sight) : placeUnder(pen, lines, px, py, half, s, edge);
    const covered = ({ rect }: PlacedLines): boolean => taken.some(other => overlap(rect, other));
    if (covered(placed))
    {
        const start = placed;
        const others = [
            ...([-1, 1] as const).map(side => pushed(placeBeside(pen, lines, px, py, half, side, s, edge, sight), [side, 0], taken, s)),
            // Between the tapes, above and below are the nose mark and the ship.
            ...inner ? [] : ([[-1, 0], [1, 0], [0, -1], [0, 1]] as const).map(way => pushed(start, way, taken, s)),
        ];
        const free = others.filter(place => !covered(place) && place.rect.left > -innerWidth / 2 && place.rect.right < innerWidth / 2);
        placed = free.sort((a, b) => distanceTo(a.rect, px, py) - distanceTo(b.rect, px, py))[0] ?? placed;
    }
    writeLines(pen, lines, placed.x, placed.y, placed.align, s, role);
    return placed.rect;
}

/** Draws the look's brackets in the target's colour, shining in it where the look does. */
export function drawBrackets(pen: HudPen, x: number, y: number, half: number, s: number): void
{
    const { brackets, bracketWidth } = pen.style().marks;
    const shine = { glow: 0.6, glowRole: "hudTarget" } as const;
    if (brackets === "arcs")
    {
        pen.line(path =>
        {
            const [r, reach] = [half * 1.15, 0.42];
            for (let i = 0; i < 4; i++)
            {
                const middleAngle = (i + 0.5) * Math.PI / 2;
                path.moveTo(x + r * Math.cos(middleAngle - reach), y + r * Math.sin(middleAngle - reach));
                path.arc(x, y, r, middleAngle - reach, middleAngle + reach);
            }
        }, "hudTarget", bracketWidth * s, shine);
        return;
    }
    const corner = half * (brackets === "short" ? 0.32 : 0.45);
    const round = brackets === "rounded" ? Math.min(8 * s, corner) : 0;
    pen.line(path =>
    {
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
        {
            path.moveTo(x + sx * half, y + sy * (half - corner));
            path.lineTo(x + sx * half, y + sy * (half - round));
            if (round > 0) {path.quadraticCurveTo(x + sx * half, y + sy * half, x + sx * (half - round), y + sy * half);}
            path.lineTo(x + sx * (half - corner), y + sy * half);
        }
    }, "hudTarget", bracketWidth * s, shine);
}

function drawArrow(pen: HudPen, x: number, y: number, angle: number, s: number, role: HudRole): void
{
    pen.turned(x, y, angle, () =>
    {
        pen.fill(path =>
        {
            path.moveTo(arrowReach * s, 0);
            path.lineTo(-9 * s, 11 * s);
            path.lineTo(-3 * s, 0);
            path.lineTo(-9 * s, -11 * s);
            path.closePath();
        }, role);
    });
}

/** Where names and edge arrows may go: how far above the window's lower edge arrows stay and a lower left corner they keep out of, in HUD units, the box of a trip's arc and that of the key prompts at the top left, which both stay below, and those of instruments at the bottom, which arrows stay above or beside, in CSS pixels from the window's centre. */
export interface EdgeLimits {
    bottom: number;
    corner: { right: number; top: number } | null;
    arc: Rect | null;
    feet: readonly Rect[];
    prompts: Rect | null;
}

/** An arrow at the window's edge with its lines, placed but not drawn yet. */
interface EdgeMark
{
    x: number;
    y: number;
    /** Where the lines are aligned and centred. */
    label: { x: number; y: number; align: Align };
    /** The room both take together. */
    rect: Rect;
}

/** How far an arrow reaches from its place, in HUD units. */
const arrowReach = 14;
/** Two labels closer than this at the edge are told apart, and how far apart they are then, in HUD units. */
const labelRoom = { least: 8, wanted: 12 };

function markAt(pen: HudPen, x: number, y: number, angle: number, lines: string[], s: number): EdgeMark
{
    // On the side away from the edge, so it stays on screen.
    const [across, down] = [Math.cos(angle), Math.sin(angle)];
    const align = across > 0.4 ? "right" : across < -0.4 ? "left" : "center";
    const label = { x: x - across * 22 * s, y: y - down * (18 * s + linesHeight(pen, lines, s) / 2), align } as const;
    const { left, right, top, bottom } = linesRect(pen, lines, label.x, label.y, s, align);
    const reach = arrowReach * s;
    return { x, y, label, rect: { left: Math.min(left, x - reach), right: Math.max(right, x + reach), top: Math.min(top, y - reach), bottom: Math.max(bottom, y + reach) } };
}

// Places a mark within the limits: the arrow out of the corner along the edge it was on, right along
// the bottom, up the left side; and it and its lines off the arc, the key prompts and the instruments
// at the bottom: above them, or left of one in the right corner while the arrow is on the lower edge.
function withinLimits(pen: HudPen, x: number, y: number, angle: number, lines: string[], s: number, edge: EdgeLimits): EdgeMark
{
    const { bottom, corner, arc, feet } = edge;
    const low = innerHeight / 2 - bottom * s;
    if (corner && x < -innerWidth / 2 + corner.right * s && y > innerHeight / 2 - corner.top * s)
    {
        if (y >= low - 1) {x = -innerWidth / 2 + corner.right * s;}
        else {y = innerHeight / 2 - corner.top * s;}
    }
    if (arc && x > arc.left && x < arc.right && y < arc.bottom) {y = arc.bottom + 16 * s;}
    const onLow = y >= low - 1;
    const pastLeft = ({ left }: Rect): boolean => onLow && left > 0;
    for (const foot of feet) {if (!pastLeft(foot) && x > foot.left && x < foot.right) {y = Math.min(y, foot.top - 16 * s);}}
    const first = markAt(pen, x, y, angle, lines, s);
    const beyond = feet.filter(foot => pastLeft(foot) && first.rect.right > foot.left).map(foot => first.rect.right - foot.left + 6 * s);
    x -= Math.max(0, ...beyond);
    const mark = markAt(pen, x, y, angle, lines, s);
    const shift = belowPrompts(mark.rect, edge, s) || aboveFeet(mark.rect, edge, s);
    return shift === 0 ? mark : markAt(pen, x, y + shift, angle, lines, s);
}

/** Draws an arrow at the window's edge towards a point seen at px, py from the centre (behind the camera included), with lines next to it, and returns the room both take. Where that would run into `taken`, it moves along its edge towards the middle and keeps only its first line. */
export function drawEdge(pen: HudPen, px: number, py: number, lines: string[], s: number, edge: EdgeLimits, role: HudRole, taken: Rect | null = null): Rect
{
    const reachX = innerWidth / 2 - 48 * s;
    const top = innerHeight / 2 - 100 * s;
    const low = innerHeight / 2 - edge.bottom * s;
    // Straight behind has no direction on the screen; point down, the way a pitch-up turn goes.
    const [dx, dy] = Math.hypot(px, py) > 1e-6 ? [px, py] : [0, 1];
    const scale = Math.min(reachX / Math.abs(dx), (dy < 0 ? top : low) / Math.abs(dy));
    const angle = Math.atan2(dy, dx);
    const [x, y] = [dx * scale, dy * scale];
    const mark = withinLimits(pen, x, y, angle, lines, s, edge);
    const placed = taken && near(mark.rect, taken, labelRoom.least * s)
        ? slideOff(pen, x, y, angle, lines.slice(0, 1), s, edge, taken, Math.abs(x) >= reachX - 1)
        : { mark, lines };
    const { label, rect } = placed.mark;
    drawArrow(pen, placed.mark.x, placed.mark.y, angle, s, role);
    writeLines(pen, placed.lines, label.x, label.y, label.align, s, role);
    return rect;
}

function near(a: Rect, { left, right, top, bottom }: Rect, room: number): boolean
{
    return overlap(a, { left: left - room, right: right + room, top: top - room, bottom: bottom + room });
}

// Moves a mark along its edge towards the window's middle until it is clear of `taken`. The limits
// may push it back on the way, so it takes a second look.
function slideOff(pen: HudPen, x: number, y: number, angle: number, lines: string[], s: number, edge: EdgeLimits, taken: Rect, upright: boolean): { mark: EdgeMark; lines: string[] }
{
    let mark = withinLimits(pen, x, y, angle, lines, s, edge);
    for (let tries = 0; tries < 3 && near(mark.rect, taken, labelRoom.least * s); tries++)
    {
        const room = labelRoom.wanted * s;
        const { left, right, top, bottom } = mark.rect;
        if (upright) {y = mark.y + (y > 0 ? taken.top - bottom - room : taken.bottom - top + room);}
        else {x = mark.x + (x > 0 ? taken.left - right - room : taken.right - left + room);}
        mark = withinLimits(pen, x, y, angle, lines, s, edge);
    }
    return { mark, lines };
}
