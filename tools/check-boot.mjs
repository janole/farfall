import { chromium } from "playwright";
import { fileURLToPath, pathToFileURL } from "node:url";

// Opens the built single-file game from a file with networking off, the way a player
// double-clicks it, and fails on page errors, a missing handle, a canvas that doesn't fill the
// window, a blank frame, or a `?renderer=webgl` that doesn't end up on WebGL. The canvas is read
// back in the same task that draws it, before the browser clears it, by copying it into a 2D
// canvas.
const root = fileURLToPath(new URL("../", import.meta.url));
const gamePage = pathToFileURL(root + "dist/index.html").href;
const viewport = { width: 960, height: 540 };

// Software WebGL, so the check also runs on machines without a GPU, such as CI.
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
    const context = await browser.newContext({ offline: true, viewport });
    await context.route(url => !url.href.startsWith("file:"), route => route.abort());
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

    // Whichever backend this browser gives by default, then the forced WebGL 2 fallback.
    const first = await open("");
    const forced = await open("?renderer=webgl");
    if (forced.backend !== "webgl") throw new Error(`?renderer=webgl opened on "${forced.backend}".`);
    console.log(`boot: ok, ${first.width} × ${first.height}, ${first.backend} by default with ${first.colours} colours, forced webgl with ${forced.colours} colours, no page errors`);
} finally {
    await browser.close();
}
