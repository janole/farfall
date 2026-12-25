import type { HudPart } from "./hud-part.ts";
import { tapeOrigin, tapeReach } from "./hud-tapes.ts";
import { approachHeight } from "./trip.ts";

// The columns outside the tapes: the throttle lever beside the speed, the radar altimeter beside
// the altitude.

/** How far a column is from its tape's line. */
const offset = 122;
/** The throttle's zero, below the middle, so that there is more room ahead than astern. */
const zero = 60;
/** The radar altimeter shows from the approach down, and is all there at a fifth less. */
const radarTop = approachHeight;
const radarMarks = [50, 200, 500, 1000] as const;
/** The steps the columns move in, in HUD units, and those the radar fades in, too fine to see. */
const finest = 0.05;
const fadeSteps = 50;

function clamp(v: number, low: number, high: number): number
{
    return Math.max(low, Math.min(high, v));
}

/** How much of the radar altimeter shows at a height above the ground. */
export function radarShare(height: number): number
{
    return Math.round(clamp((radarTop - height) / (radarTop * 0.2), 0, 1) * fadeSteps) / fadeSteps;
}

/** The throttle lever: full ahead at the top, reverse below the long mark. */
export const throttlePart: HudPart = {
    name: "throttle",
    create: () =>
    {
        let end = zero;
        let label = "";
        return {
            origin: size =>
            {
                const [x, y] = tapeOrigin(size, -1);
                return [x - offset, y];
            },
            box: [-62, -tapeReach - 26, 17, tapeReach + 10],
            read: ({ mode, flight: { throttle } }) =>
            {
                if (mode !== "full") {return undefined;}
                end = zero - Math.round(throttle * (throttle >= 0 ? tapeReach + zero : tapeReach - zero) / finest) * finest;
                label = `THR ${(throttle * 100).toFixed(0)}%`;
                return `${label} ${end.toFixed(2)}`;
            },
            draw: pen =>
            {
                if (Math.abs(end - zero) > 0.5) {pen.fill(path => { path.rect(-8, Math.min(zero, end), 8, Math.abs(end - zero)); }, "hud", 0.85);}
                pen.line(path =>
                {
                    path.rect(-8, -tapeReach, 8, 2 * tapeReach);
                    path.moveTo(-14, zero);
                    path.lineTo(0, zero);
                    path.moveTo(-14, end);
                    path.lineTo(-22, end - 5);
                    path.lineTo(-22, end + 5);
                    path.closePath();
                }, "hud", 1.3);
                pen.text(label, 14, -(tapeReach + 16), 13, "hud", { align: "right" });
            },
        };
    },
};

/** Height above the ground as a column over hatched ground, finer towards the bottom. */
export const radarPart: HudPart = {
    name: "radar",
    create: () =>
    {
        const place = (h: number): number => tapeReach - 2 * tapeReach * Math.sqrt(clamp(h / radarTop, 0, 1));
        const ground = place(0);
        let level = ground;
        let alpha = 0;
        return {
            origin: size =>
            {
                const [x, y] = tapeOrigin(size, 1);
                return [x + offset, y];
            },
            box: [-15, -tapeReach - 8, 56, tapeReach + 10],
            read: ({ mode, flight: { height } }) =>
            {
                alpha = radarShare(height);
                if (mode !== "full" || alpha === 0) {return undefined;}
                level = Math.round(place(height) / finest) * finest;
                return `${level.toFixed(2)} ${String(alpha)}`;
            },
            draw: pen =>
            {
                pen.fill(path => { path.rect(0, level, 8, ground - level); }, "hud", alpha * 0.85);
                pen.line(path =>
                {
                    for (const mark of radarMarks)
                    {
                        path.moveTo(0, place(mark));
                        path.lineTo(14, place(mark));
                    }
                    path.rect(0, -tapeReach, 8, 2 * tapeReach);
                    for (let i = 0; i < 4; i++)
                    {
                        path.moveTo(i * 7 - 6, ground + 1);
                        path.lineTo(i * 7 - 12, ground + 8);
                    }
                }, "hud", 1.3, { alpha });
                for (const mark of radarMarks) {pen.text(String(mark), 18, place(mark), 11, "hud", { align: "left", alpha });}
            },
        };
    },
};
