// The deliveries made, remembered in the browser: one small record per settlement, by its site's id
// (src/settlements/sites.ts). Everything else about the place follows from the planet's seed, so
// nothing more is saved. Until there is real freight, landing on a settlement's pad is the delivery.

/** One delivery. */
export interface Delivery {
    /** The id of the site it went to. */
    site: number;
    /** The planet it is on and the landing pad's name, to read the record by. */
    body: string;
    pad: string;
    /** When it was made, in milliseconds since 1970. */
    at: number;
}

const storageKey = "farfall.deliveries";

function isDelivery(value: unknown): value is Delivery
{
    const { site, body, pad, at } = (value ?? {}) as Partial<Record<keyof Delivery, unknown>>;
    return Number.isSafeInteger(site) && typeof body === "string" && typeof pad === "string" && typeof at === "number";
}

/** The deliveries in a stored record, leaving out whatever isn't one. */
export function readDeliveries(stored: string | null): Map<number, Delivery>
{
    let found: unknown = null;
    try {found = JSON.parse(stored ?? "null");}
    catch { /* Unreadable: it starts afresh. */ }
    return new Map((Array.isArray(found) ? found : []).filter(value => isDelivery(value)).map(delivery => [delivery.site, delivery]));
}

function load(): Map<number, Delivery>
{
    try {return readDeliveries(localStorage.getItem(storageKey));}
    catch {return new Map();}
}

let made: Map<number, Delivery> | null = null;

/** Every delivery made, in this visit and before. */
export function deliveries(): readonly Delivery[]
{
    made ??= load();
    return [...made.values()];
}

/** Records a delivery and remembers it for the next visit; false when that site already had one. */
export function deliver(delivery: Delivery): boolean
{
    made ??= load();
    if (made.has(delivery.site)) {return false;}
    made.set(delivery.site, delivery);
    try {localStorage.setItem(storageKey, JSON.stringify([...made.values()]));}
    catch { /* It still holds until the page closes. */ }
    return true;
}
