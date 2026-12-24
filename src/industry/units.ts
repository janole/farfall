import type { Role } from "../palette.ts";
import type { UnitName } from "./compound.ts";
import type { Kit, Paint, Spot } from "./kit.ts";
import type { Style } from "./parts.ts";
import { chimney, column, concrete, conveyor, coolingTower, gableHall, gallery, heap, hoop, lightMast, office, pipeRack, sphere, steel, tank } from "./parts.ts";

// What fills a cell of a compound. Each builder gets a kit at its cell's middle, turned so that
// the main road lies towards the second axis's negative end, the cell's width and depth in metres
// and random numbers; it must draw the same ones for near and far.

type Build = (kit: Kit, size: readonly [number, number], next: () => number, style: Style) => void;

const dark: Paint = { role: "worksDark", finish: "paint" };
const crates: readonly Role[] = ["worksRed", "worksBlue", "worksYellow", "worksGreen", "worksWhite", "worksRust", "worksSteel"];

function pick<T>(list: readonly [T, ...T[]] | readonly T[], next: () => number): T
{
    return list[Math.floor(next() * list.length)] as T;
}

const power: Build = (kit, [w, d], next, style) =>
{
    const radius = Math.min(33, w * 0.23);
    const [tall, seed, two] = [radius * (2.6 + 0.4 * next()), next(), next() < 0.65];
    kit.stand(-w / 2 + radius + 4, d / 2 - radius - 4, radius + 4, at => {coolingTower(at, radius, tall);});
    if (two) {kit.stand(w / 2 - radius - 4, d / 2 - radius - 4, radius + 4, at => {coolingTower(at, radius, tall);});}
    else {kit.stand(w / 2 - 30, d / 2 - 28, 22, at => {gableHall(at, [44, 26, 13], style, seed + 0.2);});}
    kit.stand(-w * 0.16, -d / 2 + 22, 38, at =>
    {
        gableHall(at, [68, 26, 19], style, seed);
        // The boiler house stands taller than the turbines' hall behind it.
        at.box(48, 2, [24, 28], 0, 40, { role: style.wall, finish: "cladding", seed: seed + 0.5 }, { role: style.roof, finish: "concrete" });
        at.box(48, 2, [24.4, 28.4], 31, 3, { role: style.accent, finish: "paint" });
        at.face([[37, -12.1, 6], [59, -12.1, 6], [59, -12.1, 28], [37, -12.1, 28]], { role: "worksGlass", finish: "ribbon", seed });
        at.pipe([[48, 16, 30], [48, 22, 30], [60, 24, 30], [72, 24, 24]], 2.2, steel(style), 12);
    });
    kit.stand(w * 0.37, -d / 2 + 46, 8, at => {chimney(at, 118 + 24 * seed, [5.2, 3.1], "smoke", style);});
    kit.stand(w * 0.36, -d / 2 + 16, 16, at =>
    {
        for (let n = 0; n < 3; n++)
        {
            at.box(n * 9 - 9, 0, [5, 7], 0, 4.6, { role: "worksGreen", finish: "paint", seed });
            if (at.far) {continue;}
            for (const y of [-2, 0, 2])
            {
                at.round([[0.35, 4.6], [0.5, 5], [0.3, 6.8]], 8, concrete);
                at.at(n * 9 - 9, y).round([[0.4, 4.6], [0.55, 5.4], [0.3, 7]], 8, { role: "worksRed", finish: "paint" });
            }
        }
        for (const x of [-15, 15]) {at.at(x, 0).mast(0, 17, [2.6, 1.2], 5, 0.3, steel(style));}
        for (const y of [-0.5, 0.5]) {at.beam([-15, y, 16.6], [15, y, 16.6], 0.3, steel(style));}
    });
};

const refinery: Build = (kit, [w, d], next, style) =>
{
    const roles: readonly Role[] = ["worksWhite", "worksSteel", "worksWhite", style.accent];
    const count = Math.floor((w - 30) / 14);
    const vessels = Array.from({ length: count }, () => ({ radius: 1.7 + 2.6 * next(), height: 22 + 40 * next() ** 1.4, role: pick(roles, next), seed: next() }));
    kit.stand(0, -d / 2 + 34, 6, at => {pipeRack(at, w - 14, 9, 7, style, ["worksWhite", "worksRust", "worksSteel", "worksYellow", "worksWhite", "worksSteel", "worksBlue"]);});
    vessels.forEach(({ radius, height, role, seed }, n) => {kit.stand((n + 0.5) * (w - 24) / count - w / 2 + 12, -d / 2 + 46, radius + 3, at => {column(at, radius, height, role, style, seed);}, Math.PI / 2);});
    // An open frame with vessels lying on its floors.
    const [seed, floors] = [next(), 3 + Math.floor(next() * 3)];
    kit.stand(-w * 0.27, -d / 2 + 15, 22, at =>
    {
        for (let z = 0; z <= floors; z++)
        {
            const up = z * 7;
            if (z > 0) {at.box(0, 0, [34, 15], up - 0.35, 0.35, steel(style));}
            if (z === floors) {continue;}
            for (const x of [-16, -5.5, 5.5, 16]) {for (const y of [-7, 7]) {at.beam([x, y, up - (z === 0 ? 1 : 0)], [x, y, up + 7], 0.55, steel(style));}}
            for (const y of [-7, 7]) {at.beam([-16, y, up], [-5.5, y, up + 7], 0.3, steel(style)); at.beam([16, y, up], [5.5, y, up + 7], 0.3, steel(style));}
            for (const y of [-3, 3]) {at.pipe([[-12 + 3 * ((z + 1) % 3), y, up + 2.6], [6 + 3 * (z % 3), y, up + 2.6]], 1.9, { role: roles[(z + (y > 0 ? 1 : 0)) % 4] ?? "worksWhite", finish: "paint", seed }, 14);}
            if (z > 0) {for (const y of [-7.4, 7.4]) {at.beam([-17, y, up + 1.1], [17, y, up + 1.1], 0.12, steel(style));}}
        }
        for (const x of [-17, 17]) {at.lamp([x, -8, floors * 7 + 1.5], "flood");}
        for (const x of [-10, 0, 10]) {at.lamp([x, -8, 6.4], "flood");}
    });
    kit.stand(w * 0.2, -d / 2 + 15, 14, at =>
    {
        // Furnaces: a box on legs that narrows into its stack.
        for (const x of [-9, 9])
        {
            const own = at.at(x, 0);
            own.box(0, 0, [11, 11], 3, 12, { role: style.wall, finish: "cladding", seed });
            for (const [a, b] of [[-5, -5], [5, -5], [-5, 5], [5, 5]] as const) {own.beam([a, b, -1], [a, b, 3], 0.6, steel(style));}
            own.box(0, 0, [6, 6], 15, 4, { role: style.roof, finish: "paint" });
            own.round([[1.5, 19], [1.3, 40]], 14, { role: "worksSteel", finish: "paint" });
            own.round([[1.3, 40], [1, 40], [1, 38]], 14, dark);
            gallery(own, 1.4, 34, style);
            own.lamp([0, 0, 41], "warning");
        }
        at.plume([9, 0, 40], "smoke", 1, 34);
    });
    const spheres = 2 + Math.floor(next() * 2);
    const big = Math.min(11, (d - 90) / 4 + 6);
    for (let n = 0; n < spheres; n++) {kit.stand(-w / 2 + 18 + n * (2 * big + 8), d / 2 - big - 8, big + 2, at => {sphere(at, big, "worksWhite", style, seed + n / 7);});}
    kit.stand(w / 2 - 14, d / 2 - 16, 8, at =>
    {
        // The flare: what can't be used burns at the top of a mast.
        at.mast(0, 68, [7, 2.2], 12, 0.4, { role: "worksRed", finish: "paint" });
        at.pipe([[-6, 0, 2], [0, 0, 2], [0, 0, 74]], 0.7, steel(style), 10);
        if (at.alive) {at.round([[0.5, 74.2], [1.7, 77], [1.3, 81], [0.1, 87]], 10, { role: "flame", finish: "flame", seed }, true);}
        at.lamp([0, 2, 70], "warning");
        at.plume([0, 0, 86], "smoke", 1.2, 45);
    });
};

const tanks: Build = (kit, [w, d], next, style) =>
{
    const [columns, rows] = [3, d > 160 ? 3 : 2];
    const role = pick<Role>(["worksWhite", "worksWhite", "worksSand", "worksSteel"], next);
    for (let j = 0; j < rows; j++)
    {
        for (let i = 0; i < columns; i++)
        {
            const [radius, height, seed, split] = [13 + 5.5 * next(), 11 + 9 * next(), next(), next() < 0.2];
            const [x, y] = [(i + 0.5) * w / columns - w / 2, (j + 0.5) * d / rows - d / 2];
            // Some spots have four small ones instead.
            if (split) {for (const [a, b] of [[-9, -9], [9, -9], [-9, 9], [9, 9]] as const) {kit.stand(x + a, y + b, 8, at => {tank(at, 6.5, height * 1.15, role, style, seed + (a + 2 * b) / 90);});}}
            else {kit.stand(x, y, radius + 2, at => {tank(at, radius, height, role, style, seed);});}
            kit.stand(x, y + d / rows / 2 - 3.4, 4, at => {at.pipe([[0, 2, 1.2], [0, -5, 1.2]], 0.45, steel(style));});
        }
        // A bund round every row, and the pipes that join it.
        const y = (j + 1) * d / rows - d / 2;
        kit.stand(0, y - 1.4, 3, at =>
        {
            at.pipe([[-w / 2 + 3, 0, 1.2], [w / 2 - 3, 0, 1.2]], 0.5, { role: "worksWhite", finish: "paint" });
            at.pipe([[-w / 2 + 3, -1.4, 0.8], [w / 2 - 3, -1.4, 0.8]], 0.32, { role: "worksRust", finish: "paint" });
        });
    }
    for (const x of [-w / 2 + 2, w / 2 - 2]) {kit.stand(x, -d / 2 + 4, 2, at => {lightMast(at, 21, style);});}
};

const halls: Build = (kit, [w, d], next, style) =>
{
    const [seed, bays] = [next(), 5 + Math.floor(next() * 3)];
    const role: Role = next() < 0.35 ? "worksBrick" : style.wall;
    const [length, depth] = [w - 22, Math.min(d * 0.52, 86)];
    kit.stand(0, d / 2 - depth / 2 - 4, 40, at =>
    {
        // A works hall under a sawtooth roof, its steep sides glazed.
        const bay = length / bays;
        const turned = at.at(0, 0, 0, Math.PI / 2);
        for (let n = 0; n < bays; n++)
        {
            const x = (n + 0.5) * bay - length / 2;
            turned.hall(0, -x, depth, [[-bay / 2, 0], [-bay / 2, 17.5], [bay / 2, 11], [bay / 2, 0]], { role, finish: role === "worksBrick" ? "concrete" : "cladding", seed }, { role: style.roof, finish: "cladding", seed });
            at.face([[x + bay / 2 + 0.05, -depth / 2 + 1, 11.6], [x + bay / 2 + 0.05, depth / 2 - 1, 11.6], [x + bay / 2 + 0.05, depth / 2 - 1, 17], [x + bay / 2 + 0.05, -depth / 2 + 1, 17]], { role: "worksGlass", finish: "ribbon", seed: seed + n / 11 });
            const front = -depth / 2 - 0.1;
            at.face([[x - 3, front, 0], [x + 3, front, 0], [x + 3, front, 6], [x - 3, front, 6]], { role: n % 2 === 0 ? "worksDark" : style.accent, finish: "cladding", seed });
            at.lamp([x, front - 1, 7.4], "flood");
        }
    });
    const [storeys, stack] = [4 + Math.floor(next() * 4), next() < 0.7];
    kit.stand(-w / 2 + 24, -d / 2 + 14, 16, at => {office(at, [34, 14, storeys * 3.4], style, seed);});
    kit.stand(w * 0.12, -d / 2 + 18, 20, at => {gableHall(at, [40, 22, 10], style, seed + 0.3, style.accent);});
    if (stack) {kit.stand(w / 2 - 14, -d / 2 + 16, 6, at => {chimney(at, 62, [3.2, 2], "smoke", style);});}
    else {kit.stand(w / 2 - 14, -d / 2 + 16, 8, at => {waterTower(at, style, seed);});}
};

function waterTower(kit: Kit, style: Style, seed: number): void
{
    kit.round([[2.2, 0], [1.7, 27]], 16, { role: "worksWhite", finish: "paint", seed });
    kit.round([[1.7, 27], [8, 32], [8.6, 36], [7, 41], [0, 43]], 28, { role: "worksWhite", finish: "paint", seed }, true);
    kit.round([[8.7, 34], [8.75, 37]], 28, { role: style.accent, finish: "paint", seed });
    kit.lamp([0, 0, 44], "warning");
}

function crate(kit: Kit, x: number, y: number, z: number, role: Role, seed: number): void
{
    kit.box(x, y, [12.2, 2.5], z, 2.6, { role, finish: "cladding", seed });
}

const yard: Build = (kit, [w, d], next, style) =>
{
    const rows = 4;
    for (let block = 0; block < 2; block++)
    {
        const y0 = block * 32 - d * 0.02;
        for (let i = 0; i < Math.floor((w - 24) / 13.6); i++)
        {
            const x = i * 13.6 - w / 2 + 20;
            const stacks = Array.from({ length: rows }, () => ({ high: Math.floor(next() * 4.4), roles: [pick(crates, next), pick(crates, next), pick(crates, next), pick(crates, next)], seed: next() }));
            kit.stand(x, y0 + 5, 9, at => {stacks.forEach(({ high, roles, seed }, j) => {for (let z = 0; z < high; z++) {crate(at, 0, j * 3 - 5, z * 2.6, roles[z] ?? "worksRed", (seed + z / 5) % 1);}});});
        }
    }
    const reach = next();
    kit.stand((reach - 0.5) * w * 0.5, 20 - d * 0.02, 10, at =>
    {
        // A gantry crane across both blocks.
        const paint: Paint = { role: "worksYellow", finish: "paint" };
        for (const y of [-26, 26])
        {
            for (const x of [-7, 7]) {at.beam([x, y, 0], [x * 0.5, y, 21], 1.1, paint);}
            at.beam([-7, y, 1], [7, y, 1], 1.4, paint);
            at.beam([-5, y, 9], [5, y, 9], 0.7, paint);
        }
        for (const x of [-3, 3]) {at.girder([x, -36, 21], [x, 36, 21], 2.6, 16, 0.4, paint);}
        at.box(0, 8, [7, 6], 23.8, 3, { role: "worksWhite", finish: "paint" });
        at.box(4.6, 12, [2.6, 3], 17.6, 3, { role: "worksGlass", finish: "ribbon", seed: 0.4 });
        for (const y of [6, 10]) {at.beam([0, y, 24], [0, y, 11], 0.12, dark);}
        crate(at.at(0, 8, 0, Math.PI / 2), 0, 0, 8.4, "worksRed", 0.3);
        for (const y of [-36, 36]) {at.lamp([0, y, 24.6], "warning");}
        for (const y of [-20, 0, 20]) {at.lamp([0, y, 20.8], "flood");}
    });
    const [seed, jib] = [next(), next() * 6];
    kit.stand(-w * 0.2, -d / 2 + 16, 22, at => {gableHall(at, [52, 20, 9], style, seed);});
    kit.stand(w * 0.32, -d / 2 + 16, 6, at => {towerCrane(at, 52, jib, style);});
    for (const x of [-w / 2 + 3, w / 2 - 3]) {kit.stand(x, d / 2 - 6, 2, at => {lightMast(at, 26, style);});}
};

function towerCrane(kit: Kit, height: number, angle: number, style: Style): void
{
    const paint: Paint = { role: "worksYellow", finish: "paint" };
    kit.box(0, 0, [6, 6], 0, 1.2, concrete);
    kit.mast(1, height, [2, 2], 14, 0.28, paint);
    const top = kit.at(0, 0, height + 1, angle);
    top.box(0, 0, [2.8, 2.8], 0, 2.4, paint);
    top.box(2.2, -1.6, [2, 2], 0.2, 2.4, { role: "worksGlass", finish: "ribbon", seed: 0.2 });
    top.girder([0, 0, 2.4], [46, 0, 2.4], 1.6, 16, 0.22, paint);
    top.girder([0, 0, 2.4], [-14, 0, 2.4], 1.6, 5, 0.22, paint);
    top.box(-12.5, 0, [3, 2.4], 0.6, 2.6, concrete);
    top.beam([0, 0, 2], [0, 0, 11], 0.7, paint);
    for (const x of [-13, 30]) {top.beam([0, 0, 10.8], [x, 0, 4], 0.14, steel(style));}
    top.beam([33, 0, 2.6], [33, 0, -22], 0.12, dark);
    for (const x of [-13, 0, 46]) {top.lamp([x, 0, x === 0 ? 11.6 : 4.8], "warning");}
}

const silos: Build = (kit, [w, d], next, style) =>
{
    const [radius, height, seed, count] = [6.4 + 1.4 * next(), 32 + 9 * next(), next(), Math.floor((w - 40) / 17)];
    const long = count * 2 * radius;
    kit.stand(-6, d / 2 - 24, 20, at =>
    {
        for (let i = 0; i < count; i++) {for (const y of [-radius, radius]) {at.at((i + 0.5) * 2 * radius - long / 2, y).round([[radius, 0], [radius, height], [radius * 0.9, height]], 24, { ...concrete, seed: seed + i / 9 });}}
        // The gallery on top that fills them, and the lift tower at its end.
        at.box(0, 0, [long, 4 * radius * 0.86], height - 0.4, 0.8, concrete);
        at.box(0, 0, [long, 7], height + 0.4, 5.6, { role: style.wall, finish: "ribbon", seed }, { role: style.roof, finish: "cladding" });
        at.box(long / 2 + 6, 0, [12, 14], 0, height + 18, { ...concrete, seed: seed + 0.5 });
        at.box(long / 2 + 6, 0, [12.4, 14.4], height + 9, 6, { role: "worksGlass", finish: "ribbon", seed });
        at.box(long / 2 + 6, 0, [12.4, 14.4], height + 15.6, 2.4, { role: style.accent, finish: "paint" });
        at.lamp([long / 2 + 6, 0, height + 19], "warning");
        at.lamp([long / 2 + 6, -8, 7], "flood");
        at.lamp([-long / 2 + 4, -2 * radius - 1, 7], "flood");
    });
    const [heapHeight, domed] = [11 + 5 * next(), next() < 0.5];
    kit.stand(-w * 0.26, -d / 2 + 27, 25, at =>
    {
        if (domed)
        {
            const dome = Array.from({ length: 8 }, (_, n): readonly [number, number] => [24 * Math.cos(n * Math.PI / 14), 24 * 0.8 * Math.sin(n * Math.PI / 14)]);
            at.round(dome, 36, { role: "worksWhite", finish: "paint", seed }, true);
            at.lamp([0, 0, 20], "warning");
        }
        else {heap(at, 23, heapHeight, style.ore, seed);}
    });
    kit.stand(0, -4, 5, () => {conveyor(kit, [-w * 0.26, -d / 2 + 27, domed ? 20 : heapHeight + 5], [long / 2, d / 2 - 24, height + 6], style);});
    kit.stand(w * 0.27, -d / 2 + 18, 20, at => {gableHall(at, [44, 24, 12], style, seed + 0.2);});
};

const headframe: Build = (kit, [w, d], next, style) =>
{
    const [height, seed] = [44 + 14 * next(), next()];
    const red: Paint = { role: style.accent, finish: "paint", seed };
    kit.stand(0, 2, 22, at =>
    {
        // The winding tower over the shaft: an upright frame, two raking legs and the wheels.
        at.mast(0, height, [9, 7], 7, 0.8, red);
        for (const y of [-3.6, 3.6]) {at.beam([32, y * 1.5, 0], [3, y, height - 3], 1.3, red);}
        for (const share of [0.3, 0.6]) {const x = 32 - 29 * share; at.beam([x, -5, (height - 3) * share], [x, 5, (height - 3) * share], 0.7, red);}
        at.box(0, 0, [10, 10], height, 0.6, steel(style));
        for (const y of [-1.8, 1.8]) {wheel(at, [0, y, height + 4.6], 4, style); at.beam([2, y, height + 8], [58, y, 8], 0.16, dark);}
        for (const y of [-3.4, 3.4]) {at.beam([-3.5, y, height], [0, y, height + 5], 0.6, red); at.beam([3.5, y, height], [0, y, height + 5], 0.6, red);}
        at.box(0, 0, [15, 15], 0, 13, { role: style.wall, finish: "cladding", seed });
        at.lamp([0, 0, height + 10], "warning");
        for (const y of [-5, 5]) {at.lamp([0, y, height * 0.6], "warning"); at.lamp([0, y * 1.8, 14], "flood");}
    }, Math.PI);
    kit.stand(-62 + Math.max(0, 70 - w / 2), 2, 14, at => {gableHall(at, [20, 24, 12], style, seed + 0.4, "worksBrick");});
    const heaps = [next(), next()];
    heaps.forEach((size, n) =>
    {
        const [x, y] = [w * (n === 0 ? 0.28 : 0.3), n === 0 ? d / 2 - 30 : -d / 2 + 28];
        const high = 12 + 6 * size;
        kit.stand(x, y, 27, at => {heap(at, 25, high, n === 0 ? style.ore : "worksSlag", size);});
        kit.stand(x / 2, y / 2, 4, () => {conveyor(kit, [7, 2, 8], [x, y, high + 4], style);});
    });
    kit.stand(-w * 0.28, d / 2 - 14, 18, at => {office(at, [36, 13, 10.2], style, seed);});
    kit.stand(-w * 0.28, -d / 2 + 14, 18, at => {gableHall(at, [44, 20, 9], style, seed + 0.1);});
};

// A spoked wheel upright in the plane of the first and third axis.
function wheel(kit: Kit, [x, y, z]: Spot, radius: number, style: Style): void
{
    const at = (n: number, r = radius): Spot => [x + r * Math.cos(n * Math.PI / 8), y, z + r * Math.sin(n * Math.PI / 8)];
    for (let n = 0; n < 16; n++)
    {
        kit.beam(at(n), at(n + 1), 0.6, steel(style));
        if (n % 2 === 0) {kit.beam([x, y, z], at(n), 0.24, steel(style));}
    }
}

const derricks: Build = (kit, [w, d], next, style) =>
{
    for (let n = 0; n < 4; n++)
    {
        const [height, seed] = [30 + 12 * next(), next()];
        const [x, y] = [(n % 2 - 0.5) * w * 0.5, (n < 2 ? -0.25 : 0.25) * d];
        kit.stand(x, y, 20, at =>
        {
            // A drilling rig on its raised floor, with its mud tanks and pipes laid out beside it.
            at.box(0, 0, [13, 13], 5, 1, steel(style));
            for (const [a, b] of [[-6, -6], [6, -6], [-6, 6], [6, 6], [0, -6], [0, 6]] as const) {at.beam([a, b, -1], [a, b, 5], 0.8, steel(style));}
            at.mast(6, height, [8, 2.4], 9, 0.45, { role: style.accent, finish: "paint", seed });
            at.box(0, 0, [3, 3], height + 6, 1.6, steel(style));
            at.beam([0, 0, 6], [0, 0, height + 4], 0.4, dark);
            at.box(-4, -3.4, [4, 3], 6, 3, { role: "worksWhite", finish: "windows", seed });
            at.box(16, 0, [7, 18], 0, 3, { role: style.wall, finish: "cladding", seed });
            at.at(-17, 0).round([[2.6, 0], [2.6, 7], [0, 8]], 14, { role: "worksWhite", finish: "paint", seed });
            if (!at.far) {for (let k = 0; k < 9; k++) {at.pipe([[-10, -14 - k * 0.6, 1], [9, -14 - k * 0.6, 1]], 0.26, { role: "worksRust", finish: "paint" }, 6);}}
            at.beam([10, -12, 0], [6, -6, 6], 1.2, steel(style));
            at.lamp([0, 0, height + 8.6], "warning");
            at.lamp([-5, -7, 8.6], "flood");
            at.lamp([5, 6, height * 0.6], "flood");
        }, Math.floor(seed * 4) * Math.PI / 2);
    }
    kit.stand(0, 0, 5, at => {at.pipe([[-w * 0.3, 0, 1.2], [w * 0.3, 0, 1.2]], 0.5, { role: "worksYellow", finish: "paint" });});
};

const crusher: Build = (kit, [w, d], next, style) =>
{
    const [seed, left, right] = [next(), 13 + 5 * next(), 11 + 5 * next()];
    kit.stand(4, 0, 20, at =>
    {
        // The crusher stands in a stepped tower fed from the ore's heap.
        at.box(0, 0, [30, 26], 0, 22, { role: style.wall, finish: "cladding", seed }, { role: style.roof, finish: "concrete" });
        at.box(-4, 0, [18, 20], 22, 13, { role: style.wall, finish: "cladding", seed: seed + 0.3 }, { role: style.roof, finish: "concrete" });
        at.box(-4, 0, [18.3, 20.3], 29, 3, { role: "worksGlass", finish: "ribbon", seed });
        at.box(0, 0, [30.3, 26.3], 15, 2.4, { role: style.accent, finish: "paint" });
        at.at(22, 0).round([[4, 4], [4, 15], [1, 18]], 18, steel(style));
        for (const [a, b] of [[19, -3], [25, -3], [19, 3], [25, 3]] as const) {at.beam([a, b, 0], [a, b, 5], 0.6, steel(style));}
        at.lamp([-4, 0, 36], "warning");
        for (const x of [-10, 10]) {at.lamp([x, -14, 7], "flood");}
    });
    const spots = [[-w * 0.31, d / 2 - 30, 27, left], [w * 0.31, d / 2 - 28, 24, right], [w * 0.3, -d / 2 + 27, 23, right * 0.9]] as const;
    spots.forEach(([x, y, radius, height], n) =>
    {
        kit.stand(x, y, radius + 1, at => {heap(at, radius, height, n === 0 ? "worksSlag" : style.ore, seed + n / 4);});
        kit.stand(x * 0.6, y * 0.6, 4, () => {conveyor(kit, [4 + Math.sign(x) * 10, Math.sign(y) * 8, 24], [x, y, height + 5], style);});
    });
    kit.stand(-w * 0.3, -d / 2 + 18, 20, at => {gableHall(at, [42, 24, 11], style, seed + 0.5);});
};

const excavator: Build = (kit, [w, d], next, style) =>
{
    const [seed, swing] = [next(), 0.35 * (next() - 0.5)];
    const paint: Paint = { role: style.accent, finish: "paint", seed };
    kit.stand(-6, -8, 26, at =>
    {
        // A bucket-wheel excavator, the biggest thing on the site: crawlers, a slewing deck, a boom with the wheel, another with its counterweight and a mast that holds both by cables.
        for (const [x, y] of [[-9, -8], [-9, 8], [10, 0]] as const) {at.box(x, y, [17, 5], 0, 4.2, dark); at.box(x, y, [13, 4], 4.2, 1.6, steel(style));}
        at.round([[13, 6], [13, 8.4], [8, 8.4]], 28, steel(style));
        at.box(0, 0, [24, 17], 8.4, 3, paint);
        at.box(-4, 0, [13, 13], 11.4, 9, { role: "worksWhite", finish: "cladding", seed }, { role: style.roof, finish: "concrete" });
        at.box(-4, 0, [13.2, 13.2], 16.6, 2, { role: "worksGlass", finish: "ribbon", seed });
        const tip: Spot = [58, 0, 13];
        at.girder([8, 0, 13], tip, 5, 12, 0.7, paint);
        at.girder([-8, 0, 15], [-40, 0, 21], 5, 8, 0.7, paint);
        at.box(-42, 0, [9, 10], 17, 8, { role: "worksConcrete", finish: "hazard", seed });
        for (const y of [-4, 4]) {at.beam([2, y, 11], [-3, y * 0.4, 45], 1.3, paint); at.beam([-9, y, 18], [-3, y * 0.4, 45], 1, paint);}
        for (const [x, z] of [[56, 18], [32, 18], [-38, 26], [-22, 22]] as const) {for (const y of [-1.6, 1.6]) {at.beam([-3, y, 44.5], [x, y, z], 0.26, dark);}}
        for (const y of [-1.4, 1.4]) {wheel(at, [64, y, 13], 9.5, style);}
        for (let n = 0; n < 12; n++)
        {
            const [c, s] = [Math.cos(n * Math.PI / 6), Math.sin(n * Math.PI / 6)];
            at.at(64 + 10.4 * c, 0).box(0, 0, [2.4, 4.2], 13 + 10.4 * s - 1.2, 2.4, { role: "worksRust", finish: "paint", seed });
        }
        at.box(48, -4, [4, 3], 19, 3.4, { role: "worksGlass", finish: "ribbon", seed: 0.1 });
        for (const [x, y, z] of [[-3, 0, 46], [66, 0, 25], [-44, 0, 26]] as const) {at.lamp([x, y, z], "warning");}
        for (const x of [14, 30, 46]) {at.lamp([x, -3, 13], "flood");}
        at.lamp([-10, -9, 12], "flood");
    }, swing);
    // The face it digs at, and what it has thrown behind it.
    const sizes = [next(), next(), next(), next()];
    sizes.forEach((size, n) => {kit.stand(w / 2 - 22 - 8 * size, (n - 1.5) * Math.min(36, d / 4), 22, at => {heap(at, 24, 11 + 7 * size, style.ore, size);});});
    kit.stand(-w / 2 + 20, d / 2 - 22, 16, at => {gableHall(at, [30, 18, 9], style, seed);});
    kit.stand(-w / 2 + 24, -d / 2 + 24, 22, at => {heap(at, 21, 12, "worksSlag", seed);});
};

const camp: Build = (kit, [w, d], next, style) =>
{
    // Where the crew lives: rows of long modules joined by tubes, domes and a mast.
    const seed = next();
    for (let n = 0; n < 6; n++)
    {
        const own = next();
        const [x, y] = [-w * 0.3 + (n % 2) * 40, (Math.floor(n / 2) - 1) * 24];
        kit.stand(x, y, 16, at =>
        {
            at.hall(0, 0, 32, [[-5, 0], [-5.4, 3], [-3.8, 6.4], [0, 7.6], [3.8, 6.4], [5.4, 3], [5, 0]], { role: "worksWhite", finish: "paint", seed: own }, { role: "worksWhite", finish: "paint", seed: own });
            for (const side of [-1, 1]) {at.at(0, side * 5.5, 0, side < 0 ? 0 : Math.PI).face([[-14, 0, 2.4], [14, 0, 2.4], [14, 0, 4.1], [-14, 0, 4.1]], { role: "worksGlass", finish: "ribbon", seed: own });}
            at.box(-16.4, 0, [1.2, 6], 0, 5, { role: style.accent, finish: "paint" });
            at.lamp([-17.6, 0, 5.4], "flood");
        });
    }
    kit.stand(-w * 0.3 + 20, 0, 5, at => {at.pipe([[0, -28, 1.8], [0, 28, 1.8]], 1.9, { role: "worksWhite", finish: "paint" }, 12);});
    for (const [x, y, radius] of [[w * 0.27, d * 0.2, 19], [w * 0.36, -d * 0.12, 11], [w * 0.14, -d * 0.2, 11]] as const)
    {
        kit.stand(x, y, radius + 1, at =>
        {
            const dome = Array.from({ length: 9 }, (_, n): readonly [number, number] => [radius * Math.cos(n * Math.PI / 16), 2 + radius * 0.72 * Math.sin(n * Math.PI / 16)]);
            at.round([[radius, 0], [radius, 2]], 32, concrete);
            at.round(dome, 32, { role: radius > 15 ? "worksGlass" : "worksWhite", finish: radius > 15 ? "windows" : "paint", seed }, true);
            hoop(at, radius * 0.72, 2 + radius * 0.5, { role: style.accent, finish: "paint" });
            at.lamp([-radius - 1, 0, 3.4], "flood");
        });
    }
    kit.stand(w * 0.02, d / 2 - 14, 6, at => {at.mast(0, 36, [3, 1], 8, 0.3, { role: "worksRed", finish: "paint" }); at.beam([0, 0, 36], [0, 0, 44], 0.2, steel(style)); at.lamp([0, 0, 44.4], "warning");});
    kit.stand(w * 0.36, -d / 2 + 14, 12, at => {for (const x of [-7, 0, 7]) {at.at(x, 0).round([[2.8, 0], [2.8, 9], [0, 10]], 16, { role: "worksWhite", finish: "paint", seed });}});
};

const silver: Paint = { role: "worksWhite", finish: "paint", seed: 0.15 };

const wells: Build = (kit, [w, d], next, style) =>
{
    // Wellheads whose steam runs in silver pipes, bent into loops so that they can stretch, to the line at the back.
    const back = d / 2 - 8;
    kit.stand(0, back, 5, at => {for (const [y, r] of [[0, 1], [2.6, 0.7]] as const) {at.pipe([[-w / 2, y, 2], [w / 2, y, 2]], r, silver, 12);}});
    for (let n = 0; n < 5; n++)
    {
        const [seed, shift, strong] = [next(), next(), next()];
        const [x, y] = [(n + 0.5) * w / 5 - w / 2, -d / 2 + 24 + shift * d * 0.34];
        kit.stand(x, y, 11, at =>
        {
            at.box(0, 0, [15, 15], 0, 0.5, concrete);
            at.round([[1.3, 0.5], [1.3, 2.4], [0.7, 2.6], [0.7, 5.4], [1.1, 5.6], [1.1, 6.4], [0, 6.6]], 14, { role: "worksRed", finish: "paint", seed });
            at.pipe([[-3, 0, 4], [3, 0, 4]], 0.5, { role: "worksRed", finish: "paint", seed }, 10);
            at.box(-5.4, 4, [4, 4], 0.5, 3, { role: style.wall, finish: "cladding", seed });
            // The silencer: a fat pot that lets off what the turbines don't take.
            at.at(5, -4.4).round([[2, 0], [2, 6.4], [1.7, 6.4], [1.7, 3]], 18, { ...concrete, seed });
            at.pipe([[1.4, 0, 4], [5, -2, 4], [5, -4, 4]], 0.45, silver, 10);
            at.lamp([-5.4, 1.6, 4.4], "flood");
            at.plume([5, -4.4, 6], "steam", 1.7, 26 + 40 * strong);
            const [far, line]: [number, Spot[]] = [back - y, [[0, 0.8, 4], [0, 4, 4], [0, 6, 2]]];
            for (let run = 12; run + 14 < far; run += 26) {line.push([0, run, 2], [0, run, 7], [6, run, 7], [6, run + 8, 7], [0, run + 8, 7], [0, run + 8, 2]);}
            line.push([0, far, 2]);
            at.pipe(line, 0.75, silver, 10);
            for (let run = 9; run < far; run += 9) {at.box(0, run, [2.4, 0.5], 0, 1.2, steel(style));}
        });
    }
};

const turbine: Build = (kit, [w, d], next, style) =>
{
    const seed = next();
    kit.stand(-w * 0.1, -d / 2 + 26, 40, at =>
    {
        // The turbines' hall under one curved roof, glazed at its end.
        const arch = Array.from({ length: 11 }, (_, n): readonly [number, number] => [-17 * Math.cos(n * Math.PI / 10), 8 + 13 * Math.sin(n * Math.PI / 10)]);
        at.hall(0, 0, 78, [[-17, 0], ...arch, [17, 0]], { role: style.wall, finish: "cladding", seed }, { role: style.accent, finish: "cladding", seed });
        for (const side of [-1, 1]) {at.at(side * 39.1, 0, 0, side * Math.PI / 2).face([[-13, 0, 3], [13, 0, 3], [13, 0, 12], [8, 0, 17], [-8, 0, 17], [-13, 0, 12]], { role: "worksGlass", finish: "windows", seed });}
        at.face([[-34, -17.1, 3], [34, -17.1, 3], [34, -17.1, 6.4], [-34, -17.1, 6.4]], { role: "worksGlass", finish: "ribbon", seed });
        for (const x of [-30, -10, 10, 30]) {at.lamp([x, -18, 8], "flood");}
        for (const x of [-20, 0, 20]) {at.pipe([[x, 16, 5], [x, 24, 5], [x, 24, 2], [x, 34, 2]], 1.1, silver, 12);}
    });
    const cells = Math.floor((w - 20) / 17);
    kit.stand(0, d / 2 - 16, 12, at =>
    {
        // A row of cooling cells, each with its fan and its steam.
        at.box(0, 0, [cells * 16, 18], 0, 3.5, concrete);
        at.box(0, 0, [cells * 16, 17], 3.5, 9, { role: style.wall, finish: "cladding", seed: seed + 0.3 }, concrete);
        for (let n = 0; n < cells; n++)
        {
            const x = (n + 0.5) * 16 - cells * 8;
            const fan = at.at(x, 0);
            fan.round([[6.4, 12.4], [5.4, 14], [5.8, 17], [5.5, 17], [5.2, 13]], 24, { role: "worksWhite", finish: "paint", seed });
            fan.round([[5.3, 14], [0, 14]], 16, dark);
            fan.plume([0, 0, 16.6], "steam", 4.6, 62);
            if (n % 2 === 0) {fan.lamp([0, -10, 5], "flood");}
        }
        for (const y of [-8.5, 8.5]) {at.beam([-cells * 8, y, 13.6], [cells * 8, y, 13.6], 0.12, steel(style));}
    });
    kit.stand(w * 0.37, -d / 2 + 15, 14, at => {office(at, [24, 14, 13.6], style, seed);});
};

const separators: Build = (kit, [w, d], next, style) =>
{
    for (let n = 0; n < 4; n++)
    {
        const [seed, strong] = [next(), next()];
        kit.stand((n - 1.5) * w / 4.4, -d * 0.08, 14, at =>
        {
            // Steam and water part in the upright vessel; the steam goes on, the water to the lying one.
            column(at, 2.4, 19 + 5 * seed, "worksWhite", style, seed);
            at.pipe([[-9, 7, 4], [-9, 21, 4]], 2.3, { role: "worksWhite", finish: "paint", seed }, 16);
            for (const y of [9, 19]) {at.box(-9, y, [4, 1], 0, 2.4, concrete);}
            at.pipe([[0, 2.4, 9], [0, 14, 9], [0, 14, 2], [0, d * 0.4, 2]], 0.8, silver, 12);
            at.pipe([[-9, 7, 4], [-9, 3, 4], [-2, 0, 4]], 0.6, silver, 10);
            const pot = at.at(3, -18);
            pot.round([[4.6, 0], [4.6, 8.6], [4.2, 8.6], [4.2, 4]], 24, { ...concrete, seed });
            gallery(pot, 4.6, 7.4, style);
            pot.plume([0, 0, 8], "steam", 4, 50 + 60 * strong);
            at.pipe([[2, 0, 3], [3, -12, 3], [3, -14, 3]], 0.7, silver, 10);
            at.lamp([-3, -3, 7], "flood");
        });
    }
    kit.stand(0, d / 2 - 8, 5, at => {for (const [y, r] of [[0, 1], [2.6, 0.7]] as const) {at.pipe([[-w / 2, y, 2], [w / 2, y, 2]], r, silver, 12);}});
    const seed = next();
    kit.stand(0, -d / 2 + 15, 22, at => {gableHall(at, [46, 18, 9], style, seed);});
};

const pool: Build = (kit, [w, d], next, style) =>
{
    // What comes up with the steam settles in warm milky pools.
    const shapes = [[-w * 0.2, d * 0.13, 0.25], [w * 0.24, -d * 0.03, 0.17], [w * 0.22, d * 0.33, 0.12]] as const;
    for (const [x, y, share] of shapes)
    {
        const [wobble, seed] = [next() * 6, next()];
        const size = Math.min(share * w, share * d * 1.2);
        kit.stand(x, y, size * 1.2, at =>
        {
            const edge = (grow: number, z: number): Spot[] => Array.from({ length: 28 }, (_, n) =>
            {
                const angle = n * Math.PI / 14;
                const r = size * (1 + 0.13 * Math.sin(2 * angle + wobble) + 0.07 * Math.sin(5 * angle + 2 * wobble)) + grow;
                return [r * Math.cos(angle) * 1.12, r * Math.sin(angle) * 0.9, z];
            });
            const [rim, brim, water] = [edge(5, -0.2), edge(2.2, 1), edge(0, 0.7)];
            const salt: Paint = { role: "worksWhite", finish: "ore", seed };
            for (let n = 0; n < 28; n++)
            {
                const m = (n + 1) % 28;
                const [a, b, c, e, f, g] = [rim[n], rim[m], brim[n], brim[m], water[n], water[m]];
                if (!a || !b || !c || !e || !f || !g) {continue;}
                at.face([a, b, e, c], { ...salt, role: "worksSand" });
                at.face([c, e, g, f], salt);
            }
            water.forEach((a, n) => {at.face([[0, 0, 0.7], a, water[(n + 1) % 28] ?? a], { role: "worksPool", finish: "pool", seed });});
            for (const [a, b] of [[-0.4, 0.2], [0.35, -0.3], [0.2, 0.45]] as const) {at.plume([a * size, b * size, 0], "steam", size * 0.07, 20);}
        });
    }
    const seed = next();
    kit.stand(-w * 0.28, -d / 2 + 14, 16, at => {office(at, [30, 13, 6.8], style, seed);});
    kit.stand(w * 0.1, -d / 2 + 13, 12, at => {for (const x of [-11, 0, 11]) {tank(at.at(x, 0), 4.4, 8, "worksWhite", style, seed);}});
    kit.stand(-w * 0.05, -d / 2 + 26, 3, at => {at.pipe([[-w * 0.3, 0, 1.6], [w * 0.4, 0, 1.6]], 0.8, silver, 12);});
};

/** Small things left about, each with the ground it needs. */
const things: readonly { radius: number; build: (kit: Kit, role: Role, seed: number) => void }[] = [
    // A lorry with its trailer.
    { radius: 8, build: (kit, role, seed) =>
    {
        kit.box(1.6, 0, [11, 2.5], 1.1, 2.7, { role: "worksWhite", finish: "cladding", seed });
        kit.box(-5.8, 0, [2.4, 2.4], 0.6, 2.5, { role, finish: "paint", seed });
        kit.box(-6.95, 0, [0.2, 2.1], 1.8, 1, { role: "worksGlass", finish: "ribbon", seed: 0.9 });
        for (const x of [-5.6, -2.4, 4.6, 6]) {kit.box(x, 0, [1, 2.3], 0, 1, dark);}
    } },
    // A few crates, some on top of others.
    { radius: 8, build: (kit, role, seed) =>
    {
        crate(kit, 0, 0, 0, role, seed);
        crate(kit, 0.8, 3, 0, "worksSteel", seed / 2);
        if (seed > 0.4) {crate(kit, 0.2, 0.2, 2.6, "worksRust", seed / 3);}
    } },
    // Pipes in a pile.
    { radius: 6, build: kit => {for (const [y, z] of [[-1.1, 0.5], [0, 0.5], [1.1, 0.5], [-0.55, 1.45], [0.55, 1.45], [0, 2.4]] as const) {kit.pipe([[-5, y, z], [5, y, z]], 0.5, { role: "worksRust", finish: "paint", seed: 0.3 });}} },
    // A pick-up.
    { radius: 3.4, build: (kit, role, seed) =>
    {
        kit.box(0, 0, [5.2, 2], 0.5, 0.8, { role, finish: "paint", seed });
        kit.box(-0.4, 0, [2, 1.8], 1.3, 0.75, { role: "worksGlass", finish: "ribbon", seed: 0.9 }, { role, finish: "paint", seed });
        for (const x of [-1.6, 1.6]) {kit.box(x, 0, [0.8, 2.1], 0, 0.7, dark);}
    } },
    // Pallets and a skip.
    { radius: 4.5, build: (kit, role, seed) =>
    {
        kit.box(-2, 0, [3.6, 1.9], 0, 1.4, { role, finish: "paint", seed });
        for (const [x, y, z] of [[1.4, -1.2, 1.1], [1.6, 0.4, 0.8], [3, -0.4, 1.5]] as const) {kit.box(x, y, [1.2, 1.2], 0, z, { role: "worksSand", finish: "cladding", seed });}
    } },
    // A site hut.
    { radius: 5, build: (kit, role, seed) => {kit.box(0, 0, [7, 3], 0.3, 2.7, { role: "worksWhite", finish: "ribbon", seed }, { role, finish: "paint" });} },
];
/** Spots tried for them in a cell. */
const tries = 46;

/** Fills what a unit has left of its cell with small things, lined up as people leave them. */
export function litter(kit: Kit, [w, d]: readonly [number, number], next: () => number): void
{
    for (let n = 0; n < tries; n++)
    {
        const thing = pick(things, next);
        const [x, y, role, seed, angle] = [(next() - 0.5) * (w - 2 * thing.radius), (next() - 0.5) * (d - 2 * thing.radius), pick(crates, next), next(), Math.floor(next() * 4) * Math.PI / 2 + (next() - 0.5) * 0.16];
        if (kit.free(x, y, thing.radius)) {kit.stand(x, y, thing.radius, at => {thing.build(at, role, seed);}, angle);}
    }
}

/** What fills a cell, by unit. */
export const units: Record<UnitName, Build> = { power, refinery, tanks, halls, yard, silos, headframe, derricks, crusher, excavator, camp, wells, turbine, separators, pool };
