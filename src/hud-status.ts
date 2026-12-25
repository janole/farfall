import type { HudPart } from "./hud-part.ts";
import { scannerCentre } from "./hud-scanner.ts";
import type { HudRole } from "./palette.ts";
import type { OwnVitals } from "./vitals.ts";

// The player's own shields, hull and heat as three bars right of the scanner. Each turns amber at
// its caution level and red at its critical one, and blinks for a moment when it crosses either.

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
    { name: "HULL", read: v => v.hull, role: "hud", caution: 0.5, critical: 0.25, rising: false },
    { name: "HEAT", read: v => v.heat, role: "hud", caution: 0.75, critical: 0.9, rising: true },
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

function level(gauge: Gauge, share: number): number
{
    if (gauge.rising) {return share >= gauge.critical ? 2 : share >= gauge.caution ? 1 : 0;}
    return share < gauge.critical ? 2 : share < gauge.caution ? 1 : 0;
}

/** The steps a bar moves in, too fine to see. */
const barSteps = 500;

/** The player's shields, hull and heat. */
export const statusPart: HudPart = {
    name: "status",
    create: () =>
    {
        const levels = gauges.map(() => ({ level: 0, since: -Infinity }));
        let bars: { name: string; role: HudRole; share: number; alpha: number }[] = [];
        return {
            origin: ({ height }) => [scannerCentre.left + barStart, height - scannerCentre.bottom],
            box: [-4, -rowSpacing - 14, barLeft + barWidth + 50, rowSpacing + 14],
            read: ({ mode, vitals, now }) =>
            {
                if (mode === "off") {return undefined;}
                bars = gauges.map((gauge, i) =>
                {
                    const share = Math.max(0, Math.min(1, gauge.read(vitals)));
                    const next = level(gauge, share);
                    let state = levels[i];
                    if (state?.level !== next) {levels[i] = state = { level: next, since: now };}
                    const role = next === 2 ? "hudDanger" : next === 1 ? "hudCaution" : gauge.role;
                    const blink = now - state.since < blinkTime && Math.floor((now - state.since) / 150) % 2 === 1;
                    return { name: gauge.name, role, share: Math.round(share * barSteps) / barSteps, alpha: blink ? 0.35 : 1 };
                });
                return JSON.stringify(bars);
            },
            draw: pen =>
            {
                bars.forEach(({ name, role, share, alpha }, i) =>
                {
                    const y = (i - 1) * rowSpacing;
                    pen.text(name, 0, y, 13.5, role, { align: "left", alpha });
                    if (share > 0) {pen.fill(path => { path.rect(barLeft, y - barHeight / 2, barWidth * share, barHeight); }, role, 0.85 * alpha);}
                    pen.line(path => { path.rect(barLeft, y - barHeight / 2, barWidth, barHeight); }, role, 1.1, { alpha: 0.7 * alpha });
                    pen.text(`${String(Math.round(share * 100))}%`, barLeft + barWidth + 8, y, 13.5, role, { align: "left", alpha });
                });
            },
        };
    },
};
