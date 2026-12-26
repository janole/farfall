import { chromium } from "playwright";
import { serveDist } from "./serve-dist.mjs";

// Opens the built game, served locally with every other request blocked, and fails on page
// errors, a missing handle, a canvas that doesn't fill the window, a blank frame, or a
// `?renderer=webgl` that doesn't end up on WebGL. The canvas is read back in the same task that
// draws it, before the browser clears it, by copying it into a 2D canvas. It also opens the pause
// menu with Escape: the ship and the scene clock must stand still, keys pressed in the menu must
// not reach the game, Tab must stay inside, and the game must go on once it is closed. The key
// prompts must be there from the start and let go of a row whose key was pressed.
const viewport = { width: 960, height: 540 };

const server = await serveDist();
const gamePage = server.origin + "/index.html";
// Software WebGL, so the check also runs on machines without a GPU, such as CI.
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
    const context = await browser.newContext({ viewport });
    await context.route(url => url.origin !== server.origin, route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error));
    page.on("console", message => { if (message.type() === "error") errors.push(new Error(message.text())); });

    const open = async query => {
        await page.goto(gamePage + query);
        await page.waitForFunction(() => typeof window.farfall?.draw === "function");
        const result = await page.evaluate(() => {
            const { canvas, draw, backend } = window.farfall;
            draw();
            const copy = document.createElement("canvas");
            copy.width = canvas.width;
            copy.height = canvas.height;
            const g = copy.getContext("2d");
            g.drawImage(canvas, 0, 0);
            const pixels = g.getImageData(0, 0, copy.width, copy.height).data;
            const colours = new Set();
            for (let i = 0; i < pixels.length; i += 4) colours.add(pixels[i] << 16 | pixels[i + 1] << 8 | pixels[i + 2]);
            return { width: canvas.clientWidth, height: canvas.clientHeight, colours: colours.size, backend };
        });
        if (errors.length) throw errors[0];
        if (result.width !== viewport.width || result.height !== viewport.height) throw new Error(`Canvas is ${result.width} × ${result.height}, expected ${viewport.width} × ${viewport.height}.`);
        if (result.colours < 16) throw new Error(`Canvas looks blank (${result.colours} colours).`);
        return result;
    };

    const state = () => page.evaluate(() => {
        const { menu, ship, settings, time } = window.farfall;
        return { open: menu().open, still: JSON.stringify([time(), ship(), settings]), time: time(), inside: Boolean(document.activeElement.closest("dialog")) };
    });
    const expect = (ok, what) => { if (!ok) throw new Error(`Pause menu: ${what}.`); };
    const pause = async () => {
        await page.keyboard.down("KeyW");
        await page.waitForTimeout(500);
        await page.keyboard.press("Escape");
        await page.keyboard.up("KeyW");
        const before = await state();
        expect(before.open, "Escape didn't open it");
        for (const key of ["KeyG", "KeyM", "ArrowDown", "ArrowUp", "ArrowRight"]) await page.keyboard.press(key);
        for (let i = 0; i < 12; i++) {
            await page.keyboard.press("Tab");
            expect((await state()).inside, "Tab left it");
        }
        await page.waitForTimeout(1500);
        expect((await state()).still === before.still, "the game went on behind it");
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !window.farfall.menu().open);
        // Frames are slow in software.
        await page.waitForFunction(time => window.farfall.time() > time, before.time);
        if (errors.length) throw errors[0];
    };

    const prompts = async (...expected) => {
        // They fade before they go.
        await page.waitForFunction(count => document.querySelectorAll("#prompts li").length === count, expected.length);
        const { rows, status } = await page.evaluate(() => ({ rows: [...document.querySelectorAll("#prompts li")].map(row => row.textContent), status: document.querySelector("#status").textContent }));
        if (rows.some((row, i) => !row.includes(expected[i]))) throw new Error(`Key prompts are ${rows.join(", ")}, expected ${expected.join(", ")}.`);
        if (status !== "") throw new Error(`The status still says "${status}".`);
    };

    // Whichever backend this browser gives by default, then the forced WebGL 2 fallback.
    const first = await open("");
    await prompts("Steer with the mouse", "Throttle", "Roll");
    await page.keyboard.down("KeyQ");
    await prompts("Steer with the mouse", "Throttle");
    await page.keyboard.up("KeyQ");
    await pause();
    const forced = await open("?renderer=webgl");
    if (forced.backend !== "webgl") throw new Error(`?renderer=webgl opened on "${forced.backend}".`);
    // The passes over the scene are features: without them the scene alone must still reach the canvas.
    await open("?renderer=webgl&features=-clouds");
    await open("?renderer=webgl&features=-clouds,-bloom");
    console.log(`boot: ok, ${first.width} × ${first.height}, ${first.backend} by default with ${first.colours} colours, forced webgl with ${forced.colours} colours, it starts without clouds and bloom, the key prompts come and go, the menu pauses, no page errors`);
} finally {
    await browser.close();
    await server.close();
}
