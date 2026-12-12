import { max, smoothstep, texture, uniform, uv, vec2, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { HalfFloatType, NodeMaterial, QuadMesh, RenderTarget, Vector2 } from "three/webgpu";

import { drawQuad, makeScreenOutput } from "./renderer.ts";

const strength = 0.2;

function quad(colour: Node): QuadMesh
{
    const material = new NodeMaterial();
    material.fragmentNode = colour;
    return new QuadMesh(material);
}

function target(): RenderTarget
{
    return new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
}

// Each level spreads the light over twice the radius. Filter on the way back up too,
// so a small light crossing a coarse texel doesn't reveal the grid.
function blur(source: RenderTarget, detail?: RenderTarget)
{
    const input = texture(source.texture);
    const step = uniform(new Vector2());
    const sample = (x: number, y: number) => input.sample(uv().add(step.mul(vec2(x, y)))).rgb;
    const spread = sample(-1, -1).add(sample(1, -1)).add(sample(-1, 1)).add(sample(1, 1)).mul(0.25);
    const colour = detail ? spread.mul(0.72).add(texture(detail.texture, uv()).rgb.mul(0.28)) : spread;
    const pass = quad(vec4(colour, 1));
    const result = target();
    const draw = (): void =>
    {
        const radius = detail ? 0.6 : 1;
        step.value.set(radius / source.width, radius / source.height);
        result.setSize(detail?.width ?? Math.ceil(source.width / 2), detail?.height ?? Math.ceil(source.height / 2));
        drawQuad(pass, result);
    };
    return { result, draw };
}

/** Adds soft halos to the linear picture before display conversion. The composite carries cloud transmission in alpha. */
export function makeBloom(scene: RenderTarget, composite: Node): (clouds: boolean) => void
{
    const compositePass = quad(composite);
    const cloudy = target();
    const picture = texture(cloudy.texture, uv());
    // Peak channel keeps saturated navigation lights. Only scene light that made it
    // through the clouds can bloom, even where the clouds themselves exceed white.
    const source = texture(scene.texture, uv()).rgb;
    const peak = max(source.r, max(source.g, source.b));
    const weight = smoothstep(1.05, 2, peak).mul(picture.a.clamp());
    // Keep the colour around white-hot cores and cap isolated specular spikes.
    const hue = source.div(peak.max(1));
    const energy = hue.mul(hue).mul(peak.min(6)).mul(weight);
    const bright = target();
    const extract = quad(vec4(energy, 1));

    const passes: ReturnType<typeof blur>[] = [];
    const levels = [];
    let current = bright;
    for (let i = 0; i < 5; i++)
    {
        const down = blur(current);
        passes.push(down);
        if (i > 0) {levels.push(current);}
        current = down.result;
    }
    for (const detail of levels.reverse())
    {
        const up = blur(current, detail);
        passes.push(up);
        current = up.result;
    }
    const glow = texture(current.texture, uv()).rgb.mul(strength);
    const screen = makeScreenOutput(vec4(picture.rgb.add(glow), 1));

    return clouds =>
    {
        if (clouds)
        {
            cloudy.setSize(scene.width, scene.height);
            drawQuad(compositePass, cloudy);
        }
        picture.value = clouds ? cloudy.texture : scene.texture;
        bright.setSize(Math.ceil(scene.width / 2), Math.ceil(scene.height / 2));
        drawQuad(extract, bright);
        for (const pass of passes) {pass.draw();}
        screen.render();
    };
}
