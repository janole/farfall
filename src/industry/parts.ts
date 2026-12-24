import type { Role } from "../palette.ts";
import type { Kit, Paint, Spot } from "./kit.ts";

// The structures that works of several kinds share, each built about its kit's origin from the
// shapes of src/industry/kit.ts: tanks, chimneys, halls, conveyors and so on.

/** The colours one site keeps to. */
export interface Style {
    wall: Role;
    accent: Role;
    roof: Role;
    steel: Role;
    /** What is dug or burnt there. */
    ore: Role;
}

/** Bare steel, for frames, pipes and railings. */
export function steel({ steel: role }: Style): Paint
{
    return { role, finish: "paint" };
}

export const concrete: Paint = { role: "worksConcrete", finish: "concrete" };
const dark: Paint = { role: "worksDark", finish: "paint" };
const glow: Paint = { role: "worksLamp", finish: "glow" };
const hazard: Paint = { role: "worksYellow", finish: "hazard" };

/** An upright tank with a low domed roof, and near by a stair round it, a railing and its number's band. */
export function tank(kit: Kit, radius: number, height: number, role: Role, style: Style, seed: number): void
{
    const shell: Paint = { role, finish: "paint", seed };
    kit.round([[radius, 0], [radius, height]], 32, shell);
    kit.round([[radius, height], [radius * 0.6, height + radius * 0.11], [0, height + radius * 0.16]], 32, { ...shell, seed: seed + 0.3 }, true);
    kit.round([[radius + 0.05, height * 0.72], [radius + 0.05, height * 0.84]], 32, { role: style.accent, finish: "paint", seed });
    kit.round([[radius + 0.8, 0], [radius + 0.8, 0.5], [radius, 0.5]], 32, concrete);
    if (kit.far) {return;}
    for (const z of [0.55, 1.1]) {hoop(kit, radius - 0.1, height + z, steel(style));}
    for (let n = 0; n < 18; n++)
    {
        const at = (share: number, out: number): Spot => [(radius + out) * Math.cos(seed * 6 + share * 1.9), (radius + out) * Math.sin(seed * 6 + share * 1.9), share * height];
        const [a, b] = [n / 18, (n + 1) / 18];
        kit.face([at(a, 0), at(a, 1.1), at(b, 1.1), at(b, 0)], steel(style));
        kit.beam(at(a, 1.1), at(b, 1.1), 0.3, steel(style));
        const [c, d] = [at(a, 1.1), at(b, 1.1)];
        kit.beam([c[0], c[1], c[2] + 1.1], [d[0], d[1], d[2] + 1.1], 0.09, steel(style));
    }
}

/** A thin ring to lean on. */
export function hoop(kit: Kit, radius: number, z: number, paint: Paint): void
{
    const at = (n: number): Spot => [radius * Math.cos(n * Math.PI / 12), radius * Math.sin(n * Math.PI / 12), z];
    for (let n = 0; n < 24; n++) {kit.beam(at(n), at(n + 1), 0.09, paint);}
}

/** A platform round something round, with its railing. */
export function gallery(kit: Kit, radius: number, z: number, style: Style, width = 1.4): void
{
    kit.round([[radius, z - 0.2], [radius + width, z - 0.2], [radius + width, z], [radius, z]], 20, steel(style));
    if (kit.far) {return;}
    hoop(kit, radius + width - 0.1, z + 1.1, steel(style));
}

/** A tapering chimney banded near its top, with warning lights and what comes out of it. */
export function chimney(kit: Kit, height: number, [below, above]: readonly [number, number], smoke: "smoke" | "steam" | null, style: Style): void
{
    const at = (share: number): readonly [number, number] => [below + (above - below) * share, height * share];
    kit.round([at(0), at(0.62)], 24, concrete);
    for (let n = 0; n < 4; n++) {kit.round([at(0.62 + n * 0.095), at(0.62 + (n + 1) * 0.095)], 24, { role: n % 2 === 0 ? "worksRed" : "worksWhite", finish: "paint" });}
    kit.round([[above, height], [above * 0.8, height], [above * 0.8, height - 4]], 24, dark);
    for (const share of [0.6, 0.97]) {gallery(kit, at(share)[0], height * share, style);}
    for (let n = 0; n < 3; n++)
    {
        const [c, s] = [Math.cos(n * 2.1), Math.sin(n * 2.1)];
        kit.lamp([(above + 0.8) * c, (above + 0.8) * s, height + 0.8], "warning");
        if (n > 0) {kit.lamp([(at(0.6)[0] + 1.6) * c, (at(0.6)[0] + 1.6) * s, height * 0.6 + 1], "warning");}
    }
    if (!kit.far) {ladder(kit, [below + 0.4, 0, 0], [above + 0.4, 0, height * 0.97], style);}
    if (smoke) {kit.plume([0, 0, height], smoke, above * 0.85, height * 1.3);}
}

/** A ladder up something, seen from outside. */
function ladder(kit: Kit, [ax, ay, az]: Spot, [bx, by, bz]: Spot, style: Style): void
{
    for (const y of [-0.45, 0.45]) {kit.beam([ax, ay + y, az], [bx, by + y, bz], 0.14, steel(style));}
}

/** A hyperbolic cooling tower on slanting legs, with its steam. */
export function coolingTower(kit: Kit, radius: number, height: number): void
{
    const lift = height * 0.07;
    const waist = 0.6;
    const at = (n: number): readonly [number, number] =>
    {
        const share = n / 12;
        const spread = share < 0.78 ? (0.78 - share) / 0.78 : (share - 0.78) * 0.9;
        return [radius * (waist + (1 - waist) * spread ** 1.7), lift + (height - lift) * share];
    };
    const shell = Array.from({ length: 13 }, (_, n) => at(n));
    const paint: Paint = { role: "worksConcrete", finish: "concrete", seed: 0.7 };
    kit.round(shell, 48, paint, true);
    const [mouth] = at(12);
    kit.round([[mouth, height], [mouth - 1, height], [mouth * 0.93, height * 0.8], [mouth * 0.93, height * 0.55]], 48, { ...paint, role: "worksSlag" }, true);
    kit.round([[mouth * 0.95, height * 0.56], [0, height * 0.56]], 24, dark);
    kit.round([[radius + 3, 0], [radius + 3, 1.2], [radius + 2.4, 1.2], [radius + 2.4, 0.4], [0, 0.4]], 48, concrete);
    const legs = kit.far ? 16 : 32;
    for (let n = 0; n < legs; n++)
    {
        const [a, b] = [2 * Math.PI * n / legs, 2 * Math.PI * (n + (n % 2 === 0 ? 1 : -1)) / legs];
        kit.beam([(radius + 1.5) * Math.cos(a), (radius + 1.5) * Math.sin(a), 0.4], [radius * Math.cos(b), radius * Math.sin(b), lift + 0.4], 1, concrete);
    }
    for (let n = 0; n < 4; n++) {kit.lamp([mouth * Math.cos(n * Math.PI / 2 + 0.4), mouth * Math.sin(n * Math.PI / 2 + 0.4), height + 0.6], "warning");}
    kit.plume([0, 0, height * 0.96], "steam", mouth * 0.75, height * 3);
}

/** A hall with a low gable along the first axis: a cladding shell on a plinth, doors, a strip of windows and vents on the ridge. */
export function gableHall(kit: Kit, [w, d, h]: readonly [number, number, number], style: Style, seed: number, role = style.wall): void
{
    const ridge = h + d * 0.1;
    kit.hall(0, 0, w, [[-d / 2, 0], [-d / 2, h], [0, ridge], [d / 2, h], [d / 2, 0]], { role, finish: "cladding", seed }, { role: style.roof, finish: "cladding", seed: seed + 0.4 });
    kit.box(0, 0, [w + 0.3, d + 0.3], 0, 1.4, concrete);
    for (const side of [-1, 1])
    {
        const strip = kit.at(0, side * (d / 2 + 0.05), 0, side < 0 ? 0 : Math.PI);
        strip.face([[-w * 0.46, 0, h * 0.72], [w * 0.46, 0, h * 0.72], [w * 0.46, 0, h * 0.88], [-w * 0.46, 0, h * 0.88]], { role: "worksGlass", finish: "ribbon", seed });
        doors(strip, w, seed);
    }
    if (kit.far) {return;}
    const vents = Math.floor(w / 11);
    for (let n = 0; n < vents; n++) {kit.box((n + 0.5) * w / vents - w / 2, 0, [4, 2.6], ridge - 0.6, 2, { role: style.roof, finish: "paint", seed });}
    for (const x of [-w / 2, w / 2]) {for (const y of [-d / 2, d / 2]) {kit.beam([x, y, 0], [x, y, h], 0.5, { role: style.accent, finish: "paint" });}}
}

// Doors for lorries along a wall whose foot is the first axis, each with a lamp over it.
function doors(kit: Kit, w: number, seed: number): void
{
    const count = Math.max(1, Math.floor(w / 18));
    for (let n = 0; n < count; n++)
    {
        const x = (n + 0.5) * w / count - w / 2;
        if (!kit.far)
        {
            kit.face([[x - 2.6, -0.2, 0], [x + 2.6, -0.2, 0], [x + 2.6, -0.2, 5], [x - 2.6, -0.2, 5]], { role: "worksDark", finish: "cladding", seed });
            for (const side of [-1, 1]) {kit.box(x + side * 2.9, -0.4, [0.5, 0.6], 0, 5.2, hazard);}
            kit.box(x, -0.6, [2, 0.5], 5.6, 0.35, glow);
        }
        if (n % 2 === 0) {kit.lamp([x, -1.2, 6], "flood");}
    }
}

/** An office block. */
export function office(kit: Kit, [w, d, h]: readonly [number, number, number], style: Style, seed: number): void
{
    kit.box(0, 0, [w, d], 0, h, { role: "worksWhite", finish: "windows", seed }, { role: style.roof, finish: "concrete" });
    kit.box(0, 0, [w + 0.4, d + 0.4], h, 0.9, { role: style.accent, finish: "paint", seed }, { role: style.roof, finish: "concrete" });
    kit.box(0, -d / 2 - 1.5, [6, 3], 0, 3.6, { role: style.accent, finish: "paint", seed });
    kit.lamp([0, -d / 2 - 3.4, 4], "flood");
    if (kit.far) {return;}
    kit.box(w * 0.2, 0, [5, 4], h + 0.9, 2.2, { role: "worksSteel", finish: "cladding", seed });
    kit.box(-w * 0.25, d * 0.1, [3, 3], h + 0.9, 1.6, steel(style));
    kit.beam([-w * 0.4, 0, h], [-w * 0.4, 0, h + 8], 0.2, steel(style));
}

/** A rack of pipes on trestles along the first axis, `height` metres up. */
export function pipeRack(kit: Kit, length: number, height: number, width: number, style: Style, roles: readonly Role[]): void
{
    const frames = Math.max(1, Math.round(length / 12));
    for (let n = 0; n <= frames; n++)
    {
        const x = n * length / frames - length / 2;
        for (const y of [-width / 2, width / 2]) {kit.beam([x, y, -1], [x, y, height + 0.3], 0.45, steel(style));}
        for (const z of [height - 0.3, height - 3]) {kit.beam([x, -width / 2, z], [x, width / 2, z], 0.4, steel(style));}
    }
    for (const y of [-width / 2, width / 2]) {kit.beam([-length / 2, y, height - 0.3], [length / 2, y, height - 0.3], 0.3, steel(style));}
    roles.forEach((role, n) =>
    {
        const y = ((n % 4 + 0.5) / 4 - 0.5) * width * 0.9;
        const z = n < 4 ? height + 0.4 : height - 2.3;
        kit.pipe([[-length / 2, y, z], [length / 2, y, z]], 0.3 + 0.13 * ((n * 7) % 4), { role, finish: "paint", seed: n / 9 });
    });
}

/** A roofed conveyor from one place up to another, on trestles. */
export function conveyor(kit: Kit, from: Spot, to: Spot, style: Style): void
{
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const length = Math.hypot(dx, dy);
    const belt = kit.at(from[0], from[1], 0, Math.atan2(dy, dx));
    const [a, b] = [from[2], to[2]];
    const [half, high] = [1.7, 3];
    const shell: Paint = { role: style.accent, finish: "cladding", seed: 0.2 };
    const lit: Paint = { role: "worksGlass", finish: "ribbon", seed: 0.6 };
    for (const side of [-1, 1])
    {
        const wall = (low: number, top: number, paint: Paint): void =>
        {
            const corners: Spot[] = [[0, side * half, a + low], [length, side * half, b + low], [length, side * half, b + top], [0, side * half, a + top]];
            belt.face(side < 0 ? corners : corners.reverse(), paint);
        };
        wall(0, 1.2, shell);
        wall(1.2, 2, lit);
        wall(2, high, shell);
    }
    belt.face([[0, -half, a + high], [length, -half, b + high], [length, half, b + high], [0, half, a + high]], { role: style.roof, finish: "cladding" });
    belt.face([[0, half, a], [length, half, b], [length, -half, b], [0, -half, a]], dark);
    const legs = Math.max(1, Math.round(length / 22));
    for (let n = 1; n <= legs; n++)
    {
        const x = (n - 0.3) * length / legs;
        const top = a + (b - a) * x / length;
        for (const side of [-1, 1]) {belt.beam([x + 0.5, side * (half + top * 0.08), -1], [x, side * half * 0.8, top], 0.5, steel(style));}
        if (top > 9) {belt.beam([x, -half - top * 0.04, top / 2], [x, half + top * 0.04, top / 2], 0.35, steel(style));}
    }
}

/** A heap of what was dug, poured in a cone. */
export function heap(kit: Kit, radius: number, height: number, role: Role, seed: number): void
{
    kit.round([[radius, 0], [radius * 0.93, height * 0.05], [radius * 0.5, height * 0.52], [radius * 0.14, height * 0.93], [0, height]], 28, { role, finish: "ore", seed }, true);
}

/** Vessels, tall and thin, such as a refinery's columns: platforms, a pipe down the side and a warning light. */
export function column(kit: Kit, radius: number, height: number, role: Role, style: Style, seed: number): void
{
    const skirt = Math.min(5, height * 0.15);
    kit.round([[radius * 1.1, 0], [radius, skirt]], 20, concrete);
    kit.round([[radius, skirt], [radius, height * 0.6], [radius * 0.82, height * 0.64], [radius * 0.82, height * 0.96], [radius * 0.5, height], [0, height + radius * 0.2]], 20, { role, finish: "paint", seed });
    for (let z = height * 0.3; z < height; z += Math.max(7, height * 0.17)) {gallery(kit, z > height * 0.6 ? radius * 0.82 : radius, z, style);}
    kit.pipe([[0, 0, height], [0, 0, height + 2.4], [radius + 1.6, 0, height + 2.4], [radius + 1.6, 0, 4], [radius + 5, 0, 4]], 0.4, steel(style));
    if (height > 30) {kit.lamp([0, 0, height + 3.4], "warning");}
    if (!kit.far) {ladder(kit, [-radius - 0.4, 0, 0], [-radius - 0.4, 0, height * 0.94], style);}
}

/** A sphere for gas on legs. */
export function sphere(kit: Kit, radius: number, role: Role, style: Style, seed: number): void
{
    const lift = radius * 1.35;
    const profile = Array.from({ length: 11 }, (_, n): readonly [number, number] => [radius * Math.sin(n * Math.PI / 10), lift - radius * Math.cos(n * Math.PI / 10)]);
    kit.round(profile, 28, { role, finish: "paint", seed }, true);
    kit.round([[radius + 0.06, lift - 0.5], [radius + 0.06, lift + 0.5]], 28, { role: style.accent, finish: "paint" });
    for (let n = 0; n < 8; n++)
    {
        const [c, s] = [Math.cos(n * Math.PI / 4), Math.sin(n * Math.PI / 4)];
        const [e, f] = [Math.cos((n + 1) * Math.PI / 4), Math.sin((n + 1) * Math.PI / 4)];
        kit.beam([radius * c, radius * s, 0], [radius * c, radius * s, lift], 0.7, steel(style));
        if (!kit.far) {kit.beam([radius * c, radius * s, 1], [radius * e, radius * f, lift - 2], 0.2, steel(style));}
    }
    gallery(kit, 0.1, lift + radius + 0.4, style, 2.2);
}

/** A mast with floodlights round its head. */
export function lightMast(kit: Kit, height: number, style: Style): void
{
    kit.beam([0, 0, -1], [0, 0, height], 0.4, steel(style));
    kit.box(0, 0, [2.4, 0.7], height, 0.6, glow);
    kit.lamp([0, 0, height + 0.3], "flood");
}
