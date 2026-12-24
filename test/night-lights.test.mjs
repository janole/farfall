import assert from "node:assert/strict";
import { test } from "node:test";

import { lightLayout, lightsOf, lightStride, silentFrom, worksFrom } from "../src/settlements/light-map.ts";
import { inset, isWorks, makeSiteMap } from "../src/settlements/sites.ts";
import { landable } from "../src/system.ts";
import { faceDirection } from "../src/terrain.ts";

const faces = [0, 1, 2, 3, 4, 5];

test("every lit site has a texel of its own that leads back to it, and abandoned ones have none", () =>
{
    for (const { name, terrain } of landable)
    {
        const map = makeSiteMap(terrain);
        // The bodies with only outposts have few sites, so all of them.
        const patch = ["earth", "desert"].includes(terrain.kind) ? { level: 2, x: 1, y: 2 } : { level: 0, x: 0, y: 0 };
        const sites = faces.flatMap(face => map.sitesInPatch({ face, ...patch }));
        const lit = sites.filter(({ state }) => state !== "abandoned");
        assert.ok(lit.length > 0 && lit.length < sites.length, name);
        const lights = lightsOf(terrain.kind, sites);
        assert.equal(lights.length, lit.length * lightStride);

        const { width, height, grids } = lightLayout(terrain.kind);
        const texels = new Set();
        for (const [n, site] of lit.entries())
        {
            const [column, row, x, y, radius, look] = lights.subarray(n * lightStride, (n + 1) * lightStride);
            assert.ok(column >= 0 && column < width && row >= 0 && row < height);
            texels.add(row * width + column);
            // As the shader reads it: the grid from the row, the face and the cell from the column.
            const { perFace, row: first } = grids.findLast(grid => row >= grid.row);
            const face = Math.floor(column / perFace);
            const across = [(column % perFace + 0.5 + x) / perFace, (row - first + 0.5 + y) / perFace];
            const at = faceDirection(face, 2 * across[0] - 1, 2 * across[1] - 1, []);
            const r = Math.hypot(site.centre.x, site.centre.y, site.centre.z);
            assert.ok(Math.hypot(at[0] * r - site.centre.x, at[1] * r - site.centre.y, at[2] * r - site.centre.z) < 1, `${name} ${site.kind} ${site.id}`);
            assert.ok(Math.max(Math.abs(x), Math.abs(y)) <= 0.5 - inset + 1e-6);
            assert.ok(Math.abs(radius - site.radius) < 0.01);
            assert.equal(look, site.society + (site.state === "silent" ? silentFrom : 0) + (isWorks(site.kind) ? worksFrom : 0));
        }
        assert.equal(texels.size, lit.length);
    }
});
