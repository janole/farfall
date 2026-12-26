import type { MapSheet } from "./sheet.ts";

// The sheets and pictures of a map that stays in place and is zoomed in steps. Each step has a sheet
// of its own. What a step lacks is asked for one thing at a time, always for the step shown now, so
// going quickly through several asks for none in between. Until it has come, the picture of another
// step stands in. The workers are handed in, so this runs in Node.

/** The painted sheet of a step. */
export interface StepPicture<Image> {
    sheet: MapSheet;
    image: Image;
    /** How it was painted; another key asks for another picture. */
    key: string;
}

/** What a map of steps needs from outside. */
export interface MapSource<Dress extends { key: string }, Image> {
    sheet: (reach: number) => Promise<MapSheet>;
    paint: (sheet: MapSheet, dress: Dress) => Promise<Image>;
    /** Lets go of a picture no longer needed. */
    drop: (image: Image) => void;
    /** Called when another picture has come. */
    changed: () => void;
}

/** Which of the reaches there are pictures for stands in for one: its own, else the nearest that reaches further, which covers the whole map, else the furthest. */
export function standIn(reaches: readonly number[], wanted: number): number | undefined
{
    const further = reaches.filter(reach => reach >= wanted);
    return further.length > 0 ? Math.min(...further) : reaches.length > 0 ? Math.max(...reaches) : undefined;
}

/** Keeps the pictures of one place until it is closed. */
export function makeMapPictures<Dress extends { key: string }, Image>(source: MapSource<Dress, Image>)
{
    const sheets = new Map<number, MapSheet>();
    const pictures = new Map<number, StepPicture<Image>>();
    const state: { wish: { reach: number; dress: Dress } | null; busy: boolean } = { wish: null, busy: false };

    const ready = ({ reach, dress }: { reach: number; dress: Dress }): boolean => pictures.get(reach)?.key === dress.key;
    const drop = (image: Image | undefined): void => { if (image !== undefined) {source.drop(image);} };
    const closed = (): boolean => state.wish === null;
    const work = async (): Promise<void> =>
    {
        if (state.busy) {return;}
        state.busy = true;
        while (state.wish && !ready(state.wish))
        {
            const { reach, dress } = state.wish;
            const sheet = sheets.get(reach);
            if (!sheet)
            {
                sheets.set(reach, await source.sheet(reach));
                continue;
            }
            const image = await source.paint(sheet, dress);
            if (closed())
            {
                source.drop(image);
                return;
            }
            drop(pictures.get(reach)?.image);
            pictures.set(reach, { sheet, image, key: dress.key });
            source.changed();
        }
        state.busy = false;
    };

    return {
        /** Says which step to show and how it is to be painted. */
        want: (reach: number, dress: Dress): void =>
        {
            state.wish = { reach, dress };
            void work();
        },
        /** The picture to show now, or null before the first; `waiting` while a better one is on its way. */
        shown: (): StepPicture<Image> & { waiting: boolean } | null =>
        {
            const { wish } = state;
            const picture = wish && pictures.get(standIn([...pictures.keys()], wish.reach) ?? 0);
            return picture ? { ...picture, waiting: !ready(wish) } : null;
        },
        /** Lets go of everything; what is still on its way is dropped when it comes. */
        close: (): void =>
        {
            state.wish = null;
            for (const { image } of pictures.values()) {source.drop(image);}
            pictures.clear();
            sheets.clear();
        },
    };
}
