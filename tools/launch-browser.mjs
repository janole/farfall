import { chromium } from "playwright";

/**
 * Starts the headless browser of a check, on GitHub's runners only. It has no GPU, so it draws the
 * game on the CPU and takes every core for minutes; on a laptop that slows everything else down.
 */
export function launchBrowser()
{
    if (process.env.GITHUB_ACTIONS !== "true")
    {
        console.error("This check draws the game on the CPU and runs only on GitHub. Look at the built game in a real browser instead (pnpm run preview); see \"Quality Gate\" in AGENTS.md.");
        process.exit(1);
    }
    return chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
}
