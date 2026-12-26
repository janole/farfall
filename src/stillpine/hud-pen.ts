// The pen a HUD is drawn with: bright lines and text on a 2D canvas over the picture, each with a
// dark edge under it, so they read over snow and bright clouds as well as against space. Its glow
// is a few wide, faint strokes rather than a canvas blur, which would be slow at this size, and
// large figures and texts that stay the same are pictures painted once. It knows nothing about the game: a `PenStyle` supplies the colours and the typeface, and lengths are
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
/** What to draw: lines to add, or a path kept from an earlier frame. */
export type Shape = Build | Path2D;

/** How a line looks beyond its colour and width. */
export interface LineInk<Role extends string>
{
    alpha?: number;
    /** The strength of the light around it, and whose colour that has, the look's own light without one. */
    glow?: number;
    glowRole?: Role;
    cap?: CanvasLineCap;
    /** The strength of its dark edge, 0 for none. */
    edge?: number;
}

/** How a text looks beyond its size and colour. */
export interface TextInk
{
    align?: CanvasTextAlign;
    strong?: boolean;
    alpha?: number;
    glow?: boolean;
    /** Paints it once and shows that picture from then on, for a text that stays while what is around it changes; not inside `turned`. */
    kept?: boolean;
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
const lineGlow = [[4, 0.14], [10, 0.08], [18, 0.045]] as const;
const textGlow = [[6, 0.09], [12, 0.06], [18, 0.035]] as const;
/** The room a picture leaves round its text, with the glow and without. */
const margins = { glowing: 11, plain: 4 };
const defaultEdge = 0.5;
/** More pictures than this are not kept at once; the one unused for longest goes. */
const mostPictures = 300;
/** More texts than this are not kept measured at once. */
const mostWidths = 600;

/** A text's picture, with the room round it in the caller's unit. */
interface Picture
{
    image: ImageBitmap;
    margin: number;
}

/** A pen for one canvas. */
export function createPen<Role extends string, Style extends PenStyle<Role> = PenStyle<Role>>(context: CanvasRenderingContext2D, first: Style)
{
    let style = first;
    let unit = 1;
    /** Where `place` put the origin, in device pixels, and how many of them a length of 1 has. */
    let origin = { x: 0, y: 0, scale: 1 };
    const widths = new Map<string, number>();
    /** The pictures of texts, the one used last at the end. */
    const pictures = new Map<string, Picture>();
    /** How wide the widest figure is, by size. */
    const cells = new Map<number, number>();
    const font = (size: number, strong: boolean): string => `${String(strong ? style.strong : style.plain)} ${String(size)}px ${style.family}`;
    /** Makes a shape the one to stroke, and returns it if it is a path of its own. */
    const trace = (shape: Shape): Path2D | undefined =>
    {
        if (typeof shape !== "function") {return shape;}
        context.beginPath();
        shape(context);
        return undefined;
    };
    const stroke = (path: Path2D | undefined): void =>
    {
        if (path) {context.stroke(path);}
        else {context.stroke();}
    };
    const strokeEdge = (alpha: number, size: number, path?: Path2D): void =>
    {
        context.lineJoin = "round";
        context.globalAlpha = alpha;
        context.strokeStyle = style.edge;
        context.lineWidth = size + edgeWidth.line / unit;
        stroke(path);
    };
    const strokeGlow = (size: number, strength: number, path?: Path2D, role?: Role): void =>
    {
        if (!style.glow || strength <= 0) {return;}
        context.strokeStyle = role ? style.colours[role] : style.glow;
        for (const [width, alpha] of lineGlow)
        {
            context.globalAlpha = alpha * strength;
            context.lineWidth = size + width;
            stroke(path);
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
            on.strokeStyle = style.glow;
            for (const [width, strength] of textGlow)
            {
                on.globalAlpha = alpha * strength;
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

    /** The picture of a text at a scale, painted the first time it is asked for. */
    const pictureOf = (value: string, size: number, role: Role, strong: boolean, glow: boolean, scale: number): Picture | undefined =>
    {
        const key = `${value}|${String(size)}|${role}|${String(strong)}|${String(glow)}|${String(scale)}`;
        const known = pictures.get(key);
        if (known)
        {
            pictures.delete(key);
            pictures.set(key, known);
            return known;
        }
        const margin = glow && style.glow ? margins.glowing : margins.plain;
        const canvas = new OffscreenCanvas(Math.ceil((measure(value, size, strong) + 2 * margin) * scale), Math.ceil((size + 2 * margin) * scale));
        const on = canvas.getContext("2d");
        if (!on) {return undefined;}
        on.scale(scale, scale);
        write(on, value, margin, margin + size / 2, size, role, { align: "left", strong, glow });
        const made = { image: canvas.transferToImageBitmap(), margin };
        pictures.set(key, made);
        for (const [oldest, { image }] of pictures)
        {
            if (pictures.size <= mostPictures) {break;}
            image.close();
            pictures.delete(oldest);
        }
        return made;
    };
    /** Shows pictures of texts from their left ends on, centred on y. */
    const show = (texts: readonly { value: string; left: number }[], y: number, size: number, role: Role, strong: boolean, glow: boolean, alpha: number): void =>
    {
        const { x, y: top, scale } = origin;
        // On whole device pixels, so that the pictures stay sharp.
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.globalAlpha = alpha;
        for (const { value, left } of texts)
        {
            const picture = pictureOf(value, size, role, strong, glow, scale);
            if (picture) {context.drawImage(picture.image, Math.round(x + (left - picture.margin) * scale), Math.round(top + (y - size / 2 - picture.margin) * scale));}
        }
        context.setTransform(scale, 0, 0, scale, x, top);
    };
    /** The width every figure gets. */
    const cellOf = (size: number): number =>
    {
        const cell = cells.get(size) ?? Math.max(...Array.from("0123456789", digit => measure(digit, size, true)));
        cells.set(size, cell);
        return cell;
    };
    /** Where a text begins that is aligned on x. */
    const startOf = (x: number, width: number, align: CanvasTextAlign): number => align === "right" ? x - width : align === "center" ? x - width / 2 : x;

    return {
        /** The look it draws in. */
        style: (): Style => style,
        /** Strokes a shape as one path. */
        line: (shape: Shape, role: Role, size: number, { alpha = 1, glow = 0, glowRole, cap = style.cap, edge = defaultEdge }: LineInk<Role> = {}): void =>
        {
            const path = trace(shape);
            context.lineCap = cap;
            if (edge > 0) {strokeEdge(alpha * edge, size, path);}
            strokeGlow(size, alpha * glow, path, glowRole);
            context.globalAlpha = alpha;
            context.strokeStyle = style.colours[role];
            context.lineWidth = size;
            stroke(path);
        },
        /** Only the light round a line of this width, for one drawn in many pieces. */
        light: (shape: Shape, size: number, strength = 1): void =>
        {
            if (!style.glow) {return;}
            const path = trace(shape);
            context.lineCap = "butt";
            context.lineJoin = "round";
            strokeGlow(size, strength, path);
        },
        /** Writes a text centred vertically on y. */
        text: (value: string, x: number, y: number, size: number, role: Role, ink: TextInk = {}): void =>
        {
            const { align = "center", strong = false, alpha = 1, glow = false, kept = false } = ink;
            if (kept) {show([{ value, left: startOf(x, measure(value, size, strong), align) }], y, size, role, strong, glow, alpha);}
            else {write(context, value, x, y, size, role, ink);}
        },
        /** Fills what the callback adds to one path. */
        fill: (build: Build, role: Role, alpha = 1, edged = true): void =>
        {
            context.beginPath();
            build(context);
            context.lineCap = style.cap;
            if (edged) {strokeEdge(alpha * defaultEdge, 0);}
            context.globalAlpha = alpha;
            context.fillStyle = style.colours[role];
            context.fill();
        },
        /** Large figures and the signs between them, the figures in cells of equal width so that they keep their places; not inside `turned`. Returns their width. */
        digits: (value: string, x: number, y: number, size: number, role: Role, { align = "center", alpha = 1, glow = false }: FigureInk = {}): number =>
        {
            const cell = cellOf(size);
            let total = 0;
            const signs = Array.from(value, sign =>
            {
                const own = measure(sign, size, true);
                const width = /\d/.test(sign) ? cell : own;
                total += width;
                return { value: sign, left: total - (width + own) / 2 };
            });
            const start = startOf(x, total, align);
            for (const sign of signs) {sign.left += start;}
            show(signs, y, size, role, true, glow, alpha);
            return total;
        },
        /** Writes a text in dark letters on a rounded plate, as on a road sign; returns the plate's width. */
        plate: (value: string, x: number, y: number, size: number, role: Role, { align = "center", alpha = 1 }: Omit<FigureInk, "glow"> = {}): number =>
        {
            const width = measure(value, size, true) + size * 0.9;
            const height = size * 1.55;
            const left = startOf(x, width, align);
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
            cells.clear();
            pictures.clear();
        },
        /** Puts the origin at a device pixel and says how many device and CSS pixels a length of 1 is, the latter so that the dark edge keeps its thickness. Texts kept as pictures and large figures need it; asking the canvas instead is slow. */
        place: (x: number, y: number, scale: number, css: number): void =>
        {
            origin = { x, y, scale };
            unit = css;
            context.setTransform(scale, 0, 0, scale, x, y);
        },
    };
}

/** What draws in colours for these roles. */
export type Pen<Role extends string, Style extends PenStyle<Role> = PenStyle<Role>> = ReturnType<typeof createPen<Role, Style>>;
