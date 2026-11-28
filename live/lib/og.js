// Pictures for shared links and app icons, made at build time with Satori and
// resvg, in the site's look: glass on sky, one red for what is live. A
// shared story shows its headline; the front page shows the three topics
// talked about most, each as big as it is talked about. A failure here
// never fails an update: the page keeps the site's default picture.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import satori from 'satori';

const require = createRequire(import.meta.url);
const W = 1200;
const H = 630;
// The titles on a share picture are the model's, so the picture says so
// where it begins (AI Act, Art. 50(4)).
const AI_LABEL = 'Написано от изкуствен интелект';

const C = {
    bg: '#a9d6f7',
    sky: 'linear-gradient(180deg, #6cb8f0 0%, #9fd2f7 45%, #e3f2fc 100%)',
    glass: 'rgba(255, 255, 255, 0.55)',
    text: '#0e1a2b',
    muted: '#2e3d52',
    hot: '#e0301e',
    line: '#dcd8cf',
};

let ready = null;

function font(file, name, weight) {
    return {
        name,
        weight,
        style: 'normal',
        data: fs.readFileSync(require.resolve(`@fontsource/unbounded/files/${file}`)),
    };
}

async function init() {
    ready ??= (async () => {
        await initWasm(fs.readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')));
        // Each subset under its own name: the latin one carries digits and
        // punctuation, reached by fallback.
        return [
            font('unbounded-cyrillic-700-normal.woff', 'U', 700),
            font('unbounded-latin-700-normal.woff', 'UL', 700),
            font('unbounded-cyrillic-400-normal.woff', 'U', 400),
            font('unbounded-latin-400-normal.woff', 'UL', 400),
        ];
    })();
    return ready;
}

// Satori puts padding outside the box, so a page is the canvas less its padding.
const PAD = { x: 72, top: 56, bottom: 52 };
const page = {
    width: W - 2 * PAD.x,
    height: H - PAD.top - PAD.bottom,
    padding: `${PAD.top}px ${PAD.x}px ${PAD.bottom}px`,
};

const el = (type, style, children = '') => ({ type, props: { style: { display: 'flex', ...style }, children } });
const FONT = 'U, UL';

function brand(ink = C.text, live = C.hot) {
    return el('div', { alignItems: 'center', gap: 14, fontFamily: FONT, fontWeight: 700, fontSize: 28, color: ink }, [
        el('div', { width: 18, height: 18, borderRadius: 9, background: live }),
        el('div', { color: live, letterSpacing: 2, whiteSpace: 'nowrap' }, 'НА ЖИВО'),
        el('div', { fontWeight: 400, opacity: 0.75 }, 'live.gazette.bg'),
    ]);
}

async function render(tree) {
    const fonts = await init();
    const svg = await satori(tree, { width: W, height: H, fonts });
    return Buffer.from(new Resvg(svg, { fitTo: { mode: 'width', value: W } }).render().asPng());
}

export function titleSize(text) {
    const n = String(text).length;
    if (n <= 40) return 60;
    if (n <= 65) return 52;
    if (n <= 95) return 44;
    return 38;
}

// One story: the headline, and nothing that changes by the hour (no
// temperature, level or counts), so the picture a shared link shows stays
// true, and the same picture is made on every update.
export async function storyImage({ title }) {
    const fg = C.text;
    return render(
        el(
            'div',
            {
                ...page,
                flexDirection: 'column',
                justifyContent: 'space-between',
                background: C.bg,
                backgroundImage: C.sky,
                fontFamily: FONT,
                color: fg,
            },
            [
                el('div', { justifyContent: 'space-between', alignItems: 'center' }, [
                    brand(fg),
                    el('div', { fontSize: 22, opacity: 0.8 }, AI_LABEL),
                ]),
                el(
                    'div',
                    { fontSize: titleSize(title), fontWeight: 700, lineHeight: 1.12, letterSpacing: -1, lineClamp: 4 },
                    title,
                ),
                el('div', { fontSize: 26, borderTop: `4px solid ${fg}`, paddingTop: 22 }, [
                    el('div', {}, 'За какво говори България'),
                ]),
            ],
        ),
    );
}

// The front page: a small mosaic of the three topics talked about most,
// each tile as big as its share of the talk, in its own colour.
function tileEl(t, size, style) {
    return el(
        'div',
        {
            flexDirection: 'column',
            justifyContent: 'flex-end',
            padding: 18,
            borderRadius: 28,
            background: C.glass,
            border: '2px solid rgba(255, 255, 255, 0.8)',
            color: C.text,
            overflow: 'hidden',
            ...style,
        },
        [el('div', { fontSize: size, fontWeight: 700, lineHeight: 1.08, letterSpacing: -1, lineClamp: 4 }, t.title)],
    );
}

export async function homeImage(top) {
    const t = top.slice(0, 3);
    const w = t.map((x) => Math.max(0.05, x.heat ?? 1));
    const GAP = 8;
    const tiles = [];
    if (t[0]) tiles.push(tileEl(t[0], 44, { flex: Math.max(w[0], (w[1] ?? 0) + (w[2] ?? 0)) }));
    if (t[1])
        tiles.push(
            el(
                'div',
                { flex: (w[1] ?? 0) + (w[2] ?? 0), flexDirection: 'column', gap: GAP },
                t.slice(1).map((x, i) => tileEl(x, 28, { flex: w[i + 1] })),
            ),
        );
    return render(
        el(
            'div',
            {
                width: W - 2 * 40,
                height: H - 2 * 34,
                padding: '34px 40px',
                flexDirection: 'column',
                gap: 18,
                background: C.bg,
                backgroundImage: C.sky,
                fontFamily: FONT,
                color: C.text,
            },
            [
                el('div', { justifyContent: 'space-between', alignItems: 'center' }, [
                    brand(),
                    el('div', { fontSize: 22, color: C.muted }, AI_LABEL),
                ]),
                el('div', { flex: 1, gap: GAP }, tiles),
            ],
        ),
    );
}

// The app icon: a live dot on the dark board.
export async function iconPng(size, { maskable = false } = {}) {
    await init();
    const r = maskable ? size * 0.22 : size * 0.3;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" rx="${maskable ? 0 : size * 0.22}" fill="${C.bg}"/><circle cx="${size / 2}" cy="${size / 2}" r="${r * 1.6}" fill="${C.hot}" opacity=".16"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="${C.hot}"/></svg>`;
    return Buffer.from(new Resvg(svg).render().asPng());
}
