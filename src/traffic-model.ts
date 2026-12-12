import { BoxGeometry, Color, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Sprite } from "three/webgpu";

import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Route } from "./routes.ts";
import type { ShipModel } from "./ship-model.ts";
import { glareMaterial, makeShipModel } from "./ship-model.ts";

type Block = [role: Role, x: number, y: number, z: number, width: number, height: number, depth: number];

function blocks(parts: Block[]): InstancedMesh
{
    const mesh = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial({ metalness: 0.35, roughness: 0.38 }), parts.length);
    const matrix = new Matrix4();
    parts.forEach(([role, x, y, z, width, height, depth], i) =>
    {
        mesh.setMatrixAt(i, matrix.makeScale(width, height, depth).setPosition(x, y, z));
        mesh.setColorAt(i, new Color(color(role)));
    });
    return mesh;
}

/** A beacon with a soft edge that also stands in for distant hulls. */
export function beacon(role: Role): Sprite
{
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- three's node materials are typed apart from their classes.
    return new Sprite(glareMaterial(role));
}

function satellite(relay: boolean): ShipModel
{
    const object = new Group();
    const parts: Block[] = [
        ["shipMetal", 0, 0, 0, 208, 3, 3],
        ["ship", 0, 0, 0, 24, 21, 40],
        ["bruteTrim", 0, 0, -13, 25, 22, 8],
        ["shipDark", 0, 0, 19, 20, 17, 5],
        ["shipMetal", 0, 19, 7, 2, 20, 2],
        ["ship", 0, 24, 7, 13, 2, 13],
    ];
    for (const side of [-1, 1])
    {
        for (const z of relay ? [-35, 35] : [0])
        {
            parts.push(["shipMetal", side * 62, 0, z, 84, 1, 48]);
            for (let i = 0; i < 6; i++)
            {
                for (let j = -2; j <= 2; j++)
                {
                    parts.push(["solarCell", side * (27 + i * 14), 0, z + j * 9.4, 13.3, 1.6, 8.9]);
                }
            }
        }
        if (relay)
        {
            parts.push(
                ["shipMetal", side * 23, 0, 0, 4, 4, 112],
                ["ship", 0, 0, side * 44, 34, 28, 42],
                ["bruteTrim", 0, 0, side * 54, 35, 29, 6],
                ["shipDark", 0, 0, side * 66, 22, 22, 4],
            );
        }
    }
    const lamp = beacon("navLeft");
    lamp.position.set(0, 30, 7);
    lamp.material.color.multiplyScalar(12);
    object.add(blocks(parts), lamp);
    const scale = relay ? 2.5 : 1;
    object.scale.setScalar(scale);
    return {
        object,
        update: (_, time, distance) =>
        {
            lamp.visible = time % 1.6 < 0.32;
            lamp.scale.setScalar(Math.max(12, distance * 0.009 / scale));
        },
    };
}

/** Detailed models are built on first approach and kept for later passes. */
export function trafficModel(kind: Route["kind"]): ShipModel
{
    if (kind === "Satellite" || kind === "Relay") {return satellite(kind === "Relay");}
    if (kind === "Aircraft") {return makeShipModel("kestrel");}
    const ship = makeShipModel("brute");
    const cargo: Block[] = [["shipDark", 0, -1.35, -0.5, 9.5, 0.6, 8]];
    for (const x of [-3.4, 3.4])
    {
        for (let i = 0; i < 4; i++)
        {
            const z = i * 2 - 3.5;
            cargo.push(
                [i % 2 ? "bruteTrim" : "ship", x, -1.7, z, 3.1, 2.7, 1.88],
                ["shipMetal", x, -1.7, z, 3.18, 2.78, 0.2],
            );
        }
    }
    for (let i = 0; i < 3; i++)
    {
        const z = i * 1.55 - 0.65;
        cargo.push(
            [i === 1 ? "bruteTrim" : "ship", 0, 1.7, z, 3.45, 1.8, 1.45],
            ["shipMetal", 0, 1.7, z, 3.55, 1.9, 0.2],
        );
    }
    ship.object.add(blocks(cargo));
    ship.object.scale.multiplyScalar(18);
    return { object: ship.object, update: (power, time, distance) => { ship.update(power, time, distance / 18); } };
}
