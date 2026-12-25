import type { HudPart } from "./hud-part.ts";

// The heading at the top of the window: a strip of compass marks moving past the nose, which fades
// out in space with the horizon.

/** The width of a degree, and how many degrees the strip reaches to each side. */
const perDegree = 7;
const reach = 30;
/** The steps it moves in, in degrees, and those it fades in, too fine to see. */
const finest = 0.01;
const fadeSteps = 100;

function label(degrees: number): string
{
    const whole = (degrees % 360 + 360) % 360;
    return { 0: "N", 90: "E", 180: "S", 270: "W" }[whole] ?? String(whole).padStart(3, "0");
}

/** The ship's heading. */
export const headingPart: HudPart = {
    name: "heading",
    create: () =>
    {
        let heading = 0;
        let alpha = 0;
        return {
            origin: ({ width }) => [width / 2, 62],
            box: [-reach * perDegree - 22, -32, reach * perDegree + 22, 36],
            read: ({ mode, flight }) =>
            {
                alpha = Math.round(flight.near * fadeSteps) / fadeSteps;
                if (mode !== "full" || alpha === 0) {return undefined;}
                heading = Math.round(flight.heading / finest) * finest;
                return `${heading.toFixed(2)} ${String(alpha)}`;
            },
            draw: pen =>
            {
                const first = Math.ceil((heading - reach) / 5) * 5;
                pen.line(path =>
                {
                    for (let mark = first; mark <= heading + reach; mark += 5)
                    {
                        const x = (mark - heading) * perDegree;
                        path.moveTo(x, 0);
                        path.lineTo(x, mark % 10 === 0 ? -10 : -6);
                    }
                    path.moveTo(-reach * perDegree, 0);
                    path.lineTo(reach * perDegree, 0);
                    path.moveTo(-7, 10);
                    path.lineTo(0, 2);
                    path.lineTo(7, 10);
                }, "hud", 1.5, { alpha });
                for (let mark = first; mark <= heading + reach; mark += 5)
                {
                    if (mark % 10 !== 0) {continue;}
                    const ending = Math.max(0, Math.min(1, (reach - Math.abs(mark - heading)) / 4));
                    pen.text(label(mark), (mark - heading) * perDegree, -20, 13, "hud", { alpha: alpha * ending });
                }
                pen.text(`${String(Math.round(heading) % 360).padStart(3, "0")}°`, 0, 22, 17, "hud", { alpha });
            },
        };
    },
};
