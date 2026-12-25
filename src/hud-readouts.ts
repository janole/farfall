import type { HudPart } from "./hud-part.ts";
import { distanceReading, speedReading } from "./readings.ts";

// The minimal HUD's two numbers: the speed left of the middle, the height above the ground right of it.

/** How far the numbers are from the middle. */
const offset = 310;

/** The speed and the height above the ground, instead of the tapes. */
export const readoutsPart: HudPart = {
    name: "readouts",
    create: () =>
    {
        let [speed, height] = ["", ""];
        return {
            origin: ({ width, height: high }) => [width / 2, high / 2],
            box: [-offset - 200, -14, offset + 200, 14],
            read: ({ mode, flight }) =>
            {
                if (mode !== "minimal") {return undefined;}
                const [fast, above] = [speedReading(flight.speed), distanceReading(flight.height)];
                speed = `${fast.value} ${fast.unit}`;
                height = `${above.value} ${above.unit}`;
                return `${speed}|${height}`;
            },
            draw: pen =>
            {
                pen.text(speed, -offset, 0, 17, "hud", { align: "right" });
                pen.text(height, offset, 0, 17, "hud", { align: "left" });
            },
        };
    },
};
