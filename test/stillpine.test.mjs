import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const folder = new URL("../src/stillpine/", import.meta.url);
const modules = readdirSync(folder).filter(name => name.endsWith(".ts"));

test("the modules from Stillpine need nothing from the game", () =>
{
    assert.ok(modules.length > 0);
    for (const name of modules)
    {
        const text = readFileSync(new URL(name, folder), "utf8");
        for (const [, from] of text.matchAll(/\b(?:from |import |import\()"([^"]+)"/g))
        {
            assert.ok(/^(three\/(webgpu|tsl)|jolt-physics\/wasm|\.\/[\w-]+\.ts)$/.test(from), `${name} imports ${from}`);
        }
        // Loaded at the start, Jolt would hold up a game that begins in flight.
        assert.doesNotMatch(text, /^import (?!type ).*"jolt-physics/m, `${name} loads Jolt with the page`);
    }
});

test("each says where it came from", () =>
{
    const readme = readFileSync(new URL("README.md", folder), "utf8");
    const rows = [...readme.matchAll(/^\| (`[^|]+`) \|/gm)].flatMap(([, names]) => [...names.matchAll(/`([\w-]+\.ts)`/g)].map(([, name]) => name));
    assert.deepEqual(rows.toSorted(), modules.toSorted());
});
