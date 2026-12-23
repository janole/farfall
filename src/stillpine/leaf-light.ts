import { diffuseColor, positionViewDirection, sign, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { MeshLambertNodeMaterial, PhongLightingModel } from "three/webgpu";

// Matte leaves that let part of the sun through. The more squarely it strikes the far side of a
// spray, the more comes through, in the spray's own colour. Being shadowed like any sunlight, it
// lights the crown's rim and gaps and leaves the inside dark. From Stillpine; see README.md.

/** Light a leaf passes through to its far side is yellower than what it reflects. */
const passed = [1.3, 1.15, 0.45] as const;

/** How a leaf passes light on, per pixel. */
export interface Leaf {
    /** The leaf's normal in view space, whichever side is seen. */
    normal: Node<"vec3">;
    /** The share of the light on the far side that comes through; 0 for wood. */
    transmission: Node<"float">;
}

class LeafLighting extends PhongLightingModel
{
    readonly leaf: Leaf;

    constructor(leaf: Leaf)
    {
        super(false);
        this.leaf = leaf;
    }

    override direct(...[light, builder]: Parameters<PhongLightingModel["direct"]>): void
    {
        // The light's colour comes already dimmed by the shadow maps.
        const [direction, colour] = [light.lightDirection as Node<"vec3">, light.lightColor as Node<"vec3">];
        const { normal, transmission } = this.leaf;
        const facing = normal.dot(direction).mul(sign(normal.dot(positionViewDirection)));
        const through = facing.negate().max(0).mul(transmission.div(Math.PI));
        (light.reflectedLight.directDiffuse as Node<"vec3">).addAssign(colour.mul(diffuseColor.rgb).mul(vec3(...passed)).mul(through));
        super.direct(light, builder);
    }
}

/** Matte leaves and wood in one material; set its colour and normal as usual. */
export class LeafMaterial extends MeshLambertNodeMaterial
{
    readonly leaf: Leaf;

    // Part of the shader's cache key, which can't see the lighting model.
    static override get type(): string { return "LeafMaterial"; }

    constructor(leaf: Leaf)
    {
        super();
        this.leaf = leaf;
    }

    override setupLightingModel(): PhongLightingModel { return new LeafLighting(this.leaf); }
}
