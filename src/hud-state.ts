import { radarShare } from "./hud-columns.ts";
import type { HudPart } from "./hud-part.ts";
import { sideBox, tapeOrigin, tapeReach } from "./hud-tapes.ts";
import { signed, speedReading } from "./readings.ts";

// The lines under the tapes: on the left the speed limit, flight assist, the drive and its boost;
// on the right the rate of climb, the body below and under it the radar altimeter's figure.

/** The first line's height below the tapes' middle, and the spacing of the lines. */
const under = tapeReach + 20;
const spacing = 20;
/** The most lines on the left: the limit, five states and the boost. */
const mostLines = 7;
/** The boost bar's width, and the steps it moves in, too fine to see. */
const boostWidth = 64;
const boostSteps = 500;

/** The speed limit, the flight's state and the combat drive's boost, a bar of the charge left. */
export const statePart: HudPart = {
    name: "state",
    create: () =>
    {
        let lines: readonly string[] = [];
        let boost: { charge: number; label: string; alpha: number } | null = null;
        return {
            origin: size => tapeOrigin(size, -1),
            box: sideBox(-1, -4, 150, under - 9, under + (mostLines - 1) * spacing + 12),
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                const limit = speedReading(flight.limit);
                lines = [`MAX ${limit.value} ${limit.unit}`, ...flight.states];
                boost = flight.boost && {
                    charge: Math.round(flight.boost.charge * boostSteps) / boostSteps,
                    label: flight.boost.cooling ? "COOLING" : flight.boost.active ? "BOOST ▶" : "BOOST",
                    alpha: flight.boost.cooling ? 0.5 : 1,
                };
                return JSON.stringify([lines, boost]);
            },
            draw: pen =>
            {
                lines.forEach((line, i) => { pen.text(line, 0, under + i * spacing, i === 0 ? 13 : 15, "hud", { align: "right" }); });
                if (!boost) {return;}
                const { charge, label, alpha } = boost;
                const y = under + lines.length * spacing;
                if (charge > 0) {pen.fill(path => { path.rect(-boostWidth, y - 4, boostWidth * charge, 6); }, "hud", 0.85 * alpha);}
                pen.line(path => { path.rect(-boostWidth, y - 4, boostWidth, 6); }, "hud", 1.2, { alpha });
                pen.text(label, -boostWidth - 8, y, 13, "hud", { align: "right", alpha });
            },
        };
    },
};

/** The rate of climb. */
export const climbPart: HudPart = {
    name: "climb",
    create: () =>
    {
        let climb = "";
        return {
            origin: size => tapeOrigin(size, 1),
            box: sideBox(1, -4, 130, under - 9.5, under + 9),
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                const rate = speedReading(flight.climb);
                climb = `V/S ${signed(rate)} ${rate.unit}`;
                return climb;
            },
            draw: pen => { pen.text(climb, 0, under, 13, "hud", { align: "left" }); },
        };
    },
};

/** The body below, and under it the height above the ground when it is low; no wider than that, clear of the ground map. */
export const bodyPart: HudPart = {
    name: "body",
    create: () =>
    {
        let [body, radar] = ["", ""];
        let alpha = 0;
        return {
            origin: size => tapeOrigin(size, 1),
            box: sideBox(1, -4, 93, under + spacing - 9.5, under + 2 * spacing + 6.5),
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                body = flight.body.toUpperCase();
                alpha = radarShare(flight.height);
                radar = alpha > 0 ? `RDR ${flight.height.toFixed(0)} m` : "";
                return `${body}|${radar}|${String(alpha)}`;
            },
            draw: pen =>
            {
                pen.text(body, 0, under + spacing, 15, "hud", { align: "left" });
                if (radar) {pen.text(radar, 0, under + 2 * spacing, 15, "hud", { align: "left", alpha });}
            },
        };
    },
};
