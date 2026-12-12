import { fwidth, materialColor, max, mix, smoothstep, texture, uv } from "three/tsl";
import type { MeshStandardNodeMaterial } from "three/webgpu";
import { CanvasTexture, SRGBColorSpace } from "three/webgpu";

import type { Role } from "./palette.ts";
import { cssColor } from "./palette.ts";

/** The four regions of a ship atlas, with the body unwrapped from the belly. */
export type Chart = "wing" | "body" | "fin" | "stern";

/** Maps a point on one part to the ship's paint atlas. */
export function paintUV(chart: Chart, u: number, v: number): [number, number]
{
    return [(chart === "body" || chart === "stern" ? 0.5 : 0) + 0.005 + u * 0.49,
        (chart === "fin" || chart === "stern" ? 0.5 : 0) + 0.005 + v * 0.49];
}

/** Bake the livery once so mip filtering also covers ink, fasteners and edge wear. */
export function paintShip(material: MeshStandardNodeMaterial, hull: Role, trim: Role): void
{
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1024;
    const pen = canvas.getContext("2d");
    if (!pen) {throw new Error("Cannot paint ship panels.");}
    const dark = "shipDark";
    const metal = "shipMetal";
    const white = "shipInk";
    const rect = (role: Role, x: number, y: number, w: number, h: number, alpha = 1): void =>
    {
        pen.globalAlpha = alpha;
        pen.fillStyle = cssColor(role);
        pen.fillRect(x, y, w, h);
    };
    let seed = 193;
    const random = (): number =>
    {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
    };
    const plate = (x: number, y: number, w: number, h: number, role: Role, alpha = 1): void =>
    {
        const c = Math.min(12, h / 4, w / 4);
        pen.beginPath();
        pen.moveTo(x + c, y);
        pen.lineTo(x + w, y);
        pen.lineTo(x + w, y + h - c);
        pen.lineTo(x + w - c, y + h);
        pen.lineTo(x, y + h);
        pen.lineTo(x, y + c);
        pen.closePath();
        pen.globalAlpha = alpha;
        pen.fillStyle = cssColor(role);
        pen.fill();
        pen.globalAlpha = 0.72;
        pen.strokeStyle = cssColor(dark);
        pen.lineWidth = 3;
        pen.stroke();
        rect(white, x + c, y + 2, w - c - 2, 2, 0.46);
        for (let i = 0; i < w / 4; i++)
        {
            rect(metal, x + random() * (w - 5), y + h - random() ** 3 * 16, random() * 5, 2, 0.6);
        }
        for (let i = 9; i < w - 6; i += 21) {rect(dark, x + i, y + h - 8, 3, 3, 0.7);}
    };
    const vent = (x: number, y: number, w: number, h: number): void =>
    {
        plate(x, y, w, h, dark);
        for (let i = 8; i < h - 5; i += 10)
        {
            rect(metal, x + 7, y + i, w - 14, 5);
            rect(white, x + 7, y + i, w - 14, 1, 0.75);
        }
    };

    const wing = (fin: boolean): void =>
    {
        rect(trim, 307, 0, 205, 512);
        rect(dark, 316, 0, 14, 512);
        rect(white, 341, 0, 7, 512);
        rect(dark, 0, 401, 512, 111);
        for (const [x, w] of [[0, 180], [180, 127], [307, 134], [441, 71]] as const)
        {
            plate(x, 35, w, 366, white, x === 180 ? 0.14 : 0.03);
            plate(x, 420, w - 5, 65, metal);
        }
        plate(199, 101, 80, 148, hull);
        vent(45, 205, 99, 145);
        rect(dark, 0, 351, 512, 16);
        rect(trim, 0, 375, 285, 9);
        for (let i = 0; i < 5; i++)
        {
            rect("shipWarning", 207 + 13 * i, 274, 7, 29);
        }
        if (fin)
        {
            rect(dark, 0, 0, 512, 131);
            rect(white, 0, 131, 512, 9);
            rect(trim, 0, 140, 512, 21);
            vent(71, 182, 81, 163);
            return;
        }
        // Twin slashes are handed so they point forward on both wings.
        for (const x of [367, 398])
        {
            pen.save();
            pen.transform(1, 0.95, 0, 1, x, 120);
            rect(white, 0, 0, 22, 126);
            pen.restore();
        }
    };

    for (const chart of ["wing", "body", "fin", "stern"] as const)
    {
        const [u, v] = paintUV(chart, 0, 0);
        pen.setTransform(1, 0, 0, 1, u * 1024 - 5, v * 1024 - 5);
        rect(hull, 0, 0, 512, 512);
        if (chart === "wing" || chart === "fin")
        {
            wing(chart === "fin");
        }
        else if (chart === "body")
        {
            rect(dark, 0, 0, 512, 512, 0.16);
            for (let i = 0; i < 2; i++)
            {
                pen.save();
                if (i) {pen.translate(512, 0); pen.scale(-1, 1);}
                for (const y of [0, 133, 264, 395])
                {
                    plate(52, y, 108, 131, hull);
                    plate(162, y, 67, 131, white, y === 264 ? 0.26 : 0.1);
                }
                rect(trim, 128, 0, 22, 512);
                rect(white, 153, 0, 4, 512);
                vent(168, 312, 54, 74);
                rect(dark, 230, 0, 26, 512);
                rect(trim, 236, 0, 20, 512);
                rect(dark, 236, 201, 20, 14);
                rect(white, 236, 221, 20, 6);
                plate(176, 152, 40, 84, metal, 0.34);
                rect(metal, 236, 376, 20, 12);
                for (let j = 0; j < 5; j++) {rect("shipWarning", 176 + 9 * j, 431, 5, 13);}
                pen.restore();
            }
        }
        else
        {
            rect(dark, 0, 0, 512, 512);
            for (let i = 0; i < 4; i++)
            {
                plate(4 + i * 127, 20, 121, 455, metal);
                vent(17 + i * 127, 176, 95, 210);
                rect(trim, 18 + i * 127, 130, 93, 18);
            }
        }
    }
    pen.resetTransform();
    const grain = pen.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < grain.data.length; i += 4)
    {
        const amount = (random() - 0.5) * 22;
        for (let j = i; j < i + 3; j++) {grain.data[j] = (grain.data[j] ?? 0) + amount;}
    }
    pen.putImageData(grain, 0, 0);
    const map = new CanvasTexture(canvas);
    map.flipY = false;
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 4;
    const paint = texture(map).rgb;
    const footprint = fwidth(uv());
    const detail = smoothstep(0.035, 0.14, max(footprint.x, footprint.y)).oneMinus();
    material.colorNode = mix(materialColor.rgb, paint, detail);
    material.roughnessNode = mix(material.roughness, paint.r.oneMinus().mul(0.32).add(0.27), detail);
}
