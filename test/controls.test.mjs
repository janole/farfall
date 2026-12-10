import assert from "node:assert/strict";
import { test } from "node:test";

import { readInput, startControls, takeActions } from "../src/controls.ts";
import { loadPreferences, savePreferences } from "../src/preferences.ts";

// The controls and the remembered settings, with the few browser parts they use stood in for.

const listeners = {};
const listen = (type, listener) => { listeners[type] = listener; };
const canvas = { addEventListener: listen };
const stick = { connected: true, axes: [0, 0, 0, 0], buttons: [] };
const store = new Map();
globalThis.window = { addEventListener: listen };
globalThis.document = { addEventListener: listen, pointerLockElement: canvas };
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { getGamepads: () => [stick] } });
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) } });
startControls(canvas);

const press = (code, extra = {}) => { listeners.keydown({ code, preventDefault: () => null, ...extra }); };

test("up puts the nose down in the plane style and lifts it otherwise, on keys, gamepad and mouse", () =>
{
    const devices = {
        keys: [() => { press("ArrowUp"); }, () => { listeners.keyup({ code: "ArrowUp" }); }],
        gamepad: [() => { stick.axes[3] = -1; }, () => { stick.axes[3] = 0; }],
        mouse: [() => { listeners.mousemove({ movementX: 0, movementY: -1000 }); }, () => readInput(100, 0, true)],
    };
    for (const [name, [up, release]] of Object.entries(devices))
    {
        up();
        assert.equal(readInput(0, 1, true).pitch, -1, `${name}, plane`);
        assert.equal(readInput(0, 1, false).pitch, 1, `${name}, direct`);
        release();
        assert.ok(Math.abs(readInput(0, 1, true).pitch) < 1e-9, `${name}, let go`);
    }
});

test("P and V switch the settings, but not as part of a browser shortcut", () =>
{
    press("KeyP");
    press("KeyV");
    press("KeyP", { metaKey: true });
    press("KeyV", { ctrlKey: true });
    assert.deepEqual(takeActions(), ["pitch", "steering"]);
});

test("the settings default to the plane's and are remembered", () =>
{
    assert.deepEqual(loadPreferences(), { planePitch: true, steering: "plane" });
    savePreferences({ planePitch: false, steering: "classic" });
    assert.deepEqual(loadPreferences(), { planePitch: false, steering: "classic" });
    store.set("farfall.controls", "not json");
    assert.deepEqual(loadPreferences(), { planePitch: true, steering: "plane" });
});
