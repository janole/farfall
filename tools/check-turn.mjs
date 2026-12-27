import { createServer } from "node:net";

// Lets one check at a time run on this machine (src/checks/turn.ts), however many worktrees are
// being served. Whoever has the turn has this port, which the system frees even if the server is
// killed. The answer stays open while the page has the turn, so closing the page gives it back.
const turnPort = 47_113;

function answerTurn(request, response)
{
    const turn = createServer();
    turn.once("error", () => { response.writeHead(409, { "X-Check-Turn": "taken" }).end(); });
    turn.listen(turnPort, "127.0.0.1", () =>
    {
        if (response.destroyed)
        {
            turn.close();
            return;
        }
        response.once("close", () => { turn.close(); });
        response.writeHead(200, { "X-Check-Turn": "yours", "Content-Type": "text/plain" });
        response.flushHeaders();
    });
}

/** The Vite plugin that answers for the turn, on the preview and the dev server. */
export function checkTurn()
{
    const serve = server => { server.middlewares.use("/check-turn", answerTurn); };
    return { name: "check-turn", configureServer: serve, configurePreviewServer: serve };
}
