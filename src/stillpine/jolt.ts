import type { Jolt } from "./physics.ts";

// Loads Jolt Physics (https://github.com/jrouwe/JoltPhysics.js, MIT) in the browser: the
// single-threaded WASM build, whose `.wasm` file Vite copies into the site next to the script, so
// the page fetches it from its own files. It is its own chunk, fetched only once this is called.

/** Fetches, compiles and starts Jolt. */
export async function loadJolt(): Promise<Jolt>
{
    const { default: initJolt } = await import("jolt-physics/wasm");
    return await initJolt();
}
