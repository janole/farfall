import { attribute, cameraWorldMatrix, cross, Discard, dot, float, Fn, fract, max, mix, mod, normalize, positionGeometry, pow, renderGroup, smoothstep, sqrt, uniform, varying, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { BufferAttribute, BufferGeometry, Color, MeshBasicNodeMaterial } from "three/webgpu";

import { clock } from "../clock.ts";
import type { Role } from "../palette.ts";
import { color } from "../palette.ts";
import { valueNoise } from "../pixel-noise.ts";
import { daylight, sunUp, toSun, upwards } from "../surroundings.ts";
import type { WorksPlume } from "./works.ts";

// Steam and smoke over works: puffs that leave a mouth one after another, rise, spread, lean with
// the wind and thin out, all a function of the scene's time. Each is a square that faces the
// camera, with ragged edges from noise and lit by the sun as if it were round. A site's plumes are
// one mesh.

/** Puffs in the air at a time, per plume. */
const puffs = 24;
/** A puff this dense counts as being there. */
const marked = 0.2;
/** The horizontal way the wind blows is square to this and to straight up. */
const crosswind = vec3(0.3, 0.1, 0.95);

const seconds = uniform(0).setGroup(renderGroup);
const colours = { steam: uniform(new Color(color("steam"))), low: uniform(new Color(color("cloudGold"))), high: uniform(new Color(color("sunlight"))) };

/** Sets the time the puffs are at; call once per frame. */
export function updatePlumes(): void
{
    seconds.value = clock.play;
}

/** The mesh of a site's plumes. */
export function makePlumeGeometry(plumes: readonly WorksPlume[]): BufferGeometry
{
    const count = plumes.length * puffs;
    const [position, corner, puff, smoky] = [new Float32Array(count * 12), new Float32Array(count * 8), new Float32Array(count * 12), new Float32Array(count * 4)];
    const indices = new Uint32Array(count * 6);
    plumes.forEach(({ at, kind, radius, rise }, p) =>
    {
        for (let k = 0; k < puffs; k++)
        {
            const n = p * puffs + k;
            // Plumes beside each other are out of step.
            const phase = k / puffs + p * 0.618;
            for (let c = 0; c < 4; c++)
            {
                position.set(at, n * 12 + c * 3);
                puff.set([phase, radius, rise], n * 12 + c * 3);
            }
            corner.set([-1, -1, 1, -1, -1, 1, 1, 1], n * 8);
            smoky.fill(kind === "smoke" ? 1 : 0, n * 4, n * 4 + 4);
            indices.set([0, 1, 2, 2, 1, 3].map(i => i + n * 4), n * 6);
        }
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(position, 3));
    geometry.setAttribute("corner", new BufferAttribute(corner, 2));
    geometry.setAttribute("puff", new BufferAttribute(puff, 3));
    geometry.setAttribute("smoky", new BufferAttribute(smoky, 1));
    geometry.setIndex(new BufferAttribute(indices, 1));
    return geometry;
}

/** How plumes look: how fast they rise in m/s, the smoke's colour and that of the light at their foot in the dark, how much a full puff hides, how strong and how pale that light is, and straight up. */
export interface PlumeLook {
    speed: number;
    smoke: Role;
    lamp: Role;
    thick: number;
    ember: number;
    pale: number;
    up: Node<"vec3">;
}

const worksLook: PlumeLook = { speed: 6.5, smoke: "smoke", lamp: "worksLamp", thick: 0.5, ember: 0.2, pale: 0.65, up: upwards };

/** The materials of a site's plumes: what is seen, and what then marks their depth where they are dense, as clouds are laid over whatever the frame has no depth for. */
export function makePlumeMaterials({ speed, smoke, lamp, thick, ember, pale, up: straight }: PlumeLook = worksLook): { seen: MeshBasicNodeMaterial; depth: MeshBasicNodeMaterial }
{
    const seen = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const depth = new MeshBasicNodeMaterial({ transparent: true, colorWrite: false, fog: false });
    const [smokeColour, lampColour] = [uniform(new Color(color(smoke))), uniform(new Color(color(lamp)))];
    const corner = attribute<"vec2">("corner", "vec2");
    const puff = attribute<"vec3">("puff", "vec3");
    const smoky = attribute<"float">("smoky", "float");
    const [phase, radius, rise] = [puff.x, puff.y, puff.z];
    const turns = phase.add(seconds.mul(speed).div(rise)).toVar();
    const age = fract(turns).toVar();
    // Every puff that leaves is another one.
    const own = fract(phase.mul(17.13).add(mod(turns.sub(age), 64).mul(0.377))).toVar();
    const wind = normalize(cross(straight, crosswind));
    const [right, up, back] = [cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz, cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz, cameraWorldMatrix.mul(vec4(0, 0, 1, 0)).xyz];
    const size = radius.mul(1.15).add(rise.mul(0.17).mul(pow(age, 0.8))).mul(own.mul(0.35).add(0.85));
    const climb = rise.mul(pow(age.oneMinus(), 1.5).oneMinus());
    const aside = cross(straight, wind).mul(own.sub(0.5).mul(size)).mul(age);
    seen.positionNode = positionGeometry.add(straight.mul(climb)).add(wind.mul(rise.mul(0.75).mul(pow(age, 1.6)))).add(aside).add(right.mul(corner.x).add(up.mul(corner.y)).mul(size));

    const [at, old, number, dark] = [varying(corner), varying(age), varying(own), varying(smoky)];
    depth.positionNode = seen.positionNode;
    const shape = (): { ragged: Node<"float">; cover: Node<"float"> } =>
    {
        const away = at.length().toVar();
        const drift = vec3(at.mul(1.7), number.mul(40).add(old.mul(2.5))).add(vec3(number.mul(90), 7, 300));
        const ragged = valueNoise(drift, 1024).value.mul(0.6).add(valueNoise(drift.mul(2.7), 1024).value.mul(0.3)).toVar();
        const cover = smoothstep(0, 0.6, float(1).sub(away).add(ragged.mul(0.42)).sub(0.08).mul(smoothstep(1, 0.8, away)));
        const thin = smoothstep(0, 0.05, old).mul(smoothstep(1, 0.45, old)).mul(mix(float(0.62), float(thick), dark));
        return { ragged, cover: cover.mul(thin) };
    };
    depth.colorNode = Fn(() =>
    {
        Discard(shape().cover.lessThan(marked));
        return vec4(0);
    })();
    seen.colorNode = Fn(() =>
    {
        const { ragged, cover } = shape();
        // Round towards the camera, for the sun.
        const bulge = sqrt(max(float(1).sub(dot(at, at)), 0));
        const normal = normalize(right.mul(at.x.add(ragged.mul(0.4))).add(up.mul(at.y.add(ragged.mul(0.3)))).add(back.mul(bulge)));
        const lit = dot(normal, toSun).mul(0.5).add(0.5);
        const sunny = mix(colours.low, colours.high, smoothstep(0.02, 0.35, dot(straight, toSun)));
        const paint = mix(colours.steam, smokeColour, dark);
        const day = sunny.mul(lit.mul(0.8).mul(sunUp)).add(vec3(0.24, 0.27, 0.32).mul(daylight));
        const night = mix(lampColour, vec3(0.8, 0.88, 1), pale).mul(daylight.oneMinus()).mul(pow(old.oneMinus(), 9).mul(ember).add(0.022));
        return vec4(paint.mul(day.add(night)), cover);
    })();
    return { seen, depth };
}

/** How far a plume reaches from its mouth, in metres, for culling. */
export function plumeReach({ radius, rise }: WorksPlume): number
{
    return 1.5 * rise + 2 * radius;
}
