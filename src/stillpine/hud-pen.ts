// The pen a HUD is drawn with: bright lines and text on a 2D canvas over the picture, each with a
// dark edge under it, so they read over snow and bright clouds as well as against space. Its glow
// is a few wide, faint strokes rather than a canvas blur, which would be slow at this size, and
// large glowing figures are pictures painted once per size and colour. It
// knows nothing about the game: a `PenStyle` supplies the colours and the typeface, and lengths are
// in whatever unit the caller has scaled to.

/** The colours and lettering of everything drawn; `Role` is what a colour is for. */
export interface PenStyle<Role extends string>
{
    colours: Record<Role, string>;
    /** The dark edge's colour, as #rrggbb. */
    edge: string;
    /** The colour of the light around lines, or none for flat drawing. */
    glow?: string;
    /** The typeface as a CSS font-family list. */
    family: string;
    /** Font weights for large figures and headings, and for everything else. */
    strong: number;
    plain: number;
    /** How far a text's baseline is below its middle, as a share of its size: half the height of the typeface's capitals. Without one it is the typeface's own middle. */
    baseline?: number;
    /** How lines end unless they say otherwise. */
    cap: CanvasLineCap;
}

/** Adds lines to the path being drawn. */
export type Build = (path: CanvasRenderingContext2D) => void;

/** How a line looks beyond its colour and width. `glow` is the strength of the light around it, `edged` whether it has the dark edge. */
export interface LineInk
{
    alpha?: number;
    glow?: number;
    cap?: CanvasLineCap;
    edged?: boolean;
}

/** How a text looks beyond its size and colour. */
export interface TextInk
{
    align?: CanvasTextAlign;
    strong?: boolean;
    alpha?: number;
    glow?: boolean;
}

/** How figures or a plate look beyond their size and colour. */
export interface FigureInk
{
    align?: "left" | "center" | "right";
    alpha?: number;
    glow?: boolean;
}

/** The dark edge's width in CSS pixels, on both sides of a line together, and round a text's letters. */
const edgeWidth = { line: 2.6, text: 3.12 };
/** Extra widths of the strokes that add up to the glow, and the strength of each. */
const lineGlow = { widths: [6, 13, 22], alpha: 0.1 };
const textGlow = { widths: [8, 17], alpha: 0.08 };
/** More texts than this are not kept measured at once. */
const mostWidths = 600;

/** A figure's picture, with the room round it in the caller's unit. */
interface Figure
{
    image: ImageBitmap;
    margin: number;
}

/** A pen for one canvas. */
export function createPen<Role extends string, Style extends PenStyle<Role> = PenStyle<Role>>(context: CanvasRenderingContext2D, first: Style)
{
    let style = first;
    let unit = 1;
    const widths = new Map<string, number>();
    /** The pictures of figures, for one scale. */
    const figures = new Map<string, Figure>();
    let figureScale = 0;
    const font = (size: number, strong: boolean): string => `${String(strong ? style.strong : style.plain)} ${String(size)}px ${style.family}`;
    const strokeEdge = (alpha: number, size: number): void =>
    {
        context.lineJoin = "round";
        context.globalAlpha = alpha * 0.5;
        context.strokeStyle = style.edge;
        context.lineWidth = size + edgeWidth.line / unit;
        context.stroke();
    };
    const strokeGlow = (size: number, strength: number): void =>
    {
        if (!style.glow || strength <= 0) {return;}
        context.globalAlpha = lineGlow.alpha * strength;
        context.strokeStyle = style.glow;
        for (const width of lineGlow.widths)
        {
            context.lineWidth = size + width;
            context.stroke();
        }
    };

    const measure = (value: string, size: number, strong = false): number =>
    {
        const face = font(size, strong);
        const key = `${face}|${value}`;
        let width = widths.get(key);
        if (width === undefined)
        {
            context.font = face;
            width = context.measureText(value).width;
            if (widths.size >= mostWidths) {widths.clear();}
            widths.set(key, width);
        }
        return width;
    };

    const write = (on: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, value: string, x: number, y: number, size: number, role: Role, { align = "center", strong = false, alpha = 1, glow = false }: TextInk): void =>
    {
        on.font = font(size, strong);
        on.textAlign = align;
        on.textBaseline = style.baseline === undefined ? "middle" : "alphabetic";
        on.lineJoin = "round";
        const base = y + (style.baseline ?? 0) * size;
        if (glow && style.glow)
        {
            on.globalAlpha = alpha * textGlow.alpha;
            on.strokeStyle = style.glow;
            for (const width of textGlow.widths)
            {
                on.lineWidth = width;
                on.strokeText(value, x, base);
            }
        }
        on.globalAlpha = alpha * 0.65;
        on.strokeStyle = style.edge;
        on.lineWidth = Math.max(edgeWidth.text / unit, size * 0.07);
        on.strokeText(value, x, base);
        on.globalAlpha = alpha;
        on.fillStyle = style.colours[role];
        on.fillText(value, x, base);
    };

    /** The picture of one figure at the canvas's scale, painted the first time it is asked for. */
    const figure = (sign: string, size: number, role: Role, glow: boolean, scale: number): Figure | undefined =>
    {
        const key = `${sign}|${String(size)}|${role}|${String(glow)}`;
        const known = figures.get(key);
        if (known) {return known;}
        const margin = glow && style.glow ? 10 : 4;
        const canvas = new OffscreenCanvas(Math.ceil((measure(sign, size, true) + 2 * margin) * scale), Math.ceil((size + 2 * margin) * scale));
        const on = canvas.getContext("2d");
        if (!on) {return undefined;}
        on.scale(scale, scale);
        write(on, sign, margin, margin + size / 2, size, role, { align: "left", strong: true, glow });
        const made = { image: canvas.transferToImageBitmap(), margin };
        figures.set(key, made);
        return made;
    };

    return {
        /** The look it draws in. */
        style: (): Style => style,
        /** Strokes everything the callback adds to one path. */
        line: (build: Build, role: Role, size: number, { alpha = 1, glow = 0, cap = style.cap, edged = true }: LineInk = {}): void =>
        {
            context.beginPath();
            build(context);
            context.lineCap = cap;
            if (edged) {strokeEdge(alpha, size);}
            strokeGlow(size, alpha * glow);
            context.globalAlpha = alpha;
            context.strokeStyle = style.colours[role];
            context.lineWidth = size;
            context.stroke();
        },
        /** Only the light round a line of this width, for one drawn in many pieces. */
        light: (build: Build, size: number, strength = 1): void =>
        {
            if (!style.glow) {return;}
            context.beginPath();
            build(context);
            context.lineCap = "butt";
            context.lineJoin = "round";
            strokeGlow(size, strength);
        },
        /** Writes a text centred vertically on y. */
        text: (value: string, x: number, y: number, size: number, role: Role, ink: TextInk = {}): void => { write(context, value, x, y, size, role, ink); },
        /** Fills what the callback adds to one path. */
        fill: (build: Build, role: Role, alpha = 1, edged = true): void =>
        {
            context.beginPath();
            build(context);
            context.lineCap = style.cap;
            if (edged) {strokeEdge(alpha, 0);}
            context.globalAlpha = alpha;
            context.fillStyle = style.colours[role];
            context.fill();
        },
        /** Large figures and the signs between them, the figures in cells of equal width so that they keep their places; not inside `turned`. Returns their width. */
        digits: (value: string, x: number, y: number, size: number, role: Role, { align = "center", alpha = 1, glow = false }: FigureInk = {}): number =>
        {
            const cell = Math.max(...Array.from("0123456789", digit => measure(digit, size, true)));
            const signs = Array.from(value, sign =>
            {
                const own = measure(sign, size, true);
                return { sign, own, width: /\d/.test(sign) ? cell : own };
            });
            const total = signs.reduce((sum, { width }) => sum + width, 0);
            let left = align === "right" ? x - total : align === "left" ? x : x - total / 2;
            const at = context.getTransform();
            if (at.a !== figureScale)
            {
                figures.clear();
                figureScale = at.a;
            }
            // On whole device pixels, so that the pictures stay sharp.
            context.setTransform(1, 0, 0, 1, 0, 0);
            context.globalAlpha = alpha;
            for (const { sign, own, width } of signs)
            {
                const shown = figure(sign, size, role, glow, at.a);
                if (shown)
                {
                    const { image, margin } = shown;
                    context.drawImage(image, Math.round(at.e + (left + (width - own) / 2 - margin) * at.a), Math.round(at.f + (y - size / 2 - margin) * at.a));
                }
                left += width;
            }
            context.setTransform(at);
            return total;
        },
        /** Writes a text in dark letters on a rounded plate, as on a road sign; returns the plate's width. */
        plate: (value: string, x: number, y: number, size: number, role: Role, { align = "center", alpha = 1 }: Omit<FigureInk, "glow"> = {}): number =>
        {
            const width = measure(value, size, true) + size * 0.9;
            const height = size * 1.55;
            const left = align === "center" ? x - width / 2 : align === "right" ? x - width : x;
            const rim = size * 0.15;
            context.globalAlpha = alpha;
            for (const [grow, colour] of [[rim, style.edge], [0, style.colours[role]]] as const)
            {
                context.beginPath();
                context.roundRect(left - grow, y - height / 2 - grow, width + 2 * grow, height + 2 * grow, size * 0.25 + grow);
                context.fillStyle = colour;
                context.fill();
            }
            context.font = font(size, true);
            context.textAlign = "center";
            context.textBaseline = style.baseline === undefined ? "middle" : "alphabetic";
            context.fillStyle = style.edge;
            context.fillText(value, left + width / 2, y + (style.baseline ?? 0) * size);
            return width;
        },
        /** Darkens the picture softly round a place, `flat` times as high as wide, so that what is drawn there reads over bright ground. */
        shade: (x: number, y: number, radius: number, alpha: number, flat = 1): void =>
        {
            context.save();
            context.translate(x, y);
            context.scale(1, flat);
            const soft = context.createRadialGradient(0, 0, 0, 0, 0, radius);
            soft.addColorStop(0, style.edge);
            soft.addColorStop(0.6, `${style.edge}80`);
            soft.addColorStop(1, `${style.edge}00`);
            context.globalAlpha = alpha;
            context.fillStyle = soft;
            context.fillRect(-radius, -radius, 2 * radius, 2 * radius);
            context.restore();
        },
        /** How wide a text will be. */
        measure,
        /** Runs a drawing with the origin moved and turned clockwise by an angle. */
        turned: (x: number, y: number, angle: number, drawing: () => void): void =>
        {
            context.save();
            context.translate(x, y);
            context.rotate(angle);
            drawing();
            context.restore();
        },
        /** Takes on another look. Also call it when the typeface has loaded, since texts are measured. */
        restyle: (next: Style): void =>
        {
            style = next;
            widths.clear();
            figures.clear();
        },
        /** Says how many CSS pixels a length of 1 is, so the dark edge keeps its thickness; 1 at first. */
        setUnit: (next: number): void => { unit = next; },
    };
}

/** What draws in colours for these roles. */
export type Pen<Role extends string, Style extends PenStyle<Role> = PenStyle<Role>> = ReturnType<typeof createPen<Role, Style>>;
