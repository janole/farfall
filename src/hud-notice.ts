import type { HudPart } from "./hud-part.ts";
import { arcBottom } from "./hud-trip.ts";

// The notice line: what a key or the game just changed, over the middle for a moment, also with
// the rest of the HUD off. It makes way for the arc of a trip.

/** How long a notice shows, and how much of that it fades out over, in milliseconds. */
const showTime = 2200;
const fadeTime = 500;
/** The steps it fades in, so that a frame without a visible change draws nothing. */
const fadeSteps = 40;

/** The latest notice. */
export const noticePart: HudPart = {
    name: "notice",
    create: () =>
    {
        let text = "";
        let alpha = 1;
        let lowered = false;
        return {
            origin: ({ width, height }) => [width / 2, lowered ? arcBottom + 18 : height / 2 - 250],
            // Room for about 100 letters.
            box: [-620, -18, 620, 18],
            read: ({ mode, notice, now, trip: { trip } }) =>
            {
                const left = notice.at + showTime - now;
                if (left <= 0 || !notice.text) {return undefined;}
                lowered = mode === "full" && trip !== null;
                text = notice.text;
                alpha = Math.min(1, Math.ceil(left / fadeTime * fadeSteps) / fadeSteps);
                return `${text} ${String(alpha)}`;
            },
            draw: pen => { pen.text(text, 0, 0, 20, "hud", { alpha }); },
        };
    },
};
