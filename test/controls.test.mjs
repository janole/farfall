import assert from "node:assert/strict";
import { test } from "node:test";

import { pilotIntent, readInput, releaseControls, setThrottle, startControls, takeActions } from "../src/controls.ts";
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

test("nothing pressed before or in the menu goes off after it, and the throttle stays", () =>
{
    setThrottle(0.4);
    press("ArrowLeft");
    press("KeyC");
    listeners.mousemove({ movementX: 1000, movementY: 0 });
    stick.buttons = [{ pressed: true, value: 1 }];
    releaseControls();
    // The keyboard repeats a key that is still down.
    press("ArrowLeft", { repeat: true });
    const input = readInput(0, 1, true);
    assert.equal(input.yaw, 0);
    assert.equal(input.throttle, 0.4);
    assert.deepEqual(pilotIntent(), { steer: false, translate: false });
    assert.deepEqual(takeActions(), []);

    stick.buttons = [{ pressed: false, value: 0 }];
    readInput(0, 1, true);
    stick.buttons = [{ pressed: true, value: 1 }];
    readInput(0, 1, true);
    assert.deepEqual(takeActions(), ["mode"]);
    stick.buttons = [];
    setThrottle(0);
});
