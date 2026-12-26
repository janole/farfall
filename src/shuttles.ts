import { features } from "./features.ts";
import { referenceBody } from "./flight.ts";
import type { Route } from "./routes.ts";
import { ask } from "./settlements/ask.ts";
import type { Site } from "./settlements/sites.ts";
import type { ShuttleCourse } from "./shuttle-course.ts";
import { shuttleCourse } from "./shuttle-course.ts";
import type { Planet } from "./system.ts";
import { relative } from "./system.ts";
import { flying, missingTime, shuttleRoutes, standDown, standUp } from "./traffic-roster.ts";
import type { WorldVec } from "./world.ts";

// Shuttles to and from the works, the `shuttles` feature. The nearest works with somebody or
// something still running each get a shuttle that comes to their landing pad on a timetable of its
// own (src/shuttle-course.ts), for as long as the ship is about. Each takes one of the roster's
// places, so it is drawn, locked and hit as any other contact.

/** Works get a shuttle within this distance, in metres, and keep it a little further out. */
const servedWithin = 25_000;
const keptWithin = 32_000;
/** They are looked for again once the ship has moved this far, in metres. */
const lookStep = 3000;

interface Service {
    site: Site;
    planet: Planet;
    course: ShuttleCourse;
    route: Route;
    /** Whether the shuttle was in the sky a frame ago, and until when there is none after one was lost. */
    up: boolean;
    gone: number;
}

let services: Service[] = [];
let around: { body: Planet; at: WorldVec } | null = null;
let looking = false;

function gap(a: WorldVec, b: WorldVec): number
{
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

async function look(body: Planet, at: WorldVec): Promise<void>
{
    const places = await ask({ ask: "places", body: body.index, position: at, within: { plant: servedWithin, mine: servedWithin, geothermal: servedWithin } });
    const sites = places.map(({ site }) => site).filter(({ state, id }) => state !== "abandoned" && !services.some(service => service.site.id === id)).sort((a, b) => gap(a.centre, at) - gap(b.centre, at));
    for (const site of sites)
    {
        const route = shuttleRoutes.find(place => !services.some(service => service.route === place));
        if (!route) {return;}
        const { position } = await ask({ ask: "pad", body: body.index, site });
        const course = shuttleCourse(body, position, site.id % 1000 / 1000);
        route.course = course;
        services.push({ site, planet: body, course, route, up: false, gone: 0 });
    }
}

/** Puts the shuttles that are on their way near a ship into the sky at a scene time; call once per frame before traffic is placed. */
export function updateShuttles(ship: WorldVec, time: number): void
{
    if (!features.shuttles || !features.settlements || !features.roads || !features.industry || !features.landingPads) {return;}
    const body = referenceBody();
    const at = relative(body, ship);
    services = services.filter(({ planet, site, route }) =>
    {
        if (planet === body && gap(site.centre, at) < keptWithin) {return true;}
        standDown(route, Infinity);
        return false;
    });
    for (const service of services)
    {
        const { route, course } = service;
        // Destroyed since the last frame.
        if (service.up && !flying(route, time)) {service.gone = time + missingTime;}
        service.up = course.here(time) && time >= service.gone;
        if (service.up) {standUp(route);}
        else {standDown(route, Infinity);}
    }
    if (Math.hypot(at.x, at.y, at.z) > body.radius + keptWithin)
    {
        // Up here the shuttles were let go, so coming back down to the same place looks again.
        around = null;
        return;
    }
    if (looking || around?.body === body && gap(around.at, at) < lookStep) {return;}
    around = { body, at };
    looking = true;
    void look(body, at).finally(() => { looking = false; });
}
