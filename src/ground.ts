import { attribute, cameraViewMatrix, clamp, dFdx, dFdy, Discard, dot, float, Fn, If, length, mix, positionGeometry, positionView, positionWorld, property, smoothstep, sqrt, uniform, varying, vec3, vec4 } from "three/tsl";
import type { Mesh, Node, Object3D } from "three/webgpu";
import { Color, MeshLambertNodeMaterial, MeshStandardNodeMaterial, Vector3 } from "three/webgpu";

import { features } from "./features.ts";
import { makeForestFloor, underLeaves } from "./forest-floor.ts";
import { crispness, groundColour, tone } from "./ground-colour.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { dissolve, valueNoise } from "./pixel-noise.ts";
import { makeRelief, slopeOf, vertexDetail } from "./relief.ts";
import { sitePlace, siteVector } from "./site-frame.ts";
import type { SoilShares } from "./soil.ts";
import { soilOn } from "./soil.ts";
import { colourLevel, earthClimate, woods } from "./surface.ts";
import type { Planet } from "./system.ts";
import { relative, sun } from "./system.ts";
import type { Terrain } from "./terrain.ts";
import { detailPeriod } from "./terrain.ts";
import { livingWater } from "./water.ts";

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
/** The scans have shape of their own from this octave on, and from further off the broader ones' as well. */
const scannedFrom = 3;
/** The octave whose cells hold foam along the shore. */
const foamOctave = 4;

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

// What is left of the soil's layers where the forest floor's litter lies on them.
function underLitter(shares: SoilShares, litter: Float): SoilShares
{
    const open = litter.oneMinus().toVar();
    return { ...Object.fromEntries(Object.entries(shares).map(([layer, share]) => [layer, share.mul(open)])), litter };
}

function surface(terrain: Terrain, cover: GroundCover | null): () => Vec3
{
    const relief = makeRelief(terrain);
    const forestFloor = features.forests && terrain.kind === "earth" ? makeForestFloor() : null;
    const watered = terrain.kind === "earth";
    const alive = features.livingWater && watered;
    const direction = varying(positionGeometry.div(terrain.radius).add(place));
    return () =>
    {
        const detail = attribute<"vec3">("detail", "vec3").toVar();
        const traits = attribute<"vec4">("traits", "vec4");
        const climate = attribute<"vec4">("climate", "vec4");
        const fields = climate.x;
        const up = direction.normalize().toVar();
        const [right, under] = [dFdx(detail).toVar(), dFdy(detail).toVar()];
        /** The ground a pixel covers, in metres, along its longer side. */
        const footprint = right.abs().add(under.abs()).length().max(1e-4).toVar();
        // Seen at a slant a pixel is long and narrow; going by its mean side keeps far ground sharp.
        const [across, down] = [length(right), length(under)];
        const mean = sqrt(across.mul(down)).max(across.max(down).mul(0.4)).max(1e-4).toVar();

        const warp = attribute<"vec4">("warp", "vec4");
        const below = attribute<"vec4">("water", "vec4");
        const level = below.y;
        const carried = slopeOf(attribute<"vec3">("normal", "vec3"), up).toVar();
        const here = relief({ up, footprint: mean, fineness, shapeFineness, warp: warp.xyz, eroded: warp.w }, {
            land: traits.x,
            ridge: traits.y,
            climate: traits.z,
            height: level.sub(below.x),
            level,
            slope: carried,
            tilt: slopeOf(attribute<"vec3">("tilt", "vec3"), up),
            shape: fields,
            natural: climate.y,
        });
        const { colour, water, sea, wooded, broad, moisture, bed, flat, sealed, damp, snow, soil, glow } = groundColour(terrain, up, here, fields, { detail, footprint: mean, crisp: crispness(mean), natural: climate.y, closed: climate.z, stone: [below.z, below.w], patch: traits.w });
        const site = {
            place: sitePlace(positionWorld).toVar(),
            across: siteVector(dFdx(positionWorld)).toVar(),
            down: siteVector(dFdy(positionWorld)).toVar(),
        };
        const floor = forestFloor?.({ wooded: wooded.mul(sea.oneMinus()), broad, tint: climate.w.sub(moisture.sub(0.75).mul(0.4)).clamp(0, 1), moisture, footprint, mean, at: positionWorld, detail, ...site });
        if (floor) {colour.assign(mix(colour.mul(floor.crowned), floor.colour, floor.share));}

        // From afar the ground of a forest stands for its crowns.
        const ground = soil ? soilOn({
            shares: floor ? underLitter(soil, floor.share) : soil, open: flat.max(sealed).oneMinus().mul(climate.y).mul(floor ? wooded.mul(smoothstep(0.1, 0.6, mean)).oneMinus() : 1),
            mean, place: detail, across: right, down: under, normal: up.sub(carried),
        }) : null;
        if (ground) {colour.mulAssign(ground.light);}
        // What stands out of the ground sticks out of thin snow, and little of the ground's shape shows through deep snow.
        const white = features.snowyPeaks && watered ? smoothstep(0.35, 0.65, snow.mul(1.5).sub(0.25).sub(ground ? ground.height.mul(0.6) : 0)).toVar() : null;
        if (white) {colour.assign(mix(colour, tone("snow").mul(ground ? ground.light.sub(1).mul(0.2).add(1) : 1), white));}

        const bump = vec3(0).toVar();
        const tint = float(0).toVar();
        const hue = float(0).toVar();
        const foamCells = float(0).toVar();
        const foamShown = float(0).toVar();
        cells.forEach((cell, o) =>
        {
            const shown = smoothstep(2, 8, float(cell).div(footprint)).mul(ground && o > 0 ? ground.share.mul(o >= scannedFrom ? 1 : smoothstep(cell / 400, cell / 200, mean)).oneMinus() : 1).toVar();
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
        surfaceGlow.assign(glow ?? vec3(0));
        const laidOver = float(1).toVar();
        if (cover)
        {
            const laid = cover({ up, rise: direction.length(), footprint: mean, sunHeight, colour: land, sea });
            land.assign(laid.colour);
            bump.mulAssign(laid.smooth.oneMinus());
            laidOver.assign(laid.smooth.oneMinus());
            surfaceGlow.addAssign(laid.glow);
        }
        // Open water lies flat, whatever the sea floor under it does, and so do frozen seas and lava.
        const slope = here.slope.mul(flat.oneMinus()).add(bump.sub(up.mul(dot(bump, up))));
        const lit = up.sub(slope).toVar();
        if (floor) {lit.subAssign(floor.slope);}
        if (ground) {lit.subAssign(ground.slope.sub(up.mul(dot(ground.slope, up))).mul(cover ? laidOver : 1).mul(white ? white.mul(0.7).oneMinus() : 1));}
        lit.assign(lit.normalize());
        const living = alive ? livingWater({
            up, towards: positionWorld.normalize().negate(), depth: water.max(0), bed, slope: here.slope,
            salt: smoothstep(1, 0, here.level.sub(terrain.seaLevel ?? 0)), wooded, sea, footprint, ...site,
        }) : null;
        if (living)
        {
            lit.assign(mix(lit, living.normal, living.share).normalize());
            surfaceGlow.addAssign(living.mirrored);
        }
        // Beyond the sunset line no slope catches the sun: the planet is in the way.
        const night = smoothstep(0.02, -0.06, sunHeight);
        lit.subAssign(toSun.mul(dot(lit, toSun).max(0).mul(night)));
        if (floor)
        {
            // Near the ground its shaded side gets some of the sky's light back, more of it under trees.
            const near = smoothstep(0.5, 0.1, footprint).mul(0.4);
            surfaceGlow.addAssign(land.mul(floor.glow));
            surfaceGlow.addAssign(land.mul(floor.share.max(near)).mul(underLeaves).mul(smoothstep(-0.08, 0.3, sunHeight)).mul(sea.oneMinus()));
        }
        const normal = cameraViewMatrix.mul(vec4(lit, 0)).xyz.normalize().toVar();
        surfaceNormal.assign(normal);
        // Waves too small to see still spread the glint: rougher water the larger a pixel's footprint.
        surfaceRoughness.assign(mix(damp.mul(-0.4).add(0.95), mix(float(0.07), float(0.38), smoothstep(0.5, 2000, footprint)), sea));

        if (!watered) {return land;}
        if (living)
        {
            surfaceRoughness.assign(mix(surfaceRoughness, living.roughness, living.share));
            land.assign(mix(land, living.colour, living.share));
        }
        // Water reflects the sky more the flatter it is seen, and foams in a thin broken line at the shore.
        const fresnel = float(1).sub(dot(normal, positionView.negate().normalize()).max(0)).pow(5);
        const foam = smoothstep(0.02, 0.25, water).mul(float(1).sub(smoothstep(0.35, 0.8, water.add(foamCells.mul(0.4))))).mul(foamShown);
        const wet = mix(land, uniform(new Color(color("seaSky"))), fresnel.mul(0.6).mul(living ? sea.mul(living.share.oneMinus()) : sea));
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
        material.emissiveNode = surfaceGlow;
        return material;
    };
    const fading = make(() =>
    {
        // Worked out before the discard, as it compares neighbouring pixels.
        const colour = shade().toVar();
        Discard(fade.greaterThanEqual(0).select(dissolve.greaterThanEqual(fade), dissolve.lessThan(fade.negate().sub(1))));
        return colour;
    });
    return { solid: make(shade), fading };
}

/** A planet's land in the stand-in, by its kind. */
const plainLand: Record<Terrain["kind"], Role> = { earth: "grassland", moon: "moonRock", desert: "desertRock", ice: "iceRock", volcanic: "basaltPale", gas: "rock" };
const landColour = new Color();
let plain: MeshLambertNodeMaterial | null = null;

/** A stand-in for every planet's ground until its own shaders are compiled: small, coloured per vertex as land, woods and sea. */
export function plainGround(): MeshLambertNodeMaterial
{
    if (plain) {return plain;}
    const land = uniform(landColour).onObjectUpdate(({ object }) => landColour.set(color(plainLand[shadingOf(object).planet?.terrain.kind ?? "earth"])));
    const watered = uniform(0).onObjectUpdate(({ object }) => shadingOf(object).planet?.terrain.kind === "earth" ? 1 : 0);
    const { moistureSpread, moistureBase } = earthClimate;
    const moisture = varying(attribute<"vec4">("traits", "vec4").z.mul(moistureSpread).add(moistureBase));
    const depth = varying(attribute<"vec4">("water", "vec4").x);
    plain = new MeshLambertNodeMaterial();
    const grown = mix(mix(land, tone("savanna"), smoothstep(0.45, 0.35, moisture).mul(watered)), tone("forest"), smoothstep(...woods.forest, moisture).mul(watered));
    plain.colorNode = mix(grown, tone("deepSea"), smoothstep(-10, 60, depth).mul(watered));
    return plain;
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
