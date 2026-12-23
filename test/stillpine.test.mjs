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
        for (const [, from] of text.matchAll(/(?:from|import) "([^"]+)"/g))
        {
            assert.ok(/^(three\/(webgpu|tsl)|\.\/[\w-]+\.ts)$/.test(from), `${name} imports ${from}`);
        }
    }
});

test("each says where it came from", () =>
{
    const readme = readFileSync(new URL("README.md", folder), "utf8");
    const rows = [...readme.matchAll(/^\| `([\w-]+\.ts)` \|/gm)].map(([, name]) => name);
    assert.deepEqual(rows.toSorted(), modules.toSorted());
});
