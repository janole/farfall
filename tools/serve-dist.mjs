import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Serves the built game from dist/ on 127.0.0.1 at a free port, so the browser checks load it
// the way a static host does. Paths outside dist/ and unknown files answer 404.
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const types = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".wasm": "application/wasm",
};

/** Starts the server and resolves to its origin and a function that stops it. */
export async function serveDist()
{
    const server = createServer(async (request, response) =>
    {
        const path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
        const file = normalize(join(dist, path.endsWith("/") ? path + "index.html" : path));
        try
        {
            if (!file.startsWith(dist) && file + sep !== dist) throw new Error("outside dist/");
            const body = await readFile(file);
            response.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
            response.end(body);
        }
        catch
        {
            response.writeHead(404).end();
        }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return {
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise(resolve => server.close(resolve)),
    };
}
