import assert from "node:assert/strict";
import { test } from "node:test";

import { Frustum, Matrix4, PerspectiveCamera, Quaternion, Sphere, Vector3 } from "three";

import { beyondHorizon, makeRoots, patchBudget, refine, triangleBudget } from "../src/quadtree.ts";
import { landable } from "../src/system.ts";
import { faceDirection, heightAt, patchTriangles } from "../src/terrain.ts";

// The quadtree's choice of levels must stay within the patch budget wherever the camera is, near
// every body. A frame draws the leaves in front of the horizon and inside the view, counted here
// with the game's camera (60° high, 16:9) looking level, a little down and straight down in eight
// headings.

const camera = new PerspectiveCamera(60, 16 / 9, 1, 10_000_000);
const frustum = new Frustum();
const sphere = new Sphere();
const projection = new Matrix4();
const yAxis = new Vector3(0, 1, 0);
const xAxis = new Vector3(1, 0, 0);

function eyeAbove(terrain, face, u, v, height)
{
    const [x, y, z] = faceDirection(face, u, v, [0, 0, 0]);
    const r = terrain.radius + heightAt(terrain, x, y, z, terrain.finestSpacing) + height;
    return { x: x * r, y: y * r, z: z * r };
}

function drawnLeaves(node, eye)
{
    if (beyondHorizon(node, eye)) {return 0;}
    sphere.center.set(node.centre.x - eye.x, node.centre.y - eye.y, node.centre.z - eye.z);
    sphere.radius = node.radius;
    if (!frustum.intersectsSphere(sphere)) {return 0;}
    if (!node.children) {return 1;}
    return node.children.reduce((sum, child) => sum + drawnLeaves(child, eye), 0);
}

// The most leaves any of the views from a position would draw.
function worstView(roots, eye)
{
    const up = new Vector3(eye.x, eye.y, eye.z).normalize();
    const level = new Quaternion().setFromUnitVectors(yAxis, up);
    let worst = 0;
    for (let heading = 0; heading < 8; heading++)
    {
        for (const pitch of [0, -0.3, -Math.PI / 2])
        {
            camera.quaternion.copy(level)
                .multiply(new Quaternion().setFromAxisAngle(yAxis, heading * Math.PI / 4))
                .multiply(new Quaternion().setFromAxisAngle(xAxis, pitch));
            camera.updateMatrixWorld();
            projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
            frustum.setFromProjectionMatrix(projection);
            worst = Math.max(worst, roots.reduce((sum, root) => sum + drawnLeaves(root, eye), 0));
        }
    }
    return worst;
}

function assertWithinBudget(patches, where)
{
    assert.ok(patches <= patchBudget, `${patches} patches ${where}, budget ${patchBudget}`);
    assert.ok(patches * patchTriangles <= triangleBudget, `${patches * patchTriangles} triangles ${where}, budget ${triangleBudget}`);
}

// Over the pole, inside a face, on a face edge and next to a cube corner, where patches crowd most.
const spots = [[2, 0, 0], [2, 0.3, 0.1], [2, 1, 0], [2, 0.999, 0.999], [4, -0.5, 0.7]];
const heights = [2, 50, 1000, 10_000, 100_000, 2_000_000];

for (const { name, index, terrain } of landable)
{
    test(`a fresh tree over ${name} stays within the patch budget at every height`, () =>
    {
        let peak = 0;
        for (const [face, u, v] of spots)
        {
            for (const height of heights)
            {
                const roots = makeRoots(index, terrain);
                const eye = eyeAbove(terrain, face, u, v, height);
                for (const root of roots) {refine(root, eye);}
                const patches = worstView(roots, eye);
                assertWithinBudget(patches, `${height} m above face ${face} at ${u}, ${v}`);
                peak = Math.max(peak, patches);
            }
        }
        assert.ok(peak > 100, `the tree splits near the ground (peak ${peak})`);
    });

    test(`a tree over ${name} carried down and back up stays within the budget and merges back`, () =>
    {
        const roots = makeRoots(index, terrain);
        const path = [];
        for (let height = 4_000_000; height > 50; height *= 0.8) {path.push(height);}
        path.push(50);
        let peak = 0;
        for (const height of [...path, ...path.toReversed()])
        {
            const eye = eyeAbove(terrain, 2, 0.999, 0.999, height);
            for (const root of roots) {refine(root, eye);}
            const patches = worstView(roots, eye);
            assertWithinBudget(patches, `${height.toFixed(0)} m up on the way`);
            peak = Math.max(peak, patches);
        }
        const eye = eyeAbove(terrain, 2, 0.999, 0.999, 4_000_000);
        const fresh = makeRoots(index, terrain);
        for (const root of fresh) {refine(root, eye);}
        const count = nodes => nodes.reduce((sum, node) => sum + 1 + count(node.children ?? []), 0);
        assert.equal(count(roots), count(fresh), "back in orbit the tree is as coarse as a fresh one");
        assert.ok(peak > 100);
    });
}
