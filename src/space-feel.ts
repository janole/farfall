import { attribute, cameraProjectionMatrix, cameraViewMatrix, clamp, float, fract, max, mix, renderGroup, screenSize, smoothstep, uniform, varying, vec2, vec4 } from "three/tsl";
import type { Node, UniformNode } from "three/webgpu";
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Mesh, MeshBasicNodeMaterial, Vector3 } from "three/webgpu";

import { atmosphereTop, referenceBody } from "./flight.ts";
import { eye, toScene } from "./origin.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { camera, canvas, scene } from "./renderer.ts";
import { starPositions } from "./scenery.ts";
import { planets, sun } from "./system.ts";

// What makes speed show in space, where nothing is near: dust in a box round the camera that
// streams past, star streaks at cruise speed, and a beacon for each far planet so it is a point
// before it is a disc. All three are camera-facing quads a few pixels wide stretched between a
// head and a tail in screen space, shaped in TSL, so they look the same on WebGPU and WebGL 2,
// where points and lines are only ever one pixel wide.
//
// The dust is a fixed set of points in a unit cube, shifted by an offset and wrapped, so they never
// run out. Above a cruising speed the offset moves on a logarithm of the speed, not the speed
// itself: at 400,000 km/s real dust would cross the box a million times a frame and strobe.

type Vec3 = Node<"vec3">;
type Vec4 = Node<"vec4">;
type Float = Node<"float">;

/** The dust box's edge, in metres; the camera is at its centre. */
const box = 400;
const dustCount = 2000;
/** Below this speed the dust moves with the world; above it, on a logarithm of the speed, in m/s. */
const dustCruise = 400;
/** How much of the seen speed the dust moves at above the cruise, on the logarithm. */
const dustSlope = 0.35;
/** The speed at which dust streaks reach their full length, in m/s. */
const dustFull = 4e8;
/** The shortest streak above the cruise and the longest at full speed, in metres; a streak is never shorter than one and a half frames' move. */
const shortStreak = 6;
const longStreak = 140;
/** The speed from which the ship counts as cruising, in m/s: the star streaks start to show. */
const cruiseSpeed = 2e5;
/** The speed at which the star streaks reach their full length, in m/s. */
const starStreakFull = 3e8;
/** The star streaks' full length, in radians across the sky. */
const starStreakLength = 0.02;
/** A planet's beacon shows while the planet is smaller on screen than this radius, in CSS pixels, and is gone above twice it. */
const beaconRadius = 3;
/** The smallest beacon, in CSS pixels across. */
const beaconSize = 4;
const beaconColours: Record<string, Role> = { Home: "shallowSea", Moon: "moonHighland", Desert: "desertSand", Ice: "iceSheet", Lava: "sulphur", Ocean: "seaSky", "Inner Moon": "moonHighland", "Outer Moon": "iceSheet", Giant: "giantCream" };

function fract1(n: number): number
{
    return n - Math.floor(n);
}

// Four corners per quad: x is 0 at the head and 1 at the tail, y is -1 and 1 across.
function quads(count: number, perQuad: Record<string, Float32Array> = {}): BufferGeometry
{
    const corners = new Float32Array(count * 8);
    const indices = new Uint32Array(count * 6);
    for (let i = 0; i < count; i++)
    {
        corners.set([0, -1, 0, 1, 1, -1, 1, 1], i * 8);
        const v = i * 4;
        indices.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], i * 6);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("corner", new BufferAttribute(corners, 2));
    for (const [name, values] of Object.entries(perQuad))
    {
        // Every corner of a quad carries its quad's value.
        const repeated = new Float32Array(count * 12);
        for (let i = 0; i < count; i++)
        {
            for (let c = 0; c < 4; c++) {repeated.set(values.subarray(i * 3, i * 3 + 3), i * 12 + c * 3);}
        }
        geometry.setAttribute(name, new BufferAttribute(repeated, 3));
    }
    geometry.setIndex(new BufferAttribute(indices, 1));
    return geometry;
}

const corner = attribute("corner", "vec2");
/** How close to the camera a streak may come; the part nearer is cut off, in metres. */
const nearest = 0.5;

/** A streak's clip position, and how far along from head (0) to tail (1) a fragment lies. */
interface Streak {
    position: Vec4;
    along: Float;
}

// A band `width` device pixels wide from head to tail, with half a width added at each end so a
// quad whose ends meet is a square. Whichever end is behind the camera is pulled forward to the
// near side; with both behind it, the quad is dropped.
function streak(head: Vec3, tail: Vec3, width: Float): Streak
{
    const h = cameraViewMatrix.mul(vec4(head, 1)).xyz;
    const t = cameraViewMatrix.mul(vec4(tail, 1)).xyz;
    const headIn = h.z.lessThan(-nearest);
    const tailIn = t.z.lessThan(-nearest);
    const cut = clamp(h.z.add(nearest).div(h.z.sub(t.z)), 0, 1);
    const start = headIn.select(float(0), cut);
    const end = tailIn.select(float(1), cut);
    const clipHead = cameraProjectionMatrix.mul(vec4(mix(h, t, start), 1));
    const clipTail = cameraProjectionMatrix.mul(vec4(mix(h, t, end), 1));
    const half = screenSize.mul(0.5);
    const span = clipTail.xy.div(clipTail.w).sub(clipHead.xy.div(clipHead.w)).mul(half);
    const length = span.length();
    const along = length.greaterThan(1e-3).select(span.div(length), vec2(1, 0));
    const across = vec2(along.y.negate(), along.x);
    const clip = mix(clipHead, clipTail, corner.x);
    const offset = across.mul(corner.y).add(along.mul(corner.x.mul(2).sub(1))).mul(width.mul(0.5));
    const placed = vec4(clip.xy.add(offset.div(half).mul(clip.w)), clip.z, clip.w);
    return {
        position: headIn.or(tailIn).select(placed, vec4(2, 2, 2, 1)),
        along: varying(mix(start, end, corner.x)),
    };
}

function additive(renderOrder: number, vertex: Vec4, colour: Vec4): Mesh
{
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: AdditiveBlending });
    material.vertexNode = vertex;
    material.colorNode = colour;
    return Object.assign(new Mesh(new BufferGeometry(), material), { frustumCulled: false, renderOrder });
}

const pixelRatio = uniform(1).setGroup(renderGroup);

// Dust: soft across, fading towards the tail, dimmer with distance, gone near the box's faces so
// a grain that wraps doesn't pop.
const dustOffset = uniform(new Vector3()).setGroup(renderGroup);
const dustDirection = uniform(new Vector3(0, 0, -1)).setGroup(renderGroup);
const dustLength = uniform(0).setGroup(renderGroup);
const dustShown = uniform(0).setGroup(renderGroup);
const dustColour = uniform(new Color(color("dust"))).setGroup(renderGroup);
const grain = fract(attribute("seed", "vec3").sub(dustOffset)).sub(0.5).mul(box);
const grainDistance = grain.length();
const dustStreak = streak(grain, grain.add(dustDirection.mul(dustLength)), pixelRatio.mul(2));
const dustAlpha = dustShown
    .mul(float(1).sub(smoothstep(box * 0.3, box * 0.5, grainDistance)))
    .mul(smoothstep(3, 12, grainDistance))
    .mul(clamp(float(40).div(grainDistance), 0, 1))
    .mul(float(1).sub(corner.y.mul(corner.y)))
    .mul(mix(float(1), float(0.1), dustStreak.along));
const seeds = new Float32Array(dustCount * 3);
for (let i = 0; i < seeds.length; i++) {seeds[i] = fract1(Math.sin(i * 91.7 + 13.1) * 43_758.5453);}
const dust = additive(3, dustStreak.position, vec4(dustColour, dustAlpha));
dust.geometry = quads(dustCount, { seed: seeds });

// Star streaks: drawn with the stars, before the sky's shell veils them, and only at cruise speed.
// A star seems to flow away from the point the ship flies at, so its tail points back towards it.
const starStretch = uniform(0).setGroup(renderGroup);
const starStreakShown = uniform(0).setGroup(renderGroup);
const starColour = uniform(new Color(color("star"))).setGroup(renderGroup);
const star = attribute("star", "vec3");
const starDirection = star.normalize();
const flow = dustDirection.sub(starDirection.mul(dustDirection.dot(starDirection)));
const starStreak = streak(star, star.add(flow.mul(star.length().mul(starStretch))), pixelRatio.mul(1.2));
const stars = additive(0, starStreak.position,
    vec4(starColour, starStreakShown.mul(float(1).sub(corner.y.mul(corner.y))).mul(mix(float(0.8), float(0), starStreak.along))));
stars.geometry = quads(starPositions.length / 3, { star: starPositions });

// Beacons: a round, soft dot as wide as the planet or a little wider, lit by its phase, fading out
// as the planet grows past a few pixels. It sits on the near side of the planet so the planet's own
// patches don't hide it.
interface Beacon {
    planet: (typeof planets)[number];
    mesh: Mesh;
    at: UniformNode<"vec3", Vector3>;
    width: UniformNode<"float", number>;
    alpha: UniformNode<"float", number>;
}

const beacons: Beacon[] = planets.map(planet =>
{
    const at = uniform(new Vector3()).setGroup(renderGroup);
    const width = uniform(1).setGroup(renderGroup);
    const alpha = uniform(0).setGroup(renderGroup);
    const round = max(float(1).sub(vec2(corner.x.mul(2).sub(1), corner.y).length()), 0);
    const mesh = additive(0, streak(at, at, width).position, vec4(uniform(new Color(color(beaconColours[planet.name] ?? "rock"))), alpha.mul(round.mul(round))));
    mesh.geometry = quads(1);
    return { planet, mesh, at, width, alpha };
});

scene.add(dust, stars, ...beacons.map(({ mesh }) => mesh));

let shown = true;
const toPlanet = new Vector3();
const toSun = new Vector3();

/** Turns the dust, star streaks and planet beacons on or off, for comparing frame times. */
export function setSpaceFeel(on: boolean): void
{
    shown = on;
    for (const mesh of [dust, stars, ...beacons.map(({ mesh: m }) => m)]) {mesh.visible = on;}
}

// The dust's offset, kept in 64 bits as a share of the box, and where the camera was last frame.
const offset = { x: 0, y: 0, z: 0 };
const lastEye = { ...eye };

function placeBeacons(): void
{
    const ratio = pixelRatio.value;
    // Device pixels per radian at the centre of the view.
    const perRadian = canvas.height / 2 / Math.tan(camera.fov * Math.PI / 360);
    for (const { planet, at, width, alpha } of beacons)
    {
        toScene(planet.position, toPlanet);
        const distance = toPlanet.length();
        const radius = planet.radius / distance * perRadian;
        alpha.value = 1 - smoothstep1(beaconRadius * ratio, 2 * beaconRadius * ratio, radius);
        if (alpha.value <= 0) {continue;}
        toScene(sun.position, toSun).sub(toPlanet).normalize();
        const phase = (1 - toPlanet.clone().normalize().dot(toSun)) / 2;
        alpha.value *= 0.5 + 0.5 * phase;
        width.value = Math.max(beaconSize * ratio, 2 * radius);
        at.value.copy(toPlanet).multiplyScalar(1 - 1.05 * planet.radius / distance);
    }
}

function smoothstep1(from: number, to: number, x: number): number
{
    const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
    return t * t * (3 - 2 * t);
}

/** Moves the dust with the camera and stretches the stars for the ship's velocity and height, and places the planet beacons; call once per frame after the camera is placed. */
export function updateSpaceFeel(velocity: Vector3, height: number, dt: number): void
{
    if (!shown) {return;}
    pixelRatio.value = canvas.width / Math.max(canvas.clientWidth, 1);
    placeBeacons();
    const speed = velocity.length();
    // The speed the dust moves at: the real one up to a cruise, then on its logarithm. The streaks
    // grow with the speed on their own curve, so 10,000 km/s and 400,000 km/s don't look alike.
    const cruising = speed > dustCruise;
    const seen = cruising ? dustCruise * (1 + dustSlope * Math.log(speed / dustCruise)) : speed;
    const reach = cruising ? Math.min(Math.log(speed / dustCruise) / Math.log(dustFull / dustCruise), 1) : 0;
    if (speed > 0) {dustDirection.value.copy(velocity).divideScalar(speed);}
    // The box is fixed to the world while slow, so the grains follow every move of the camera; above
    // the cruise the camera's moves are scaled down to the seen speed.
    const scale = (cruising ? seen / speed : 1) / box;
    offset.x = fract1(offset.x + (eye.x - lastEye.x) * scale);
    offset.y = fract1(offset.y + (eye.y - lastEye.y) * scale);
    offset.z = fract1(offset.z + (eye.z - lastEye.z) * scale);
    Object.assign(lastEye, eye);
    dustOffset.value.set(offset.x, offset.y, offset.z);
    const length = Math.min(Math.max(1.5 * seen * dt, cruising ? shortStreak + (longStreak - shortStreak) * reach * reach : 0), longStreak);
    dustLength.value = length;
    const air = referenceBody().air > 0 ? 1 - smoothstep1(atmosphereTop * 0.4, atmosphereTop, height) : 0;
    // Longer streaks cover more screen, so they are fainter.
    const faint = Math.min(Math.max(15 / length, 0.4), 1);
    dustShown.value = 0.35 * faint * smoothstep1(2, 30, speed) * (1 - air);
    const cruise = Math.min(Math.max(Math.log(speed / cruiseSpeed) / Math.log(starStreakFull / cruiseSpeed), 0), 1);
    starStretch.value = starStreakLength * cruise;
    starStreakShown.value = smoothstep1(0, 0.15, cruise);
}
