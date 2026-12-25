import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";

// Reads just enough of a woff2 file for the tests: which characters it has and how wide they are.

const knownTags = ["cmap", "head", "hhea", "hmtx", "maxp", "name", "OS/2", "post", "cvt ", "fpgm", "glyf", "loca", "prep"];

/** The tables of a woff2 file by tag, as they are stored. */
function readTables(file)
{
    let at = 48;
    const number = () =>
    {
        let value = 0;
        for (;;)
        {
            const byte = file[at++];
            value = value * 128 + (byte & 127);
            if (byte < 128) {return value;}
        }
    };
    const entries = Array.from({ length: file.readUInt16BE(12) }, () =>
    {
        const flags = file[at++];
        const index = flags & 63;
        const tag = index === 63 ? file.toString("latin1", at, at += 4) : knownTags[index] ?? String(index);
        const version = flags >> 6;
        const whole = number();
        const changed = tag === "glyf" || tag === "loca" ? version !== 3 : version !== 0;
        return { tag, changed, length: changed ? number() : whole };
    });
    const data = brotliDecompressSync(file.subarray(at, at + file.readUInt32BE(20)));
    let start = 0;
    return Object.fromEntries(entries.map(({ tag, changed, length }) => [tag, { changed, data: data.subarray(start, start += length) }]));
}

/** The glyph of every character, from the table's part for Unicode's first plane. */
function readGlyphs(cmap)
{
    const glyphs = new Map();
    for (let i = 0; i < cmap.readUInt16BE(2); i++)
    {
        const table = cmap.subarray(cmap.readUInt32BE(4 + 8 * i + 4));
        if (table.readUInt16BE(0) !== 4) {continue;}
        const twice = table.readUInt16BE(6);
        for (let s = 0; s < twice; s += 2)
        {
            const [end, start, delta, range] = [14, 16 + twice, 16 + 2 * twice, 16 + 3 * twice].map(offset => table.readUInt16BE(offset + s));
            for (let code = start; code <= end && code < 0xffff; code++)
            {
                const glyph = range === 0 ? code : table.readUInt16BE(16 + 3 * twice + s + range + 2 * (code - start));
                if (glyph !== 0) {glyphs.set(String.fromCharCode(code), glyph + delta & 0xffff);}
            }
        }
    }
    return glyphs;
}

/** A typeface file: whether it has a character, and how wide a text is at size 1. */
export function readTypeface(url)
{
    const { cmap, head, hhea, hmtx } = readTables(readFileSync(new URL(url)));
    const glyphs = readGlyphs(cmap.data);
    const perEm = head.data.readUInt16BE(18);
    const measured = hhea.data.readUInt16BE(34);
    const advance = glyph =>
    {
        const i = Math.min(glyph, measured - 1);
        return hmtx.data.readUInt16BE(hmtx.changed ? 1 + 2 * i : 4 * i) / perEm;
    };
    return {
        has: sign => glyphs.has(sign),
        width: text => Array.from(text).reduce((sum, sign) => sum + (glyphs.has(sign) ? advance(glyphs.get(sign)) : 1), 0),
    };
}
