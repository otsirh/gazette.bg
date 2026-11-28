// What makes the page feel alive and personal, with no account and nothing
// sent anywhere: everything below stays in this browser.
//
// - Times tick ("преди 3 мин").
// - New updates slide in: a bar offers them, a tap swaps the page in place,
//   so the reader keeps their scroll and never sees a reload. Items that
//   came in since fly into the sky at the top.
// - The sky (sky.js) replays the day for a reader who comes from elsewhere.
// - On a story, a dot on a small curve follows the timeline as it scrolls.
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

// The page is built every 10 to 30 minutes, so past midnight it still says
// yesterday's date and calls yesterday's items today's. The browser's clock
// puts the day right, in Sofia's time, as build.js would.
const TZ = 'Europe/Sofia';
const sofia = (opts) => new Intl.DateTimeFormat('bg-BG', { timeZone: TZ, ...opts });
const fmtClock = sofia({ hour: '2-digit', minute: '2-digit' });
const fmtDay = sofia({ day: 'numeric', month: 'short' });
const fmtLongDay = sofia({ weekday: 'long', day: 'numeric', month: 'long' });
const dayKey = sofia({ year: 'numeric', month: '2-digit', day: '2-digit' });
const capFirst = (t) => String(t).replace(/^(\p{Ll})/u, (c) => c.toUpperCase());
const DAY = 24 * 60 * MINUTE;

function when(ms, now) {
    const k = dayKey.format(ms);
    const clock = fmtClock.format(ms);
    if (k === dayKey.format(now)) return clock;
    if (k === dayKey.format(now - DAY)) return `вчера ${clock}`;
    return `${fmtDay.format(ms)} ${clock}`;
}

function dayLabel(ms, now) {
    const k = dayKey.format(ms);
    if (k === dayKey.format(now)) return 'Днес';
    if (k === dayKey.format(now - DAY)) return 'Вчера';
    return capFirst(fmtLongDay.format(ms));
}

function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
}

function tick() {
    const now = Date.now();
    for (const el of document.querySelectorAll('time[data-rel][data-ts]')) {
        setText(el, relTime(Number(el.dataset.ts)));
    }
    for (const el of document.querySelectorAll('time[data-when][data-ts]')) {
        setText(el, when(Number(el.dataset.ts), now));
    }
    for (const el of document.querySelectorAll('[data-day]')) {
        setText(el, dayLabel(Number(el.dataset.day), now));
    }
    for (const el of document.querySelectorAll('[data-today]')) {
        setText(el, capFirst(fmtLongDay.format(now)));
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

// The newest item the flow showed, so the next update can mark what is new.
const newestInFlow = () =>
    Math.max(0, ...[...document.querySelectorAll('.fi time[data-ts]')].map((t) => Number(t.dataset.ts)));

function markArrivals(since) {
    if (!since) return;
    for (const t of document.querySelectorAll('.fi time[data-ts]')) {
        if (Number(t.dataset.ts) > since) t.closest('.fi')?.classList.add('arrive');
    }
}

// ─── The sky ────────────────────────────────────────────────────────────

let sky = null;

async function startSky(opts) {
    const root = document.querySelector('[data-sky]');
    if (!root?.querySelector('[data-sky-data]')) return;
    // The same version as this file, so a new release never mixes old and new.
    const url = new URL(`./sky.js${new URL(import.meta.url).search}`, import.meta.url);
    try {
        const { initSky } = await import(url.href);
        sky = initSky(root, opts);
    } catch {
        // No sky: the wire and the ranking below say the same in words.
    }
}

// The day replays for a reader who comes from elsewhere, not for one coming
// back from a story on this site: nothing is stored to know it.
const fromHere = (() => {
    try {
        return new URL(document.referrer).host === location.host;
    } catch {
        return false;
    }
})();

// ─── A dot that follows the timeline ────────────────────────────────────

const fmtStep = new Intl.DateTimeFormat('bg-BG', {
    timeZone: 'Europe/Sofia',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
});

let scopeIo = null;
function timelineScope() {
    scopeIo?.disconnect();
    const el = document.querySelector('[data-tl-scope]');
    if (!el) return;
    const start = Number(el.dataset.start);
    const end = Number(el.dataset.end);
    const temps = el.dataset.temps.split(',').map(Number);
    const mark = el.querySelector('[data-tl-mark]');
    const label = el.querySelector('[data-tl-label]');
    const steps = [...document.querySelectorAll('.tl-step')].filter((li) => li.querySelector('time[datetime]'));
    const atOf = (li) => Date.parse(li.querySelector('time[datetime]').dateTime);
    const place = (at) => {
        const f = Math.max(0, Math.min(1, (at - start) / (end - start)));
        const k = Math.round(f * (temps.length - 1));
        mark.style.left = `${(f * 100).toFixed(2)}%`;
        mark.style.top = `${100 - temps[k]}%`;
        label.textContent = fmtStep.format(at);
        el.classList.add('on');
        // The fuse burns up to the step in view.
        for (const li of steps) li.classList.toggle('lit', atOf(li) <= at);
    };
    scopeIo = new IntersectionObserver(
        (entries) => {
            const seen = entries.filter((e) => e.isIntersecting).map((e) => e.target);
            if (seen.length) place(atOf(seen.at(-1)));
        },
        { rootMargin: '-45% 0px -50% 0px' },
    );
    for (const li of steps) scopeIo.observe(li);
}

async function swapIn() {
    const scroll = scrollY;
    const before = newestInFlow();
    const since = sky?.now ?? 0;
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
    sky?.destroy();
    sky = null;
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
    startSky({ since });
    markArrivals(before);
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
        const busy = document.querySelector('main iframe, main details[open], .sky.is-playing');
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
    timelineScope();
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
startSky({ replay: !fromHere });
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
