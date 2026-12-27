// Finds the resolution a machine can keep up with, from nothing but the time between frames, as
// both backends can tell that much. Slow frames lower it at once. Whether there is room for more
// can't be seen while the display's refresh holds the frames back, so a higher one is tried now
// and then, and less often each time it fails. Where fewer pixels don't help, because the main
// thread or the browser holds the frames up, the picture gets its pixels back.
// Pure, for the Node tests; Farfall and Stillpine use the same file.

/** What the resolution is chosen by; times in milliseconds. */
export const autoTable = {
    /** What each level has of the pixel ratio of the one above it, which makes about 0.7 of its pixels. */
    step: 0.84,
    /** The most pixels a picture starts with: a large laptop's screen. */
    startPixels: 6e6,
    /** With more pixels than this, frames should come at nearly 60 a second. With fewer the picture softens, which only a rate below 30 is worth. */
    sharpPixels: 3.7e6,
    /** The fewest pixels, about 1920 × 1080. */
    fewestPixels: 2e6,
    /** The longest mean frame time that is not slow, above `sharpPixels` and below. */
    slow: { sharp: 20, soft: 36 },
    /** Frames are judged together over at least this long and this many. */
    window: { time: 800, frames: 8 },
    /** Not judged after a change, while targets are made anew. */
    settle: 300,
    /** Longer ones are a pause of the page, not a frame. */
    longestFrame: 500,
    /** How long all has to go well before more pixels are tried, at first and at most. */
    wait: { first: 8000, most: 120_000 },
    /** A frame time up to this may be the display's refresh, with the GPU's own hidden behind it. */
    refresh: 17.5,
    /** Lowering has to bring the frame time below this share by the time half the pixels are gone. */
    gain: 0.9,
} as const;

/** The picture's size in CSS pixels and the most device pixels it may have for each. */
export interface FullPicture {
    width: number;
    height: number;
    ratio: number;
}

/** Chooses the device pixels per CSS pixel while frames are drawn. */
export interface AutoResolution {
    /** The pixel ratio to draw with. */
    ratio: () => number;
    /** Takes a new size; the same one changes nothing. */
    fit: (full: FullPicture) => void;
    /** Takes the time since the last frame; true if the ratio has changed. */
    frame: (ms: number) => boolean;
    /** Forgets the frames being judged, after a break or while frames are slow on purpose. */
    rest: () => void;
}

const { step, startPixels, sharpPixels, fewestPixels, slow, window: judged, settle, longestFrame, wait, refresh, gain } = autoTable;

/** The pixel ratios to choose from, highest first. */
export function resolutionLevels({ width, height, ratio }: FullPicture): number[]
{
    const lowest = Math.sqrt(fewestPixels / Math.max(width * height, 1));
    const levels = [ratio];
    for (let next = ratio * step; next > lowest; next *= step) {levels.push(next);}
    if (lowest < ratio) {levels.push(lowest);}
    return levels;
}

/** The mean without the slowest tenth, which are hitches. Not the median, as frames that miss every other refresh come at two speeds. */
function typical(times: readonly number[]): number
{
    const sorted = [...times].sort((a, b) => a - b);
    const kept = sorted.slice(0, Math.ceil(sorted.length * 0.9));
    return kept.reduce((sum, ms) => sum + ms, 0) / kept.length;
}

/** Starts at a middle resolution on a large picture, at the full one on others. */
export function createAutoResolution(first: FullPicture): AutoResolution
{
    let full = first;
    let levels = resolutionLevels(full);
    let level = 0;
    let times: number[] = [];
    let spent = 0;
    let settling: number = settle;
    /** How long frames have been fast enough, and how long that has to last. */
    let steady = 0;
    let patience: number = wait.first;
    /** Whether the level is a higher one that has yet to last. */
    let trial = false;
    /** Where lowering began and how slow frames were there. */
    let descent: { level: number; ms: number } | null = null;
    /** Time left in which slow frames are put up with, as fewer pixels didn't help. */
    let resigned = 0;

    const pixels = (at: number): number => full.width * full.height * (levels[at] ?? 0) ** 2;
    const limit = (at: number): number => pixels(at) > sharpPixels ? slow.sharp : slow.soft;
    const start = (): void =>
    {
        levels = resolutionLevels(full);
        level = Math.max(0, levels.findIndex((_, at) => pixels(at) <= startPixels));
        trial = false;
        descent = null;
        resigned = 0;
        steady = 0;
        patience = wait.first;
    };
    const rest = (): void =>
    {
        times = [];
        spent = 0;
        settling = settle;
    };
    const change = (to: number): boolean =>
    {
        level = to;
        steady = 0;
        rest();
        return true;
    };
    const waitLonger = (): void => { patience = Math.min(patience * 2, wait.most); };
    const helped = (ms: number): boolean => !descent || ms <= descent.ms * gain;
    /** Back to where lowering began, to put up with it for a while. */
    const giveUp = (before: number): boolean =>
    {
        descent = null;
        waitLonger();
        resigned = patience;
        return change(before);
    };

    const lower = (ms: number): boolean =>
    {
        steady = 0;
        if (resigned > 0) {return false;}
        if (trial)
        {
            trial = false;
            waitLonger();
            return change(level + 1);
        }
        if (descent && pixels(level) <= pixels(descent.level) / 2 && !helped(ms)) {return giveUp(descent.level);}
        if (level === levels.length - 1) {return false;}
        descent ??= { level, ms };
        // As if all the time went by pixels. Some doesn't, so this rarely goes too far.
        const enough = pixels(level) * Math.max(limit(level) / ms, 0.35);
        const found = levels.findIndex((_, at) => at > level && pixels(at) <= enough);
        // Not past the first level that may be slower.
        const soft = levels.findIndex((_, at) => at > level && pixels(at) <= sharpPixels);
        return change(Math.min(...[found, soft, levels.length - 1].filter(at => at > level)));
    };
    const raise = (ms: number): boolean =>
    {
        // Only fast enough because a softer picture may be slower.
        if (descent && ms > slow.sharp && !helped(ms)) {return giveUp(descent.level);}
        descent = null;
        if (trial && steady >= wait.first)
        {
            trial = false;
            patience = wait.first;
        }
        if (level === 0 || steady < patience) {return false;}
        const next = level - 1;
        const expected = ms * pixels(next) / pixels(level);
        if (ms > refresh && expected > limit(next)) {return false;}
        trial = true;
        return change(next);
    };
    start();

    return {
        ratio: () => levels[level] ?? full.ratio,
        fit: next =>
        {
            if (next.width === full.width && next.height === full.height && next.ratio === full.ratio) {return;}
            full = next;
            start();
            rest();
        },
        frame: ms =>
        {
            if (ms > longestFrame) {return false;}
            if (settling > 0)
            {
                settling -= ms;
                return false;
            }
            times.push(ms);
            spent += ms;
            if (spent < judged.time || times.length < judged.frames) {return false;}
            const mean = typical(times);
            steady += spent;
            resigned = Math.max(0, resigned - spent);
            times = [];
            spent = 0;
            return mean > limit(level) ? lower(mean) : raise(mean);
        },
        rest,
    };
}
