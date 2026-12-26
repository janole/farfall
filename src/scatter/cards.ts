import { abs, clamp, cross, Discard, float, floor, Fn, log2, max, normalGeometry, normalize, texture, vec2, vec3, vec4 } from "three/tsl";
import type { BufferGeometry, Material, Node, Texture } from "three/webgpu";
import { DoubleSide, FrontSide, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshBasicNodeMaterial, NoBlending, OrthographicCamera, RenderTarget, Scene, Vector3 } from "three/webgpu";

import { bakeInto } from "../renderer.ts";

// Impostor cards: what an object looks like from many sides, baked once at the start into one
// texture, so a far object is two triangles. Each shape has a square of views from the upper
// half of the sphere round it, laid out as a hemi-octahedron; a view holds the object's
// normals and, for what has a skin, its colours, not its light, so a card is lit like the mesh it stands for. A card takes the view
// nearest to where the camera is and lies square to it.

/** Views along a shape's side of the atlas; even, so none looks straight down, where a card has no upright. */
const views = 8;
/** The share of a view's side the unit sphere round the object fills; the rest keeps the views apart in the coarser mipmaps. */
const filled = 0.84;
/** Texels along a view's side in the coarsest mipmap that is read: in smaller ones views run into each other. */
const leastTexels = 8;
/** What a skin covers less of than this is left out, meshes and shadows included. */
export const cutout = 0.32;

type Float = Node<"float">;
type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;

/** A shape's own colouring at a pixel, from its geometry's attributes. */
export interface Skin {
    colour: Vec3;
    /** How much of the pixel there is, cut out at `cutout`. */
    cover: Float;
    /** 1 on leaves, 0 on wood. */
    leaf: Float;
}

/** A shape to bake, which fits into a unit sphere, and its skin if it isn't all of one stuff. */
export interface BakedShape {
    geometry: BufferGeometry;
    skin?: () => Skin;
}

/** The baked views of a number of shapes. */
export interface Atlas {
    /** The normals, and the cover as alpha. */
    normals: Texture;
    /** The skins' colours, as their square roots, and the leaves' share as alpha. */
    colours: Texture | null;
    /** Texels along a view's side. */
    texels: number;
    /** Shapes along its side. */
    side: number;
}

/** The direction a view of the atlas looks from, by its place on a shape's square. */
function viewDirection(column: number, row: number): Vector3
{
    const [ex, ey] = [2 * (column + 0.5) / views - 1, 2 * (row + 0.5) / views - 1];
    const [x, z] = [(ex + ey) / 2, (ex - ey) / 2];
    return new Vector3(x, 1 - Math.abs(x) - Math.abs(z), z).normalize();
}

// Every view of a shape, laid out on the atlas in units of views, near sides towards +z.
function viewSheet({ geometry }: BakedShape, material: Material, left: number, bottom: number): InstancedMesh
{
    const sheet = new InstancedMesh(geometry, material, views * views);
    const place = new Matrix4();
    for (let view = 0; view < views * views; view++)
    {
        const [column, row] = [view % views, Math.floor(view / views)];
        const towards = viewDirection(column, row);
        const right = new Vector3(0, 1, 0).cross(towards).normalize();
        place.makeBasis(right, towards.clone().cross(right), towards).transpose().scale(new Vector3().setScalar(filled / 2));
        place.setPosition(left + column + 0.5, bottom + row + 0.5, 0);
        sheet.setMatrixAt(view, place);
    }
    sheet.frustumCulled = false;
    return sheet;
}

/** Bakes the views of shapes, `texels` along a view's side; needs the renderer to have started. */
export function bakeAtlas(shapes: readonly BakedShape[], texels: number): Atlas
{
    const side = Math.ceil(Math.sqrt(shapes.length));
    const width = side * views;
    const from = new OrthographicCamera(0, width, width, 0, 1, 5);
    from.position.z = 3;
    from.updateMatrixWorld();
    const bake = (paint: (skin: Skin | null) => Node<"vec4">): Texture =>
    {
        const target = new RenderTarget(width * texels, width * texels, { generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
        const sheets = new Scene();
        const laid = shapes.map((shape, n) =>
        {
            // Three sets the alpha of a material that blends normally to 1.
            const material = new MeshBasicNodeMaterial({ blending: NoBlending, fog: false, side: shape.skin ? DoubleSide : FrontSide });
            material.colorNode = Fn(() =>
            {
                const skin = shape.skin?.() ?? null;
                if (skin) {Discard(skin.cover.lessThan(cutout));}
                return paint(skin);
            })();
            return viewSheet(shape, material, n % side * views, Math.floor(n / side) * views);
        });
        sheets.add(...laid);
        bakeInto(target, sheets, from);
        for (const sheet of laid)
        {
            (sheet.material as Material).dispose();
            sheet.dispose();
        }
        return target.texture;
    };
    return {
        normals: bake(() => vec4(normalGeometry.normalize().mul(0.5).add(0.5), 1)),
        colours: shapes.some(({ skin }) => skin) ? bake(skin => skin ? vec4(skin.colour.sqrt(), skin.leaf) : vec4(0)) : null,
        texels,
        side,
    };
}

/** The corner of a card in an object's own frame, in its radii, and where on the atlas it reads. */
export interface CardCorner {
    offset: Vec3;
    /** On the atlas, 0 to 1. */
    at: Vec2;
}

/** Places a card's corner (-1 to 1 each way) for a camera in a direction, given in the object's own frame. */
export function cardCorner({ side }: Atlas, corner: Vec2, towardsCamera: Vec3, shape: Float): CardCorner
{
    const above = max(towardsCamera.y, 0);
    const flat = towardsCamera.xz.div(abs(towardsCamera.x).add(abs(towardsCamera.z)).add(above));
    const place = clamp(floor(vec2(flat.x.add(flat.y), flat.x.sub(flat.y)).mul(0.5).add(0.5).mul(views)), 0, views - 1).toVar();
    const middle = place.add(0.5).div(views).mul(2).sub(1).toVar();
    const [x, z] = [middle.x.add(middle.y).div(2), middle.x.sub(middle.y).div(2)];
    const towards = normalize(vec3(x, abs(x).add(abs(z)).oneMinus(), z)).toVar();
    const right = normalize(cross(vec3(0, 1, 0), towards)).toVar();
    const up = cross(towards, right);
    const square = vec2(shape.mod(side), floor(shape.div(side))).mul(views);
    const on = square.add(place).add(corner.mul(0.5).add(0.5)).div(side * views);
    return {
        offset: right.mul(corner.x).add(up.mul(corner.y)).div(filled),
        // A drawn texture is read from its top down.
        at: vec2(on.x, on.y.oneMinus()),
    };
}

/** What a card shows at a point of the atlas: the object's normal in its own frame, and how much of the pixel it covers; `wide` is the object's width on the screen in pixels. */
export function readCard(atlas: Atlas, at: Vec2, wide: Float): Skin & { normal: Vec3 }
{
    const level = clamp(log2(float(atlas.texels).div(max(wide, 1))), 0, Math.log2(atlas.texels / leastTexels)).toVar();
    const read = texture(atlas.normals, at).level(level).toVar();
    // What is beside the object is all zeros, so dividing by the cover takes it out again.
    const whole = max(read.a, 0.01);
    const skin = atlas.colours ? texture(atlas.colours, at).level(level).div(whole).toVar() : vec4(0);
    return { normal: normalize(read.xyz.div(whole).mul(2).sub(1)), cover: read.a, colour: skin.rgb.mul(skin.rgb), leaf: skin.a };
}
