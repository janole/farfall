// The pen a HUD is drawn with: bright lines and text on a 2D canvas over the picture, each with a
// dark edge under it, so they read over snow and bright clouds as well as against space. Its glow
// is a few wide, faint strokes rather than a canvas blur, which would be slow at this size. It
// knows nothing about the game: a `PenStyle` supplies the colours and the typeface, and lengths are
// in whatever unit the caller has scaled to.

/** The colours and lettering of everything drawn; `Role` is what a colour is for. */
export interface PenStyle<Role extends string>
{
    colours: Record<Role, string>;
    /** The dark edge's colour. */
    edge: string;
    /** The colour of the light around lines, or none for flat drawing. */
    glow?: string;
    /** The typeface as a CSS font-family list. */
    family: string;
    /** Font weights for figures and headings, and for everything else. */
    strong: number;
    plain: number;
    /** How lines end unless they say otherwise. */
    cap: CanvasLineCap;
}

/** Adds lines to the path being drawn. */
export type Build = (path: CanvasRenderingContext2D) => void;

/** How a line looks beyond its colour and width. `glow` scales the light around it. */
export interface LineInk
{
    alpha?: number;
    glow?: number;
    cap?: CanvasLineCap;
}

/** How a text looks beyond its size and colour. It glows only when asked. */
export interface TextInk
{
    align?: CanvasTextAlign;
    strong?: boolean;
    alpha?: number;
    glow?: boolean;
}

/** The dark edge's width in CSS pixels, on both sides of a line together, and round a text's letters. */
const edgeWidth = { line: 2.6, text: 3.12 };
/** Extra widths of the strokes that add up to the glow, and the strength of each. */
const lineGlow = { widths: [5, 9, 14, 20, 27], alpha: 0.075 };
const textGlow = { widths: [7, 12, 18, 25], alpha: 0.06 };

/** A pen for one canvas. */
export function createPen<Role extends string>(context: CanvasRenderingContext2D, first: PenStyle<Role>)
{
    let style = first;
    let unit = 1;
    /** Widest digit per font, so changing figures keep their places. */
    const cells = new Map<string, number>();
    const font = (size: number, strong: boolean): string => `${String(strong ? style.strong : style.plain)} ${String(size)}px ${style.family}`;
    const strokeEdge = (alpha: number, size: number): void =>
    {
        context.lineJoin = "round";
        context.globalAlpha = alpha * 0.5;
        context.strokeStyle = style.edge;
        context.lineWidth = size + edgeWidth.line / unit;
        context.stroke();
    };

    const text = (value: string, x: number, y: number, size: number, role: Role, { align = "center", strong = true, alpha = 1, glow = false }: TextInk = {}): void =>
    {
        context.font = font(size, strong);
        context.textAlign = align;
        context.textBaseline = "middle";
        context.lineJoin = "round";
        if (glow && style.glow)
        {
            context.globalAlpha = alpha * textGlow.alpha;
            context.strokeStyle = style.glow;
            for (const width of textGlow.widths)
            {
                context.lineWidth = width;
                context.strokeText(value, x, y);
            }
        }
        context.globalAlpha = alpha * 0.65;
        context.strokeStyle = style.edge;
        context.lineWidth = Math.max(edgeWidth.text / unit, size * 0.07);
        context.strokeText(value, x, y);
        context.globalAlpha = alpha;
        context.fillStyle = style.colours[role];
        context.fillText(value, x, y);
    };

    return {
        /** Strokes everything the callback adds to one path. */
        line: (build: Build, role: Role, size: number, { alpha = 1, glow = 1, cap = style.cap }: LineInk = {}): void =>
        {
            context.beginPath();
            build(context);
            context.lineCap = cap;
            strokeEdge(alpha, size);
            if (style.glow && glow)
            {
                context.globalAlpha = alpha * lineGlow.alpha * glow;
                context.strokeStyle = style.glow;
                for (const width of lineGlow.widths)
                {
                    context.lineWidth = size + width;
                    context.stroke();
                }
            }
            context.globalAlpha = alpha;
            context.strokeStyle = style.colours[role];
            context.lineWidth = size;
            context.stroke();
        },
        /** Writes a text centred vertically on y. */
        text,
        /** Fills what the callback adds to one path. */
        fill: (build: Build, role: Role, alpha = 1): void =>
        {
            context.beginPath();
            build(context);
            context.lineCap = style.cap;
            strokeEdge(alpha, 0);
            context.globalAlpha = alpha;
            context.fillStyle = style.colours[role];
            context.fill();
        },
        /** Glowing figures in cells of equal width, centred on x or ending there. */
        digits: (value: number, x: number, y: number, size: number, role: Role, align: "center" | "right"): void =>
        {
            const face = font(size, true);
            let cell = cells.get(face);
            if (cell === undefined)
            {
                context.font = face;
                cell = Math.max(...Array.from("0123456789", digit => context.measureText(digit).width));
                cells.set(face, cell);
            }
            const figures = String(value);
            const from = align === "right" ? x - cell * (figures.length - 0.5) : x - cell * (figures.length - 1) / 2;
            for (let i = 0; i < figures.length; i++) {text(figures.charAt(i), from + i * cell, y, size, role, { glow: true });}
        },
        /** How wide a text will be. */
        measure: (value: string, size: number, strong = true): number =>
        {
            context.font = font(size, strong);
            return context.measureText(value).width;
        },
        /** Runs a drawing with the origin moved and turned clockwise by an angle. */
        turned: (x: number, y: number, angle: number, drawing: () => void): void =>
        {
            context.save();
            context.translate(x, y);
            context.rotate(angle);
            drawing();
            context.restore();
        },
        /** Takes on another look. Also call it when the typeface has loaded, since the digits are measured. */
        restyle: (next: PenStyle<Role>): void =>
        {
            style = next;
            cells.clear();
        },
        /** Says how many CSS pixels a length of 1 is, so the dark edge keeps its thickness; 1 at first. */
        setUnit: (next: number): void => { unit = next; },
    };
}

/** What draws in colours for these roles. */
export type Pen<Role extends string> = ReturnType<typeof createPen<Role>>;
