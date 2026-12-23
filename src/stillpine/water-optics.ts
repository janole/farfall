import { dot, exp, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

// How light goes into water, is filtered on its way to the bed and back, and is thrown back by the
// surface. Absorption is per metre, in linear RGB. From Stillpine; see README.md.

type Float = Node<"float">;
type Vec3 = Node<"vec3">;

/** Linear RGB absorption per metre: clear water, and a forest lake's, brown with tannin, strongest at the blue end. The clear one is from rehan's Sierra Water (MIT, 263fa89). */
export const absorption = {
    clear: [0.298, 0.058, 0.044],
    humic: [0.36, 0.78, 1.65],
} as const;

const waterIndex = 1.333;

/** The share of light a water surface reflects, by the cosine between the view and its normal. */
export function waterFresnel(cosine: Float): Float
{
    return cosine.oneMinus().pow(5).mul(0.98).add(0.02);
}

/** The bed's colour under water: wetted, then dimmed by the skylight lost on the way down. */
export function wetBed(dry: Vec3, depth: Float, tint: Vec3): Vec3
{
    // Diffuse loss and underside return fit from rehan's Sierra Water (MIT, 263fa89).
    const tau = tint.add(0.03).mul(depth);
    const poly = tau.mul(29.6).add(2.62).mul(tau).add(5.83).mul(tau).add(1);
    const gain = poly.div(poly.sub(dry.min(0.81).mul(0.475)));
    return dry.mul(0.6).mul(gain).mul(exp(tau.negate()));
}

/** The share of the bed's light that comes back to an eye above the surface, by depth in metres and the view's cosine. */
export function transmitted(depth: Float, cosine: Float, tint: Vec3): Vec3
{
    const bent = cosine.mul(cosine).oneMinus().div(waterIndex ** 2).oneMinus().sqrt();
    // Scattering loss from Sierra Water by rehan (MIT, 263fa89), per metre.
    return exp(tint.add(0.22).mul(depth.div(bent)).negate());
}

/** What is seen in the water: its bed through it, and the light it scatters itself. */
export function throughWater(bed: Vec3, scatter: Vec3, depth: Float, cosine: Float, tint: Vec3): { colour: Vec3; clear: Float }
{
    const through = transmitted(depth, cosine, tint).toVar();
    return { colour: wetBed(bed, depth, tint).mul(through).add(scatter.mul(through.oneMinus())), clear: dot(through, vec3(1 / 3)) };
}
