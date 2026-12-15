import { fill, stroke, write } from "./hud-pen.ts";
import { scannerCentre } from "./hud-scanner.ts";
import type { Role } from "./palette.ts";
import type { OwnVitals } from "./vitals.ts";

// The player's own shields, hull and heat as three bars right of the scanner. Each turns amber at
// its caution level and red at its critical one, and blinks for a moment when it crosses either.

/** A gauge's normal colour and the shares where it turns amber and red; heat warns going up, the others going down. */
interface Gauge {
    name: string;
    read: (vitals: OwnVitals) => number;
    role: Role;
    caution: number;
    critical: number;
    rising: boolean;
}

const gauges: readonly Gauge[] = [
    { name: "SHD", read: v => v.shield, role: "hudShield", caution: 0.3, critical: 0.001, rising: false },
    { name: "HULL", read: v => v.hull, role: "hud", caution: 0.5, critical: 0.25, rising: false },
    { name: "HEAT", read: v => v.heat, role: "hud", caution: 0.75, critical: 0.9, rising: true },
];

// In HUD units: the bars' left end from the scanner's centre, their size and spacing.
const barStart = 175;
const barWidth = 130;
const barHeight = 7;
const rowSpacing = 24;
/** How long a gauge blinks after it changes level, in milliseconds. */
const blinkTime = 900;

const levels = gauges.map(() => ({ level: 0, since: -Infinity }));

function level(gauge: Gauge, share: number): number
{
    if (gauge.rising) {return share >= gauge.critical ? 2 : share >= gauge.caution ? 1 : 0;}
    return share < gauge.critical ? 2 : share < gauge.caution ? 1 : 0;
}

/** Draws the player's shields, hull and heat. */
export function drawOwnStatus(vitals: OwnVitals, s: number): void
{
    const now = performance.now();
    const left = -innerWidth / 2 + (scannerCentre.left + barStart) * s;
    const middle = innerHeight / 2 - scannerCentre.bottom * s;
    gauges.forEach((gauge, i) =>
    {
        const share = Math.max(0, Math.min(1, gauge.read(vitals)));
        const state = levels[i];
        if (!state) {return;}
        const next = level(gauge, share);
        if (next !== state.level) {Object.assign(state, { level: next, since: now });}
        const role: Role = state.level === 2 ? "hudDanger" : state.level === 1 ? "hudCaution" : gauge.role;
        const blink = now - state.since < blinkTime && Math.floor((now - state.since) / 150) % 2 === 1 ? 0.35 : 1;
        const y = middle + (i - 1) * rowSpacing * s;
        const bar = left + 46 * s;
        write(gauge.name, left, y, { role, alpha: blink, size: 13.5 * s });
        if (share > 0) {fill(path => { path.rect(bar, y - barHeight / 2 * s, barWidth * share * s, barHeight * s); }, { role, alpha: 0.85 * blink });}
        stroke(path => { path.rect(bar, y - barHeight / 2 * s, barWidth * s, barHeight * s); }, { role, alpha: 0.7 * blink, size: 1.1 * s });
        write(`${String(Math.round(share * 100))}%`, bar + (barWidth + 8) * s, y, { role, alpha: blink, size: 13.5 * s });
    });
}
