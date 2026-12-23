import { attribute, cameraViewMatrix, clamp, dFdx, dFdy, Discard, dot, float, floor, Fn, fract, fwidth, If, length, mix, mod, positionGeometry, positionView, property, screenCoordinate, smoothstep, sqrt, uniform, varying, vec3, vec4 } from "three/tsl";
import type { Mesh, Node, Object3D } from "three/webgpu";
import { Color, MeshStandardNodeMaterial, Vector3 } from "three/webgpu";

import { groundColour } from "./ground-colour.ts";
import { color } from "./palette.ts";
import { makeRelief, slopeOf, vertexDetail } from "./relief.ts";
import { colourLevel } from "./surface.ts";
import type { Planet } from "./system.ts";
import { relative, sun } from "./system.ts";
import type { Terrain } from "./terrain.ts";
import { detailPeriod } from "./terrain.ts";

// The planets' ground material, in TSL, one per planet. Each pixel gets the planet's own relief
// (src/relief.ts) and from it the colour of the ground (src/ground-colour.ts), so both are sharp
// from orbit down. Below what the relief holds, value noise in the patch's detail coordinates, octaves
// from a kilometre down to a quarter of a metre, varies the colour and, below 64 m, bends the normal.
// Each octave fades out as its cells shrink towards a pixel, so far ground is calm and nothing
// shimmers, and isn't worked out there. Open water is smooth and glossy, with small waves instead of
// rock, a sun glint that widens to a broad sheen from orbit, where the waves are too small to see,
// and the sky reflected at grazing angles; near the ground the shoreline has a thin line of foam.
//
// The detail coordinates are the patch-relative positions plus the patch origin wrapped to
// detailPeriod metres (see buildPatch), so they stay small for 32-bit floats. The noise lattice
// repeats on the same period, so two patches meet without a seam.

type Float = Node<"float">;
type Vec3 = Node<"vec3">;

/** Cell sizes of the detail octaves in metres, from broad colour patches to grain; each divides detailPeriod. */
const cells = [1024, 256, 64, 16, 4, 1, 0.25];
/** Bump height per octave as a share of its cell, on land and on water: gentle broad swells, rougher fine detail. */
const landBump = [0, 0, 0.02, 0.03, 0.05, 0.07, 0.09];
const waveBump = [0, 0, 0, 0, 0.025, 0.025, 0.025];
/** Colour variation per octave, as a share of the ground's colour. */
const tintPerOctave = [0.04, 0.07, 0.12, 0.1, 0.07, 0.05, 0.04];
/** The finest octaves fold into grain rather than smooth blobs. */
const grainFrom = 5;
/** The octave whose cells hold foam along the shore. */
const foamOctave = 4;

// A hash of a lattice point to [0, 1) without sines, which lose precision on some GPUs.
function hash(p: Vec3): Float
{
    const r = fract(p.mul(0.1031));
    const q = r.add(dot(r, r.zyx.add(31.32)));
    return fract(q.x.add(q.y).mul(q.z));
}

// Value noise in about [-1, 1] and its gradient, on a lattice that repeats every `period` cells.
function valueNoise(p: Vec3, period: number): { value: Float; slope: Vec3 }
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

/** A patch's share of its pixels during a cross-fade and its place, read by the materials per object. */
interface PatchShading {
    fade: number;
    /** The patch's origin relative to its planet's centre, in the planet's radii. */
    place: Vector3;
    fineness: number;
    shapeFineness: number;
    planet: Planet;
}

function shadingOf(object: Object3D | null | undefined): Partial<PatchShading>
{
    return object?.userData ?? {};
}

// Set per object, so one material serves every patch of a planet.
const fade = uniform(1).onObjectUpdate(({ object }) => shadingOf(object).fade ?? 1);
const nowhere = new Vector3(0, 1, 0);
const place = uniform(nowhere).onObjectUpdate(({ object }) => shadingOf(object).place ?? nowhere);
const fineness = uniform(1).onObjectUpdate(({ object }) => shadingOf(object).fineness ?? 1);
const shapeFineness = uniform(1).onObjectUpdate(({ object }) => shadingOf(object).shapeFineness ?? 1);
const sunwards = new Vector3(0, 1, 0);
/** The unit direction from the patch's planet to the sun. */
const toSun = uniform(sunwards).onObjectUpdate(({ object }) =>
{
    const planet = shadingOf(object).planet;
    if (!planet) {return sunwards;}
    const away = relative(planet, sun.position);
    return sunwards.set(away.x, away.y, away.z).normalize();
});
/** A fixed per-pixel threshold in [0, 1), spread evenly over the screen, so a cross-fade dissolves rather than wipes. */
const threshold = fract(fract(screenCoordinate.x.mul(0.067_11).add(screenCoordinate.y.mul(0.005_84))).mul(52.98));

// The colour works the whole surface out and leaves these for the normal, the roughness and the glow, which are read after it.
const surfaceNormal = property("vec3", "groundNormal");
const surfaceRoughness = property("float", "groundRoughness");
const surfaceGlow = property("vec3", "groundGlow");

/** What a pixel of ground tells whatever lies on it. */
export interface GroundPixel {
    /** The unit direction from the planet's centre. */
    up: Vec3;
    /** Its distance from the planet's centre, in the planet's radii. */
    rise: Float;
    /** The metres it covers, by its mean side. */
    footprint: Float;
    /** The sine of the sun's height above the horizon. */
    sunHeight: Float;
    /** The ground's colour. */
    colour: Vec3;
    /** 1 on open water, 0 on land. */
    sea: Float;
}

/** What lies on the ground at a pixel, such as a town's streets and their lights at night. */
export interface GroundCoverage {
    colour: Vec3;
    /** How much smoother than bare ground it is, 0 to 1. */
    smooth: Float;
    /** The light it gives off. */
    glow: Vec3;
}

/** Lays what people have built on the ground over its own colour. */
export type GroundCover = (pixel: GroundPixel) => GroundCoverage;

/** Where a patch lies: its planet, and its origin relative to the planet's centre in the planet's radii, at 64 bits. */
export function patchPlace(object: Object3D | null | undefined): Partial<Pick<PatchShading, "place" | "planet">>
{
    return shadingOf(object);
}

function surface(terrain: Terrain, cover: GroundCover | null): () => Vec3
{
    const relief = makeRelief(terrain);
    const direction = varying(positionGeometry.div(terrain.radius).add(place));
    return () =>
    {
        const detail = attribute<"vec3">("detail", "vec3").toVar();
        const traits = attribute<"vec3">("traits", "vec3");
        const climate = attribute<"vec2">("climate", "vec2");
        const fields = climate.x;
        const up = direction.normalize().toVar();
        /** The ground a pixel covers, in metres, along its longer side. */
        const footprint = fwidth(detail).length().max(1e-4).toVar();
        // Seen at a slant a pixel is long and narrow; going by its mean side keeps far ground sharp.
        const [across, down] = [length(dFdx(detail)), length(dFdy(detail))];
        const mean = sqrt(across.mul(down)).max(across.max(down).mul(0.4)).max(1e-4).toVar();

        const warp = attribute<"vec4">("warp", "vec4");
        const below = attribute<"vec2">("water", "vec2");
        const level = below.y;
        const here = relief({ up, footprint: mean, fineness, shapeFineness, warp: warp.xyz, eroded: warp.w }, {
            land: traits.x,
            ridge: traits.y,
            climate: traits.z,
            height: level.sub(below.x),
            level,
            slope: slopeOf(attribute<"vec3">("normal", "vec3"), up),
            tilt: slopeOf(attribute<"vec3">("tilt", "vec3"), up),
            shape: fields,
            natural: climate.y,
        });
        const { colour, water, sea } = groundColour(terrain, up, here, fields);

        const bump = vec3(0).toVar();
        const tint = float(0).toVar();
        const hue = float(0).toVar();
        const foamCells = float(0).toVar();
        const foamShown = float(0).toVar();
        cells.forEach((cell, o) =>
        {
            const shown = smoothstep(2, 8, float(cell).div(footprint)).toVar();
            If(shown.greaterThan(0), () =>
            {
                const { value, slope } = valueNoise(detail.div(cell), detailPeriod / cell);
                // A noise of cell size c and height a·c has a times its lattice gradient as its slope.
                bump.addAssign(slope.mul(shown.mul(mix(float(landBump[o] ?? 0), float(waveBump[o] ?? 0), sea))));
                const grain = o >= grainFrom ? value.abs().mul(2).sub(1) : value;
                tint.addAssign(grain.mul(shown.mul(tintPerOctave[o] ?? 0)));
                // Broad patches shift the hue a little, warmer or cooler, as well as the brightness.
                if (o === 0) {hue.assign(value.mul(shown).mul(0.03));}
                if (o === foamOctave)
                {
                    foamCells.assign(value);
                    foamShown.assign(shown);
                }
            });
        });
        const sunHeight = dot(up, toSun).toVar();
        const land = colour.mul(clamp(tint.mul(float(1).sub(sea.mul(0.85))).add(1), 0.75, 1.25)).mul(vec3(hue.add(1), 1, float(1).sub(hue))).toVar();
        if (cover)
        {
            const laid = cover({ up, rise: direction.length(), footprint: mean, sunHeight, colour: land, sea });
            land.assign(laid.colour);
            bump.mulAssign(laid.smooth.oneMinus());
            surfaceGlow.assign(laid.glow);
        }
        // Open water lies flat, whatever the sea floor under it does.
        const slope = here.slope.mul(sea.oneMinus()).add(bump.sub(up.mul(dot(bump, up))));
        const lit = up.sub(slope).normalize().toVar();
        // Beyond the sunset line no slope catches the sun: the planet is in the way.
        const night = smoothstep(0.02, -0.06, sunHeight);
        lit.subAssign(toSun.mul(dot(lit, toSun).max(0).mul(night)));
        const normal = cameraViewMatrix.mul(vec4(lit, 0)).xyz.normalize().toVar();
        surfaceNormal.assign(normal);
        // Waves too small to see still spread the glint: rougher water the larger a pixel's footprint.
        surfaceRoughness.assign(mix(float(0.95), mix(float(0.07), float(0.38), smoothstep(0.5, 2000, footprint)), sea));

        if (terrain.seaLevel === null) {return land;}
        // Water reflects the sky more the flatter it is seen, and foams in a thin broken line at the shore.
        const fresnel = float(1).sub(dot(normal, positionView.negate().normalize()).max(0)).pow(5);
        const foam = smoothstep(0.02, 0.25, water).mul(float(1).sub(smoothstep(0.35, 0.8, water.add(foamCells.mul(0.4))))).mul(foamShown);
        const wet = mix(land, uniform(new Color(color("seaSky"))), fresnel.mul(0.6).mul(sea));
        return mix(wet, uniform(new Color(color("foam"))), foam.mul(0.8));
    };
}

/** A planet's ground: the material for its patches, and the one for a patch in a cross-fade. */
export interface GroundMaterials {
    solid: MeshStandardNodeMaterial;
    /**
     * Draws a share of a patch's pixels by a fixed threshold per pixel. A patch fading in (fade p from
     * 0 to 1) keeps the pixels below p; the one it replaces (fade -1 - p) keeps the rest, so each pixel
     * shows exactly one of them and none shows through. Kept apart from `solid`, whose pixels would
     * otherwise lose early depth testing.
     */
    fading: MeshStandardNodeMaterial;
}

/** Makes a planet's ground materials, with what lies on the ground, if anything. */
export function makeGround(terrain: Terrain, cover: GroundCover | null): GroundMaterials
{
    const shade = surface(terrain, cover);
    const make = (colour: () => Vec3): MeshStandardNodeMaterial =>
    {
        const material = new MeshStandardNodeMaterial({ metalness: 0 });
        material.colorNode = Fn(colour)();
        material.normalNode = surfaceNormal;
        material.roughnessNode = surfaceRoughness;
        if (cover) {material.emissiveNode = surfaceGlow;}
        return material;
    };
    const fading = make(() =>
    {
        // Worked out before the discard, as it compares neighbouring pixels.
        const colour = shade().toVar();
        Discard(fade.greaterThanEqual(0).select(threshold.greaterThanEqual(fade), threshold.lessThan(fade.negate().sub(1))));
        return colour;
    });
    return { solid: make(shade), fading };
}

/** Tells the ground materials where a patch lies: its origin relative to its planet's centre, and its level. */
export function placePatch(mesh: Mesh, planet: Planet, origin: readonly [number, number, number], level: number): void
{
    const shading: PatchShading = { fade: 1, place: new Vector3(...origin).divideScalar(planet.radius), fineness: vertexDetail(Math.min(level, colourLevel)), shapeFineness: vertexDetail(level), planet };
    Object.assign(mesh.userData, shading);
}

/** Sets a patch mesh's share in a cross-fade: incoming with progress p, or outgoing as it is replaced by something at progress p. */
export function patchFade(object: Object3D, progress: number, incoming: boolean): void
{
    (object.userData as PatchShading).fade = incoming ? progress : -1 - progress;
}
