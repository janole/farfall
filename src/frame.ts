import { texture, uv, vec4 } from "three/tsl";
import type { RenderTarget } from "three/webgpu";
import { HalfFloatType, RenderTarget as Target } from "three/webgpu";

import { makeBloom } from "./bloom.ts";
import type { CloudDebug } from "./cloud-layer.ts";
import { features } from "./features.ts";
import { canvas, drawQuad, makeSceneTarget, makeScreenOutput, renderInto, screenQuad } from "./renderer.ts";
import { cloudDebugShown, clouds, cloudsDrawn } from "./sky.ts";

// One frame on the screen: the scene drawn into a target of its own, the clouds' passes laid over it
// where the sky has clouds, bloom, and the display's colours. Clouds and bloom are features, and
// without them their passes are never made.

// Made at the first frame: the shaders depend on what the started renderer can do.
function makePasses()
{
    const scene = makeSceneTarget();
    const cloudPasses = clouds?.passes(scene);
    const composed = new Target(1, 1, { type: HalfFloatType, depthBuffer: false });
    /** The scene with its clouds, or the scene alone where there are none. */
    const picture = texture(scene.texture, uv());
    const bloom = features.bloom ? makeBloom(scene, picture) : null;
    return {
        scene,
        cloudy: cloudPasses ? { ...cloudPasses, composed, quad: screenQuad(cloudPasses.picture("off")) } : null,
        picture,
        bloom,
        screen: makeScreenOutput(vec4(bloom ? picture.rgb.add(bloom.glow) : picture.rgb, 1)),
    };
}

let passes: ReturnType<typeof makePasses> | null = null;
let debugScreen: ReturnType<typeof makeScreenOutput> | null = null;
let debugShown: CloudDebug = "off";

function fitCanvas(scene: RenderTarget): void
{
    scene.setSize(Math.max(canvas.width, 1), Math.max(canvas.height, 1));
}

/** Draws the scene, its clouds and bloom; a cloud debug view is shown as it is, without bloom. */
export function drawFrame(): void
{
    passes ??= makePasses();
    const { scene, picture, bloom, screen } = passes;
    const cloudy = cloudsDrawn() ? passes.cloudy : null;
    const view = cloudDebugShown();
    fitCanvas(scene);
    if (!cloudy) {clouds?.reset();}
    cloudy?.before(view);
    renderInto(scene);
    cloudy?.after();
    if (cloudy && view !== "off")
    {
        if (!debugScreen) {debugScreen = makeScreenOutput(cloudy.picture(view));}
        else if (view !== debugShown) {debugScreen.show(cloudy.picture(view));}
        debugShown = view;
        debugScreen.render();
        return;
    }
    if (cloudy)
    {
        cloudy.composed.setSize(scene.width, scene.height);
        drawQuad(cloudy.quad, cloudy.composed);
    }
    picture.value = cloudy ? cloudy.composed.texture : scene.texture;
    bloom?.draw();
    screen.render();
}
