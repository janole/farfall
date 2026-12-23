import { abs, clamp, cross, float, floor, log2, max, normalGeometry, normalize, texture, vec2, vec3, vec4 } from "three/tsl";
import type { BufferGeometry, Node, Texture } from "three/webgpu";
import { BufferAttribute, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicNodeMaterial, OrthographicCamera, RenderTarget, Scene, Vector3 } from "three/webgpu";

import { bakeInto } from "../renderer.ts";

// Impostor cards: what an object looks like from many sides, baked once at the start into one
// texture, so a far object is two triangles. Each shape has a square of views from the upper
// half of the sphere round it, laid out as a hemi-octahedron; a view holds the object's
// normals, not its light, so a card is lit like the mesh it stands for. A card takes the view
// nearest to where the camera is and lies square to it.

/** Views along a shape's side of the atlas; even, so none looks straight down, where a card has no upright. */
const views = 8;
/** Texels along a view's side, and the share of it the unit sphere round the object fills; the rest keeps the views apart in the coarser mipmaps. */
const viewTexels = 32;
const filled = 0.84;
/** The coarsest mipmap in which views don't run into each other. */
const coarsest = 2;

type Float = Node<"float">;
type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;

/** The baked views of a number of shapes. */
export interface Atlas {
    texture: Texture;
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

// Every view of a shape as one mesh, laid out on the atlas in units of views, near sides towards +z.
function viewSheet(shape: BufferGeometry, left: number, bottom: number): BufferGeometry
{
    const sheet = shape.clone();
    const [positions, normals] = [shape.getAttribute("position"), shape.getAttribute("normal")];
    const index = shape.index;
    if (!index) {throw new Error("A shape to bake needs an index.");}
    const total = views * views;
    const [laid, turned, corners] = [new Float32Array(total * positions.count * 3), new Float32Array(total * positions.count * 3), new Uint32Array(total * index.count)];
    const at = new Vector3();
    for (let view = 0; view < total; view++)
    {
        const [column, row] = [view % views, Math.floor(view / views)];
        const towards = viewDirection(column, row);
        const right = new Vector3(0, 1, 0).cross(towards).normalize();
        const up = towards.clone().cross(right);
        const first = view * positions.count;
        for (let n = 0; n < positions.count; n++)
        {
            at.fromBufferAttribute(positions, n);
            laid.set([left + column + 0.5 + at.dot(right) * filled / 2, bottom + row + 0.5 + at.dot(up) * filled / 2, at.dot(towards)], (first + n) * 3);
            turned.set(at.fromBufferAttribute(normals, n).toArray(), (first + n) * 3);
        }
        for (let n = 0; n < index.count; n++) {corners[view * index.count + n] = first + index.getX(n);}
    }
    sheet.setAttribute("position", new BufferAttribute(laid, 3));
    sheet.setAttribute("normal", new BufferAttribute(turned, 3));
    sheet.setIndex(new BufferAttribute(corners, 1));
    return sheet;
}

/** Bakes the views of shapes that fit into a unit sphere; needs the renderer to have started. */
export function bakeAtlas(shapes: readonly BufferGeometry[]): Atlas
{
    const side = Math.ceil(Math.sqrt(shapes.length));
    const width = side * views;
    const target = new RenderTarget(width * viewTexels, width * viewTexels, { generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
    const material = new MeshBasicNodeMaterial({ fog: false });
    material.colorNode = vec4(normalGeometry.mul(0.5).add(0.5), 1);
    const sheets = new Scene();
    const laid = shapes.map((shape, n) => new Mesh(viewSheet(shape, n % side * views, Math.floor(n / side) * views), material));
    sheets.add(...laid);
    const from = new OrthographicCamera(0, width, width, 0, 1, 5);
    from.position.z = 3;
    from.updateMatrixWorld();
    bakeInto(target, sheets, from);
    for (const { geometry } of laid) {geometry.dispose();}
    material.dispose();
    return { texture: target.texture, side };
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
    return {
        offset: right.mul(corner.x).add(up.mul(corner.y)).div(filled),
        at: square.add(place).add(corner.mul(0.5).add(0.5)).div(side * views),
    };
}

/** What a card shows at a point of the atlas: the object's normal in its own frame, and how much of the pixel it covers; `wide` is the object's width on the screen in pixels. */
export function readCard(atlas: Atlas, at: Vec2, wide: Float): { normal: Vec3; cover: Float }
{
    const level = clamp(log2(float(viewTexels).div(max(wide, 1))), 0, coarsest);
    const read = texture(atlas.texture, at).level(level);
    return { normal: normalize(read.xyz.div(max(read.a, 0.01)).mul(2).sub(1)), cover: read.a };
}
