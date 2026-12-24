import assert from "node:assert/strict";
import { test } from "node:test";

import { hudModes, nextHudMode } from "../src/hud-modes.ts";
import { loadPreferences, readPreferences, readVisit, savePreferences } from "../src/preferences.ts";

const defaults = { planePitch: true, steering: "plane", hud: "full", pixels: 2 };

test("stored settings come back as they were", () =>
{
    const chosen = { planePitch: false, steering: "classic", hud: "minimal", pixels: 1.5 };
    assert.deepEqual(readPreferences(JSON.stringify(chosen)), chosen);
});

test("settings stored before there were more keep their values", () =>
{
    assert.deepEqual(readPreferences("{\"planePitch\":false,\"steering\":\"classic\"}"), { ...defaults, planePitch: false, steering: "classic" });
});

test("missing or broken settings give the defaults, each on its own", () =>
{
    for (const text of [null, "", "null", "{", "5", "[]", "\"off\"", "{}"]) {assert.deepEqual(readPreferences(text), defaults, String(text));}
    assert.deepEqual(readPreferences("{\"planePitch\":\"no\",\"steering\":7,\"hud\":\"huge\",\"pixels\":\"1.5\"}"), defaults);
    for (const pixels of [0, -1, 0.4, 3, null, {}]) {assert.equal(readPreferences(JSON.stringify({ pixels })).pixels, 2);}
    assert.deepEqual(readPreferences("{\"hud\":\"off\",\"pixels\":99}"), { ...defaults, hud: "off" });
});

test("the address sets the HUD and the resolution limit, and nothing it can't read", () =>
{
    assert.deepEqual(readVisit("?hud=off&pixels=1.25&renderer=webgl"), { hud: "off", pixels: 1.25 });
    for (const search of ["", "?hud=&pixels=", "?hud=big&pixels=many", "?pixels=0", "?pixels=9"]) {assert.deepEqual(readVisit(search), {}, search);}
});

/** Runs something with a stand-in for the browser's storage. */
function withStorage(localStorage, run)
{
    const own = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });
    try {run();}
    finally
    {
        if (own) {Object.defineProperty(globalThis, "localStorage", own);}
        else {delete globalThis.localStorage;}
    }
}

test("saved settings are there on the next visit, and without storage the defaults do", () =>
{
    const store = new Map();
    withStorage({ getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) }, () =>
    {
        assert.deepEqual(loadPreferences(), defaults);
        savePreferences({ ...defaults, steering: "classic", hud: "off" });
        assert.deepEqual(loadPreferences(), { ...defaults, steering: "classic", hud: "off" });
    });
    const refuse = () => { throw new Error("denied"); };
    for (const storage of [{ getItem: refuse, setItem: refuse }, undefined])
    {
        withStorage(storage, () =>
        {
            assert.deepEqual(loadPreferences(), defaults);
            savePreferences(defaults);
        });
    }
});

test("the HUD key goes round every mode", () =>
{
    let mode = "full";
    assert.deepEqual(hudModes.map(() => mode = nextHudMode(mode)), ["minimal", "off", "full"]);
});
