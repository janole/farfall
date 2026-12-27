// One check at a time on a machine, whichever browser, worktree or port it runs from: two at once
// slow each other and everything else down. The local servers keep the turn (tools/check-turn.mjs):
// it is held as long as their answer stays open, so it ends with the page or the server as well.
// The published game has no such server, and there a check goes ahead.

/** How long to wait before asking once more, in milliseconds: the server notices a moment late that a check gave its turn back. */
const secondTry = 500;

/** Takes the machine's turn and returns what gives it back; throws while another check has it. */
export async function takeTurn(): Promise<() => void>
{
    const held = new AbortController();
    const taken = async (): Promise<boolean> =>
    {
        const answer = await fetch("check-turn", { signal: held.signal, cache: "no-store" });
        return answer.headers.get("x-check-turn") === "taken";
    };
    if (await taken() && await new Promise(resolve => setTimeout(resolve, secondTry)).then(taken))
    {
        throw new Error("Another check is running on this machine. Try again when it is done, in a minute or so.");
    }
    return () => { held.abort(); };
}
