// What makes the page feel alive and personal, with no account and nothing
// sent anywhere: everything below stays in this browser.
//
// - Times tick ("преди 3 мин").
// - New updates slide in: a bar offers them, a tap swaps the page in place,
//   so the reader keeps their scroll and never sees a reload. Items that
//   the mosaic plays what came in since.
// - The front page's mosaic plays the last hour, then stays live.
// - A returning reader who asks for it sees what changed since their last
//   visit, marked on the cards. Nothing is kept on the device until they
//   switch it on (ЗЕТ чл. 4а: storage only for a service explicitly asked
//   for); switching it off deletes it.
// - Videos load from YouTube only when asked.

const MINUTE = 60 * 1000;
const store = {
    get(key) {
        try {
            return localStorage.getItem(key);
        } catch {
            return null;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(key, value);
        } catch {
            // Private mode: the page still works, it just forgets.
        }
    },
};

function relTime(ms) {
    const min = Math.max(0, Math.round((Date.now() - ms) / MINUTE));
    if (min < 1) return 'току-що';
    if (min < 60) return `преди ${min} мин`;
    const h = Math.round(min / 60);
    if (h < 24) return `преди ${h} ч`;
    const d = Math.round(h / 24);
    return d === 1 ? 'вчера' : `преди ${d} дни`;
}

function tick() {
    for (const el of document.querySelectorAll('time[data-rel][data-ts]')) {
        el.textContent = relTime(Number(el.dataset.ts));
    }
}

function toast(text) {
    let t = document.querySelector('.toast');
    if (!t) {
        t = document.createElement('div');
        t.className = 'toast';
        t.setAttribute('role', 'status');
        document.body.append(t);
    }
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
}

// ─── Since your last visit ──────────────────────────────────────────────

// The visit before this one: kept for the whole session, so moving between
// pages does not wipe the marks. A visit ends after 30 minutes away.
const SESSION_GAP = 30 * MINUTE;
const now = Date.now();
const sinceOn = () => store.get('live:since') === '1';
let previousVisit = 0;
// What an earlier version kept without asking is cleared on the first visit.
if (!sinceOn()) {
    try {
        for (const k of Object.keys(localStorage)) if (k.startsWith('live:')) localStorage.removeItem(k);
    } catch {}
}
if (sinceOn()) {
    const lastSeen = Number(store.get('live:lastSeen') || 0);
    previousVisit = Number(store.get('live:previousVisit') || 0);
    if (!lastSeen) previousVisit = 0;
    else if (now - lastSeen > SESSION_GAP) {
        previousVisit = lastSeen;
        store.set('live:previousVisit', String(previousVisit));
    }
    store.set('live:lastSeen', String(now));
}
addEventListener('visibilitychange', () => {
    if (document.hidden && sinceOn()) store.set('live:lastSeen', String(Date.now()));
});

function forget() {
    try {
        for (const k of Object.keys(localStorage)) if (k.startsWith('live:')) localStorage.removeItem(k);
    } catch {}
}

// The switch in the footer says what it will do now.
function sinceSwitch() {
    for (const b of document.querySelectorAll('[data-since-toggle]')) {
        b.textContent = sinceOn()
            ? 'Спри да отбелязваш новото и изтрий какво помни браузърът'
            : 'Отбелязвай ми новото от последното посещение (пази се само в браузъра)';
        b.setAttribute('aria-pressed', String(sinceOn()));
    }
}

function markSince() {
    if (!previousVisit) return { fresh: 0, updated: 0 };
    let fresh = 0;
    let updated = 0;
    for (const card of document.querySelectorAll('[data-story][data-first]')) {
        if (card.querySelector('.badge-new')) continue;
        const first = Number(card.dataset.first);
        // A new step in its timeline, not just one more article retelling it.
        const step = Number(card.dataset.step ?? card.dataset.last);
        let kind = null;
        if (first > previousVisit) kind = 'new';
        else if (step > previousVisit) kind = 'upd';
        if (!kind) continue;
        card.dataset.mine = '1';
        if (card.tagName === 'BODY') continue;
        const badge = document.createElement('span');
        badge.className = `badge-new${kind === 'upd' ? ' upd' : ''}`;
        badge.textContent = kind === 'new' ? 'НОВО' : 'НОВО РАЗВИТИЕ';
        if (card.classList.contains('row')) card.querySelector('a').append(badge);
        else (card.querySelector('.ago') ?? card).before(badge);
        if (kind === 'new') fresh++;
        else updated++;
    }
    return { fresh, updated };
}

function sinceBar({ fresh, updated }) {
    const box = document.querySelector('[data-since]');
    if (!box || (!fresh && !updated)) return;
    const parts = [];
    if (fresh) parts.push(`<span class="pill">${fresh === 1 ? '1 е нова' : `${fresh} са нови`}</span>`);
    if (updated)
        parts.push(
            `<span class="pill" style="background:none;box-shadow:inset 0 0 0 1px var(--line);color:var(--text-2)">${updated} с нови развития</span>`,
        );
    box.innerHTML = `<span>Откакто беше тук <b>${relTime(previousVisit)}</b>:</span>${parts.join('')}`;
    box.hidden = false;
}

// ─── Live updates without a reload ──────────────────────────────────────

const version = () => document.body.dataset.version;

// ─── The mosaic ─────────────────────────────────────────────────────────
//
// The tiles share the screen by heat, in rows read like text. The last hour
// plays again: each item pops its outlet's icon into its tile, which grows
// and pushes the others; a pill says who wrote about what, and when. After
// an update, only what is new plays.

const PLAY_MS = 750;
const fmtHM = new Intl.DateTimeFormat('bg-BG', { timeZone: 'Europe/Sofia', hour: '2-digit', minute: '2-digit' });

// Rows with a fixed rhythm, read like text: the most talked about top left,
// the least bottom right. Each row holds one more tile than the one above
// (2, 3, 4, 5 on a wide screen; on a phone 1, then 2 a row, since long
// Bulgarian words need the width), so the shape
// is the same every time and the eye learns where to look. A row is as tall
// as its share of the talk, and in a row each tile is as wide as its share,
// so the area still says how much a topic is talked about; a floor keeps
// the smallest readable.
const ROWS_WIDE = [2, 3, 4, 5, 6];
const ROWS_NARROW = [1, 2];

// Shares to sizes with a floor: a part below `min` gets `min`, and the
// others share what is left, in proportion.
function withFloor(values, total, min) {
    const out = values.map(() => 0);
    let fixed = new Set();
    for (let pass = 0; pass < values.length; pass++) {
        const free = values.reduce((a, v, i) => (fixed.has(i) ? a : a + v), 0) || 1;
        const room = total - fixed.size * min;
        let changed = false;
        values.forEach((v, i) => {
            if (fixed.has(i)) return;
            out[i] = (v / free) * room;
            if (out[i] < min) {
                fixed = new Set([...fixed, i]);
                changed = true;
            }
        });
        if (!changed) break;
    }
    for (const i of fixed) out[i] = min;
    return out;
}

// The rows, and how tall the whole needs to be for every row to be readable.
function rowsOf(items, W) {
    const pattern = W < 700 ? ROWS_NARROW : ROWS_WIDE;
    const rows = [];
    let k = 0;
    for (let r = 0; k < items.length; r++) {
        const n = pattern[Math.min(r, pattern.length - 1)];
        rows.push(items.slice(k, k + n));
        k += n;
    }
    return { rows, pattern };
}
const ROW_MIN = (W) => (W < 700 ? 140 : 160);
const FIRST_MIN = (W) => (W < 700 ? 300 : 320);
const neededHeight = (n, W) => FIRST_MIN(W) + Math.max(0, n - 1) * ROW_MIN(W);

function rowsLayout(items, W, H) {
    const { rows, pattern } = rowsOf(items, W);
    const sums = rows.map((row) => row.reduce((a, b) => a + b.v, 0));
    const heights = withFloor(sums, H, ROW_MIN(W));
    const out = [];
    let y = 0;
    rows.forEach((row, r) => {
        // A short last row keeps the width of a full one, so it never
        // stretches a small topic across the screen.
        const n = pattern[Math.min(r, pattern.length - 1)];
        const width = row.length < n && r > 0 ? (W * row.length) / n : W;
        const widths = withFloor(
            row.map((it) => it.v),
            width,
            Math.min(width / row.length, W < 700 ? 110 : 150) * 0.6,
        );
        let x = 0;
        row.forEach((it, i) => {
            out.push({ ...it, x, y, w: widths[i], h: heights[r] });
            x += widths[i];
        });
        y += heights[r];
    });
    return out;
}

let mosaic = null;

function startMosaic({ since = 0 } = {}) {
    const box = document.querySelector('[data-mosaic]');
    const raw = document.querySelector('[data-mosaic-data]');
    if (!box || !raw) return;
    const data = JSON.parse(raw.textContent);
    const pill = document.querySelector('[data-whisper]');
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = since || data.start;
    const queue = data.items.filter((it) => data.start + it[0] * 1000 > from);
    const per = data.topics.map(() => 0);
    for (const it of queue) per[it[1]]++;
    const T = data.topics.map((t, i) => {
        const el = box.querySelector(`[data-id="${CSS.escape(t.id)}"]`);
        // Before the replay a tile has the size it had then; it grows with
        // every item to the size it has now.
        const h0 = since ? t.h1 : t.h0;
        return {
            ...t,
            el,
            h0,
            got: 0,
            w: calm || !per[i] ? t.h1 : h0,
            hour: Number(el?.querySelector('.v')?.textContent || 0),
        };
    });
    // The hour count, too, starts where it was before what is still to play
    // (the page already counts it).
    for (const it of queue) T[it[1]].hour--;
    const setHour = (t) => {
        const h = t.el?.querySelector('.tile-hour');
        if (!h) return;
        h.hidden = t.hour <= 0;
        h.querySelector('.v').textContent = Math.max(0, t.hour);
    };
    if (!calm) T.forEach(setHour);

    function layout() {
        const W = box.clientWidth;
        if (!W) return;
        // Tall enough for every row to be readable: below the first screen
        // if it must be, never squeezed.
        const n = rowsOf(T, W).rows.length;
        box.style.minHeight = `${neededHeight(n, W)}px`;
        const H = box.clientHeight;
        if (!H) return;
        const tiles = rowsLayout(
            T.filter((t) => t.el)
                .map((t) => ({ t, v: Math.max(t.w, 0.2) }))
                .sort((a, b) => b.v - a.v),
            W,
            H,
        );
        const big = Math.sqrt(W * H);
        for (const { t, x, y, w, h } of tiles) {
            const s = t.el.style;
            s.left = `${x}px`;
            s.top = `${y}px`;
            s.width = `${w}px`;
            s.height = `${h}px`;
            // The title as big as the tile allows, in as many lines as fit.
            const k = Math.min(1, Math.sqrt(w * h) / (big * 0.55));
            const icons = h > 230 && w > 150;
            // What is left for the title: the tile less its padding, the counts
            // line, the icons with their margin, and the title's own top gap.
            const room =
                h - 6 - 2 * (12 + k * 20) - (12 + k * 4) * 1.6 - 8 - (icons ? 30 + k * 12 + 8 + k * 10 : 0) - 6;
            let fs = Math.max(12, Math.min(58, w / (W < 700 ? 11.5 : 8.2), h / 4.2));
            let lines = Math.floor(room / (fs * 1.07));
            while (lines < 2 && fs > 12) {
                fs -= 1;
                lines = Math.floor(room / (fs * 1.07));
            }
            s.setProperty('--k', k.toFixed(3));
            s.setProperty('--fs', `${fs.toFixed(1)}px`);
            s.setProperty('--lines', String(Math.max(1, lines)));
            t.el.classList.toggle('no-icons', !icons);
            t.el.classList.toggle('tiny', w < 120 || h < 90);
        }
    }

    function say(it) {
        if (!pill) return;
        const [icon, name] = data.outlets[it[2]];
        const t = T[it[1]];
        pill.textContent = '';
        if (icon) {
            const img = document.createElement('img');
            img.src = `/icons/${icon}.png`;
            img.alt = '';
            pill.append(img);
        }
        const b = document.createElement('b');
        b.textContent = name;
        const span = document.createElement('span');
        span.textContent = ` → ${t.el?.querySelector('.tile-title')?.textContent ?? ''}`;
        const time = document.createElement('time');
        time.textContent = fmtHM.format(data.start + it[0] * 1000);
        pill.append(b, span, time);
        pill.hidden = false;
        pill.classList.remove('off');
    }

    function arrive(it) {
        const t = T[it[1]];
        if (!t.el) return;
        t.got++;
        t.w = t.h0 + (t.h1 - t.h0) * (t.got / per[it[1]]);
        t.hour++;
        setHour(t);
        const icons = t.el.querySelector('.tile-icons');
        const [icon] = data.outlets[it[2]];
        if (icons && icon) {
            const img = document.createElement('img');
            img.className = 'src-ico pop';
            img.src = `/icons/${icon}.png`;
            img.alt = '';
            icons.prepend(img);
            while (icons.children.length > 8) icons.lastChild.remove();
        }
        t.el.classList.remove('hit');
        void t.el.offsetWidth;
        t.el.classList.add('hit');
        say(it);
        layout();
    }

    box.classList.add('on');
    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(box);
    let k = 0;
    let timer = 0;
    const step = () => {
        if (k >= queue.length) {
            for (const t of T) t.w = t.h1;
            layout();
            timer = setTimeout(() => pill?.classList.add('off'), 2500);
            return;
        }
        arrive(queue[k++]);
        timer = setTimeout(step, PLAY_MS);
    };
    if (!calm && queue.length) timer = setTimeout(step, 700);

    mosaic = {
        now: data.now,
        playing: () => k < queue.length,
        destroy() {
            clearTimeout(timer);
            ro.disconnect();
        },
    };
}

async function swapIn() {
    const scroll = scrollY;
    const since = mosaic?.now ?? 0;
    const res = await fetch(location.pathname, { cache: 'no-store' });
    // The page is gone or the network failed: keep what the reader is
    // reading rather than throw them onto an error page.
    if (!res.ok) return;
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const main = doc.querySelector('main');
    if (!main) {
        location.reload();
        return;
    }
    mosaic?.destroy();
    mosaic = null;
    document.querySelector('main').replaceWith(main);
    document.querySelector('.fresh-bar')?.remove();
    // A story page's own data (heat, level) lives on <body>.
    for (const [k, v] of Object.entries(doc.body.dataset)) document.body.dataset[k] = v;
    document.body.className = doc.body.className;
    const status = doc.querySelector('[data-status]');
    if (status) document.querySelector('[data-status]')?.replaceWith(status);
    document.body.dataset.version = doc.body.dataset.version;
    document.title = doc.title;
    decorate();
    startMosaic({ since });
    scrollTo({ top: scroll });
    toast('Ето най-новото');
}

async function checkForUpdate() {
    // A page that never changes (a remembered story) is not refreshed.
    if (document.hidden || document.body.dataset.static !== undefined) return;
    try {
        const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const { updatedAt } = await res.json();
        if (!updatedAt || String(updatedAt) === version()) return;
        // Nothing to lose at the top of the page: just swap it in, unless a
        // video is playing or the reader has opened something.
        const busy = document.querySelector('main iframe, main details[open]') || mosaic?.playing();
        if (scrollY < 120 && !busy) {
            await swapIn();
            return;
        }
        if (document.querySelector('.fresh-bar')) return;
        const bar = document.createElement('button');
        bar.type = 'button';
        bar.className = 'fresh-bar';
        bar.textContent = '↻ Има нови развития — покажи';
        bar.addEventListener('click', () => {
            bar.remove();
            swapIn().catch(() => location.reload());
        });
        document.body.append(bar);
    } catch {
        // Offline for a moment; the next check will do.
    }
}

// ─── Keyboard: J and K move between stories, Enter opens ────────────────

document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || /input|textarea|select/i.test(e.target.tagName)) return;
    const key = e.key.toLowerCase();
    if (key !== 'j' && key !== 'k') return;
    const links = [...document.querySelectorAll('.feed [data-story]:not([hidden]) a[href^="/s/"]')].filter(
        (a, i, all) => all.findIndex((b) => b.closest('[data-story]') === a.closest('[data-story]')) === i,
    );
    if (!links.length) return;
    const at = links.indexOf(document.activeElement);
    if (at < 0) return;
    const next = key === 'j' ? Math.min(links.length - 1, at + 1) : Math.max(0, at - 1);
    links[next].focus();
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    links[next].scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    e.preventDefault();
});

// ─── Wiring ─────────────────────────────────────────────────────────────

function decorate() {
    tick();
    sinceSwitch();
    const counts = markSince();
    sinceBar(counts);
}

document.addEventListener('click', (e) => {
    if (e.target.closest('[data-forget]')) {
        forget();
        sinceSwitch();
        toast('Изтрито. Браузърът вече не помни нищо за сайта.');
        return;
    }
    if (e.target.closest('[data-since-toggle]')) {
        if (sinceOn()) {
            forget();
            toast('Изтрито. Браузърът вече не помни нищо за сайта.');
        } else {
            store.set('live:since', '1');
            store.set('live:lastSeen', String(Date.now()));
            toast('Добре. Следващия път ще ти покажа какво е ново.');
        }
        sinceSwitch();
        return;
    }
    const play = e.target.closest('.video-play');
    if (play) {
        const id = play.dataset.video;
        if (!/^[\w-]{6,20}$/.test(id)) return;
        const frame = document.createElement('iframe');
        frame.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;
        frame.title = play.getAttribute('aria-label') ?? 'Видео';
        frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
        frame.allowFullscreen = true;
        play.replaceWith(frame);
    }
});

decorate();
startMosaic();
setInterval(tick, MINUTE);

// The offline copy is gone: undo the worker and caches of earlier visits.
if ('serviceWorker' in navigator) {
    navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
            for (const r of regs) r.unregister();
        })
        .catch(() => {});
}
if (self.caches) {
    caches
        .keys()
        .then((keys) => {
            for (const k of keys) if (k.startsWith('live-')) caches.delete(k);
        })
        .catch(() => {});
}
setInterval(checkForUpdate, 2 * MINUTE);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
        tick();
        checkForUpdate();
    }
});
