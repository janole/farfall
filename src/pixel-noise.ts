import { dot, floor, fract, mod, screenCoordinate, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

// Noise worked out per pixel in TSL, shared by the ground and what lies on it.

type Float = Node<"float">;
type Vec3 = Node<"vec3">;

// A hash of a lattice point to [0, 1) without sines, which lose precision on some GPUs.
function hash(p: Vec3): Float
{
    const r = fract(p.mul(0.1031));
    const q = r.add(dot(r, r.zyx.add(31.32)));
    return fract(q.x.add(q.y).mul(q.z));
}

/** Value noise in about [-1, 1] and its gradient, on a lattice that repeats every `period` cells. */
export function valueNoise(p: Vec3, period: number): { value: Float; slope: Vec3 }
{
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10));
    const du = f.mul(f).mul(f.sub(1)).mul(f.sub(1)).mul(30);
    const corner = (x: number, y: number, z: number): Float => hash(mod(i.add(vec3(x, y, z)), period));
    const [a, b, c, d, e, g, h, k] = [corner(0, 0, 0), corner(1, 0, 0), corner(0, 1, 0), corner(1, 1, 0), corner(0, 0, 1), corner(1, 0, 1), corner(0, 1, 1), corner(1, 1, 1)];
    const k1 = b.sub(a), k2 = c.sub(a), k3 = e.sub(a);
    const k4 = a.sub(b).sub(c).add(d), k5 = a.sub(c).sub(e).add(h), k6 = a.sub(b).sub(e).add(g);
    const k7 = a.negate().add(b).add(c).sub(d).add(e).sub(g).sub(h).add(k);
    const value = a.add(k1.mul(u.x)).add(k2.mul(u.y)).add(k3.mul(u.z)).add(k4.mul(u.x).mul(u.y)).add(k5.mul(u.y).mul(u.z)).add(k6.mul(u.z).mul(u.x)).add(k7.mul(u.x).mul(u.y).mul(u.z));
    const slope = du.mul(vec3(
        k1.add(k4.mul(u.y)).add(k6.mul(u.z)).add(k7.mul(u.y).mul(u.z)),
        k2.add(k5.mul(u.z)).add(k4.mul(u.x)).add(k7.mul(u.z).mul(u.x)),
        k3.add(k6.mul(u.x)).add(k5.mul(u.y)).add(k7.mul(u.x).mul(u.y)),
    ));
    return { value: value.mul(2).sub(1), slope: slope.mul(2) };
}

/** A fixed per-pixel threshold in [0, 1), spread evenly over the screen, so a cross-fade dissolves rather than wipes. */
export const dissolve = fract(fract(screenCoordinate.x.mul(0.067_11).add(screenCoordinate.y.mul(0.005_84))).mul(52.98));
