// Capturing the mouse, where a refusal is normal and never an error. From Stillpine; see README.md.

/** Captures the mouse; false if the browser refuses. */
export async function capture(canvas: HTMLCanvasElement): Promise<boolean>
{
    if (document.pointerLockElement === canvas) {return true;}
    try
    {
        await canvas.requestPointerLock();
        return true;
    }
    catch
    {
        return false;
    }
}

/**
 * Captures the mouse again after the menu. Browsers refuse for about a second after Escape, and
 * without a click or key press since; then it tries once more, and after that a click on the
 * picture captures it as usual.
 */
export async function recapture(canvas: HTMLCanvasElement): Promise<void>
{
    if (await capture(canvas)) {return;}
    window.setTimeout(() =>
    {
        if (document.hasFocus() && !document.querySelector("dialog[open]") && navigator.userActivation.isActive) {void capture(canvas);}
    }, 1300);
}
