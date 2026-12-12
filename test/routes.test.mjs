import assert from "node:assert/strict";
import { test } from "node:test";

import { Vector3 } from "three/webgpu";

import { sampleRoute, trafficRoutes } from "../src/routes.ts";
import { groundHeight, home, planets, surfaceDistance } from "../src/system.ts";

test("traffic repeats after a circuit, regardless of earlier visits", () =>
{
    const routes = trafficRoutes();
    assert.deepEqual(routes, trafficRoutes());
    for (const route of routes)
    {
        const position = new Vector3();
        const heading = new Vector3();
        sampleRoute(route, 123, position, heading);
        const first = position.clone();
        sampleRoute(route, 123.001, position);
        assert.ok(position.sub(first).normalize().dot(heading) > 0.999);
        sampleRoute(route, 123 + 2 * Math.PI / route.rate, position);
        assert.ok(position.distanceTo(first) < 0.00001);
    }
});

test("orbital gravity supplies the centripetal acceleration and every route clears the ground", () =>
{
    for (const route of trafficRoutes())
    {
        const position = new Vector3();
        for (let i = 0; i < 360; i++)
        {
            sampleRoute(route, (i * Math.PI / 180 - route.phase) / route.rate, position);
            const height = surfaceDistance(home, position);
            if (route.kind === "Aircraft")
            {
                assert.ok(height - groundHeight(home, position) > 250);
            }
            else if (route.kind === "Freighter")
            {
                for (const planet of planets) {assert.ok(surfaceDistance(planet, position) > 190_000);}
            }
            else
            {
                const radius = height + home.radius;
                assert.ok(height > home.atmosphere.top);
                assert.ok(Math.abs(radius * route.rate ** 2 - home.gravity * (home.radius / radius) ** 2) < 1e-8);
            }
        }
    }
});
