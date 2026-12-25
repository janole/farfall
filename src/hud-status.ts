import type { HudFrame, HudPart } from "./hud-part.ts";
import { scannerCentre } from "./hud-scanner.ts";
import type { HudPen } from "./looks.ts";
import type { HudRole } from "./palette.ts";
import type { OwnVitals } from "./vitals.ts";

// The player's own shields, hull and heat as three bars right of the scanner. Each turns amber at
// its caution level and red at its critical one, and blinks for a moment when it crosses either.
// The looks beside the green one draw the bars their own way and add a sign, so that the warning
// doesn't rest on the colour; the hologram has a gauge of its own in src/hud-hologram.ts.

/** A gauge's normal colour and the shares where it turns amber and red; heat warns going up, the others going down. */
interface Gauge {
    name: string;
    read: (vitals: OwnVitals) => number;
    role: HudRole;
    caution: number;
    critical: number;
    rising: boolean;
}

const gauges: readonly Gauge[] = [
    { name: "SHD", read: v => v.shield, role: "hudShield", caution: 0.3, critical: 0.001, rising: false },
    { name: "HULL", read: v => v.hull, role: "hudInk", caution: 0.5, critical: 0.25, rising: false },
    { name: "HEAT", read: v => v.heat, role: "hudInk", caution: 0.75, critical: 0.9, rising: true },
];

// In HUD units: the names' left end from the scanner's centre, the bars' size and the rows' spacing.
const barStart = 175;
/** Where the bars begin, right of their names. */
const barLeft = 46;
const barWidth = 130;
const barHeight = 7;
const rowSpacing = 24;
/** How long a gauge blinks after it changes level, in milliseconds. */
const blinkTime = 900;

function levelOf(gauge: Gauge, share: number): number
{
    if (gauge.rising) {return share >= gauge.critical ? 2 : share >= gauge.caution ? 1 : 0;}
    return share < gauge.critical ? 2 : share < gauge.caution ? 1 : 0;
}

/** The steps a bar moves in, too fine to see. */
const barSteps = 500;

/** What a gauge shows this frame. */
export interface GaugeView {
    name: string;
    role: HudRole;
    /** How much of it is lit, which runs up from nothing at the start. */
    share: number;
    percent: number;
    /** 0, 1 for caution or 2 for danger. */
    level: number;
    /** Dimmed for a moment, over and over, while it blinks. */
    alpha: number;
}

/** Sets up reading the gauges, which notes when one of them changes its level. */
export function readGauges(): (frame: HudFrame) => readonly GaugeView[]
{
    const levels = gauges.map(() => ({ level: 0, since: -Infinity }));
    return ({ vitals, now, sweep }) => gauges.map((gauge, i) =>
    {
        const share = Math.max(0, Math.min(1, gauge.read(vitals)));
        const level = levelOf(gauge, share);
        let state = levels[i];
        if (state?.level !== level) {levels[i] = state = { level, since: now };}
        const blink = now - state.since < blinkTime && Math.floor((now - state.since) / 150) % 2 === 1;
        return {
            name: gauge.name, role: level === 2 ? "hudDanger" : level === 1 ? "hudCaution" : gauge.role,
            share: Math.round(share * sweep * barSteps) / barSteps, percent: Math.round(share * 100), level, alpha: blink ? 0.35 : 1,
        };
    });
}

/** The player's shields, hull and heat, as thin bars. */
export const statusPart: HudPart = {
    name: "status",
    create: () =>
    {
        const read = readGauges();
        let bars: readonly GaugeView[] = [];
        return {
            origin: ({ height }) => [scannerCentre.left + barStart, height - scannerCentre.bottom],
            box: [-4, -rowSpacing - 14, barLeft + barWidth + 50, rowSpacing + 14],
            read: frame =>
            {
                if (frame.mode === "off") {return undefined;}
                bars = read(frame);
                return JSON.stringify(bars);
            },
            draw: pen =>
            {
                bars.forEach(({ name, role, share, percent, alpha }, i) =>
                {
                    const y = (i - 1) * rowSpacing;
                    pen.text(name, 0, y, 13.5, role, { align: "left", alpha });
                    if (share > 0) {pen.fill(path => { path.rect(barLeft, y - barHeight / 2, barWidth * share, barHeight); }, role, 0.85 * alpha);}
                    pen.line(path => { path.rect(barLeft, y - barHeight / 2, barWidth, barHeight); }, role, 1.1, { alpha: 0.7 * alpha });
                    pen.text(`${String(percent)}%`, barLeft + barWidth + 8, y, 13.5, role, { align: "left", alpha });
                });
            },
        };
    },
};

/** A gauge in words. */
export function gaugeText({ name, percent }: GaugeView): string
{
    return `${name} ${String(percent)} %`;
}

/** The sign for a gauge's level: a triangle for caution, a filled octagon for danger. */
export function drawWarning(pen: HudPen, level: number, x: number, y: number, alpha: number): void
{
    if (level === 1)
    {
        pen.line(path =>
        {
            path.moveTo(x, y - 8);
            path.lineTo(x + 9, y + 7);
            path.lineTo(x - 9, y + 7);
            path.closePath();
            path.moveTo(x, y - 2.5);
            path.lineTo(x, y + 1.5);
            path.moveTo(x, y + 3.6);
            path.lineTo(x, y + 4.8);
        }, "hudCaution", 2, { alpha });
    }
    if (level === 2)
    {
        pen.fill(path =>
        {
            for (let i = 0; i < 8; i++)
            {
                const angle = (i + 0.5) * Math.PI / 4;
                const [px, py] = [x + 10 * Math.cos(angle), y + 10 * Math.sin(angle)];
                if (i === 0) {path.moveTo(px, py);}
                else {path.lineTo(px, py);}
            }
            path.closePath();
        }, "hudDanger", alpha);
        pen.fill(path =>
        {
            path.rect(x - 1.3, y - 6, 2.6, 7);
            path.rect(x - 1.3, y + 3, 2.6, 2.6);
        }, "hudBright", alpha, false);
    }
}

/** Draws a gauge's bar from its left end, centred on y. */
type DrawBar = (pen: HudPen, view: GaugeView, y: number) => void;

/** The rows' spacing beside the scanner in the looks with signs, and where their bars, figures and signs are. */
const signRows = { spacing: 27, bar: 52, percent: 62 + barWidth, sign: 120 + barWidth };

/** The gauges as rows beside the scanner, each bar in the look's own shape. */
function rowsPart(drawBar: DrawBar): HudPart
{
    return {
        name: "status",
        create: () =>
        {
            const read = readGauges();
            let views: readonly GaugeView[] = [];
            return {
                origin: ({ height }) => [scannerCentre.left + barStart, height - scannerCentre.bottom],
                box: [-4, -signRows.spacing - 13, signRows.sign + 13, signRows.spacing + 13],
                read: frame =>
                {
                    if (frame.mode === "off") {return undefined;}
                    views = read(frame);
                    return JSON.stringify(views);
                },
                draw: pen =>
                {
                    views.forEach((view, i) =>
                    {
                        const y = (i - 1) * signRows.spacing;
                        const { name, role, percent, level, alpha } = view;
                        pen.text(name, 0, y, 15, role, { align: "left", alpha });
                        drawBar(pen, view, y);
                        pen.text(`${String(percent)} %`, signRows.percent, y, 15, role, { align: "left", alpha });
                        drawWarning(pen, level, signRows.sign, y, alpha);
                    });
                },
            };
        },
    };
}

/** The soft shade behind the rows. */
const rowsShade: HudPart = {
    name: "statusShade",
    create: () => ({
        origin: ({ height }) => [scannerCentre.left + barStart, height - scannerCentre.bottom],
        box: [-76, -80, 304, 80],
        read: ({ mode }) => mode === "off" ? undefined : "",
        draw: pen => { pen.shade(114, 0, 190, 0.75, 0.42); },
    }),
};

/** How many leaning segments the blend's bars have. */
const leaning = 13;

/** The blend's bars, of leaning segments. */
export const blendStatus = {
    backdrop: [rowsShade],
    parts: [rowsPart((pen, { role, share, alpha }, y) =>
    {
        const run = (first: number, last: number, strength: number): void =>
        {
            if (last <= first) {return;}
            pen.fill(path =>
            {
                for (let n = first; n < last; n++)
                {
                    const x = signRows.bar + barWidth * n / leaning;
                    path.moveTo(x + 4, y - 6);
                    path.lineTo(x + 11, y - 6);
                    path.lineTo(x + 7, y + 6);
                    path.lineTo(x, y + 6);
                    path.closePath();
                }
            }, role, strength * alpha);
        };
        const lit = Math.round(share * leaning);
        run(lit, leaning, 0.24);
        run(0, lit, 1);
    })],
} as const;

/** The rally sign's bars, blocks on a dark ground. */
export const rallyStatus = {
    backdrop: [rowsShade],
    parts: [rowsPart((pen, { role, share, alpha }, y) =>
    {
        pen.fill(path => { path.rect(signRows.bar, y - 7, barWidth, 14); }, "hudEdge", 0.85);
        if (share > 0) {pen.fill(path => { path.rect(signRows.bar + 2, y - 5, (barWidth - 4) * share, 10); }, role, alpha, false);}
    })],
} as const;
