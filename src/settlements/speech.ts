import type { SurfaceKind } from "../terrain.ts";

// How each society on each kind of planet sounds: the parts src/settlements/names.ts puts its
// words together from. A word is a start, a vowel, a middle and an ending, and the endings say what
// it names, so a society's places, streets and people sound related and two societies don't. The
// parts are chosen so that no two ways to put a place's name together give the same one, which
// test/names.test.mjs checks.

/** One society's word parts, each list separated by spaces. */
export interface Speech {
    starts: readonly string[];
    vowels: readonly string[];
    middles: readonly string[];
    /** Endings of places and districts, of given names and of family names. */
    places: readonly string[];
    given: readonly string[];
    family: readonly string[];
    /** What main streets and side streets are called; * stands for a short word, @ for a whole one. */
    mainStreets: readonly string[];
    sideStreets: readonly string[];
}

function speech(starts: string, vowels: string, middles: string, places: string, given: string, family: string, mainStreets: string, sideStreets: string): Speech
{
    const list = (parts: string): string[] => parts.split(" ");
    return {
        starts: list(starts),
        vowels: list(vowels),
        middles: list(middles),
        places: list(places),
        given: list(given),
        family: list(family),
        mainStreets: mainStreets.split(", "),
        sideStreets: sideStreets.split(", "),
    };
}

// The outposts beyond Home's own neighbourhood were set up by the same two companies.
const outposts: readonly Speech[] = [
    // Clipped, like call signs.
    speech(
        "C D H K L M N P R S T V X Z",
        "a e i o y",
        "x l n r rv kt lt d st ct",
        "ion is ex on us ar ix eron um ys",
        "a o is en ix",
        "as en or ix ov",
        "@ Spine, @ Trunk", "*a Tube, *is Lock, *o Run",
    ),
    speech(
        "Al Er G H Il K Kh L M Or P Ph S T Th",
        "a e i o u",
        "l m n r s th lk rg ph nt",
        "ades eia opolis ene oros akis ea ydon otis aia",
        "e os is ia on",
        "akis ides ou as eos",
        "@ Ring, @ Axis", "*e Passage, *a Hatch, *os Way",
    ),
];

/** The societies' speech by the kind of planet, in the order of `Site.society`. */
export const speeches: Record<SurfaceKind, readonly Speech[]> = {
    earth: [
        // Short stems on landscape words.
        speech(
            "B Br D F Fr G Gr H Hj K Kr L M N R S Sk St Sv T Tr V",
            "a e i o u",
            "l r n d v g k lm rn ld nd lf rk st mm rd",
            "holm vik by stad ness heim fell gard sund torp berg havn tun ey und en ar os um etta",
            "a e i en in rik une ar",
            "sen sson berg lund vik gard",
            "*gata, @ Road", "*vei, *smug, *stien",
        ),
        // Open, rolling, ending in vowels.
        speech(
            "B C D F G L M N P R S T V Br Cr Fl Gr Tr Al Or",
            "a e i o u",
            "l r n s v d t m c rr ll nt rt lv st nd",
            "ella ano ora ese ova ina ento ara ola etto iano ossa ida eta ona usa ezzo ico anza ena",
            "a o ia io ina ino etta",
            "i ini etti ari oni aldi",
            "Via @, Corso @", "Via *ina, Vicolo *o, Salita *a",
        ),
        // Hard clusters and hushing endings.
        speech(
            "B Br D Dr G Gr K Kr L M N P Pr R S Sl T V Vl Z Zl",
            "a e i o u",
            "b d g k l m n r s v z st zh rn lk sk",
            "ov ovo itsa nik ets ava ino any ograd yn evka ice omir ushka isk or ach esh ol una",
            "a an ka ena mir oslav ina",
            "ic ov enko ak ovsky un",
            "@ Prospekt, @ Trakt", "*ova Ulitsa, *ina Ulitsa, *ni Lane",
        ),
        // Light, open syllables.
        speech(
            "Ch D H Hy J K Ky M My N R Ry S Sh T Ts W Y",
            "a e i o u",
            "k m n r s t w h y g sh ts z b nd ch d j",
            "aka ari aho oka uki ima awa oru ori ahi amo eko ine umi otu eni uro ai osa iro",
            "a i o iko emi aro una",
            "ada oto ura ita amura ino",
            "@-dori, @ Way", "*a-michi, *i Steps, *o Row",
        ),
    ],
    desert: [
        speech(
            "B D F Gh H J K Kh L M N Q R S Sh T W Y Z Az",
            "a e i o u",
            "b d f h j l m n r s z kh lm hr dr rq",
            "abad an ir oum iyah ein ud ara un al iq ouz esh ayn ez ifa at ur is awa",
            "a im ir iya een an ar",
            "i awi ani een our",
            "Shar @, @ Gate Road", "Darb *an, Darb *i, *ir Steps",
        ),
        // Miners' names: blunt, and named after the diggings.
        speech(
            "B Bl Br C Cr D Dr F G Gr H J K L M P R S St T Tr W",
            "a e i o u",
            "ck g ll nn rr st rn mp nt lt rk sk dd bb x zz",
            "pit cut shaft edge fort camp field wick ton ham hollow reach gate hold post bank adit works spur end",
            "y o a ie er",
            "er man ton well ford by",
            "@ Haul, *er Main", "*er Street, *y Drift, *er Cut",
        ),
        speech(
            "Am B D F G Id Im K L M N R S T Ta Ch Tz W Y Z",
            "a e i u o",
            "d f gh k l m n r s t z zr dr nt gd ss",
            "iret ella oudi ait en our isset ouen art ezza am iouen et out akht il ma ouft ert agen",
            "a i en our ila ay",
            "ou ane oun iri alla",
            "Abrid @, @ Terrace", "Zanka *en, Zanka *i, *et Walk",
        ),
    ],
    moon: outposts,
    ice: outposts,
    volcanic: outposts,
    gas: [],
};
