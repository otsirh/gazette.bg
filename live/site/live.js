// What makes the page feel alive and personal, with no account and nothing
// sent anywhere: everything below stays in this browser.
//
// - Times tick ("преди 3 мин").
// - New updates slide in: a bar offers them, a tap swaps the page in place,
//   so the reader keeps their scroll and never sees a reload. Items that
//   the bubbles play what came in since.
// - The front page's bubbles play the last hour, then stay live.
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

// ─── The bubbles ────────────────────────────────────────────────────────
//
// An orb per topic, its area its heat, its colour its heat on a heat map,
// beating as fast as items come in. The orbs stand still until a topic's
// size changes; then they bump into each other and the middle pulls the big
// ones hardest, so a topic that grows pushes the others aside on its way to
// the centre, and they settle again. Each shows only its title, as big as fits. The last hour plays
// again: each item rises from the bottom as its outlet's icon and flies into
// its bubble, which grows (the pack follows), or, if its topic has no
// bubble, rises through the sky; a pill says which outlet wrote about what,
// and when. After an update, only what is new plays.

const PLAY_MS = 750;
const fmtHM = new Intl.DateTimeFormat('bg-BG', { timeZone: 'Europe/Sofia', hour: '2-digit', minute: '2-digit' });

// Front-chain-free greedy packing: the biggest at the centre, every next one
// at the spot touching two placed ones that is nearest the centre, where the
// distance is measured on an ellipse of the frame's shape (ax by ay).
function pack(radii, ax, ay, gap) {
    const P = [];
    const near = (x, y) => (x / ax) ** 2 + (y / ay) ** 2;
    const free = (x, y, r) => P.every((p) => Math.hypot(p.x - x, p.y - y) >= p.r + r + gap - 1e-6);
    for (const r of radii) {
        if (!P.length) {
            P.push({ x: 0, y: 0, r });
            continue;
        }
        let best = null;
        const consider = (x, y) => {
            if (!free(x, y, r)) return;
            const d = near(x, y);
            if (!best || d < best.d) best = { x, y, d };
        };
        // Around each placed bubble, on its own: a few directions.
        for (const p of P) {
            for (let k = 0; k < 12; k++) {
                const a = (k / 12) * Math.PI * 2;
                consider(p.x + Math.cos(a) * (p.r + r + gap), p.y + Math.sin(a) * (p.r + r + gap));
            }
        }
        // Touching two placed bubbles at once: the tight spots.
        for (let i = 0; i < P.length; i++) {
            for (let j = i + 1; j < P.length; j++) {
                const A = P[i];
                const B = P[j];
                const da = A.r + r + gap;
                const db = B.r + r + gap;
                const dx = B.x - A.x;
                const dy = B.y - A.y;
                const d = Math.hypot(dx, dy);
                if (d > da + db || d < Math.abs(da - db) || d === 0) continue;
                const a = (da * da - db * db + d * d) / (2 * d);
                const h = Math.sqrt(Math.max(0, da * da - a * a));
                const mx = A.x + (a * dx) / d;
                const my = A.y + (a * dy) / d;
                consider(mx + (h * dy) / d, my - (h * dx) / d);
                consider(mx - (h * dy) / d, my + (h * dx) / d);
            }
        }
        P.push({ x: best.x, y: best.y, r });
    }
    return P;
}

let mosaic = null;

function startMosaic({ since = 0 } = {}) {
    const box = document.querySelector('[data-bubbles]');
    const raw = document.querySelector('[data-mosaic-data]');
    if (!box || !raw) return;
    const data = JSON.parse(raw.textContent);
    const pill = document.querySelector('[data-whisper]');
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = since || data.start;
    const queue = data.items.filter((it) => data.start + it[0] * 1000 > from);
    const per = data.topics.map(() => 0);
    for (const it of queue) if (it[1] >= 0) per[it[1]]++;
    const T = data.topics.map((t, i) => {
        const el = box.querySelector(`[data-id="${CSS.escape(t.id)}"]`);
        // Before the replay a bubble has the size it had then; it grows with
        // every item to the size it has now.
        const h0 = since ? t.h1 : t.h0;
        return { ...t, el, h0, got: 0, w: calm || !per[i] ? t.h1 : h0 };
    });

    // The title always fits its bubble whole: the biggest size at which it
    // fits in the square inside the circle, found on a hidden copy.
    const probe = document.createElement('div');
    probe.className = 'b-probe';
    probe.setAttribute('aria-hidden', 'true');
    box.append(probe);
    function fit(t, r) {
        const title = t.el.querySelector('.b-title');
        if (!title) return;
        const width = r * 1.5;
        const height = r * 1.32;
        probe.style.width = `${width}px`;
        probe.textContent = title.textContent;
        let lo = 8;
        let hi = Math.min(64, r * 0.5);
        for (let k = 0; k < 9; k++) {
            const mid = (lo + hi) / 2;
            probe.style.fontSize = `${mid}px`;
            if (probe.scrollHeight <= height && probe.scrollWidth <= width + 0.5) lo = mid;
            else hi = mid;
        }
        t.el.style.setProperty('--fs', `${lo.toFixed(1)}px`);
        t.el.style.setProperty('--tw', `${width.toFixed(0)}px`);
    }

    // ─── Physics ──────────────────────────────────────────────────────
    // Each orb has a place, a speed and a size it grows toward. The middle
    // pulls every orb, the big ones harder, so a topic that grows works its
    // way to the centre; orbs that touch push each other apart (the heavier
    // moves less) and bounce a little; the frame's edges hold them in. Once
    // everything has settled the orbs stand still, and move again only when
    // a topic's size changes.
    let W = 0;
    let H = 0;
    let scale = 1;
    // On a phone, the ten most talked about: more would leave the small ones
    // too small to read. The rest stay in the list for those who scroll.
    const narrow = box.clientWidth < 700;
    const live = T.filter((t) => t.el).slice(0, narrow ? 10 : T.length);
    for (const t of T) if (t.el && !live.includes(t)) t.el.classList.add('spare');

    // The size every bubble should have: areas as heat, filling about half
    // the frame, so there is room to move.
    function targets() {
        W = box.clientWidth;
        H = box.clientHeight;
        if (!W || !H) return;
        const sum = live.reduce((a, t) => a + Math.max(t.w, 0.15), 0) || 1;
        scale = Math.sqrt(((W < 700 ? 0.56 : 0.5) * W * H) / (Math.PI * sum));
        for (const t of live) {
            const rT = Math.sqrt(Math.max(t.w, 0.15)) * scale;
            // A new size on the element (and a new fit of the title) only
            // when it changed by more than a little; the drawing scales.
            if (!t.rT || Math.abs(rT - t.rT) / t.rT > 0.03) {
                t.rT = rT;
                t.el.style.width = t.el.style.height = `${(2 * rT).toFixed(1)}px`;
                fit(t, rT);
            }
            t.goal = rT;
        }
    }

    // Where they start: packed, the biggest in the middle.
    function place() {
        targets();
        if (!W || !H) return;
        const list = [...live].sort((a, b) => b.w - a.w || a.id.localeCompare(b.id));
        const P = pack(
            list.map((t) => t.goal),
            W,
            H,
            4,
        );
        const minX = Math.min(...P.map((p) => p.x - p.r));
        const maxX = Math.max(...P.map((p) => p.x + p.r));
        const minY = Math.min(...P.map((p) => p.y - p.r));
        const maxY = Math.max(...P.map((p) => p.y + p.r));
        const k = Math.min(1, (W - 20) / (maxX - minX), (H - 20) / (maxY - minY));
        list.forEach((t, i) => {
            t.x = W / 2 + (P[i].x - (minX + maxX) / 2) * k;
            t.y = H / 2 + (P[i].y - (minY + maxY) / 2) * k;
            t.vx = 0;
            t.vy = 0;
            t.r = t.goal * k;
        });
        // Settle before the first frame, so the page opens at rest.
        for (let n = 0; n < 300; n++) stepPhysics(16.7);
    }

    function stepPhysics(dt) {
        const f = Math.min(2.5, dt / 16.7);
        const cx = W / 2;
        const cy = H / 2;
        const rMax = Math.max(...live.map((t) => t.goal));
        for (const t of live) {
            // Grow (or shrink) toward the size it should have, softly.
            t.r += (t.goal - t.r) * Math.min(1, 0.06 * f);
            // The pull of the middle: stronger for the bigger.
            const pull = 0.0011 * (0.25 + (t.goal / rMax) ** 2);
            t.vx += (cx - t.x) * pull * f;
            t.vy += (cy - t.y) * pull * f * (W / H);
        }
        // Touching bubbles push apart and bounce.
        for (let pass = 0; pass < 3; pass++) {
            for (let i = 0; i < live.length; i++) {
                const a = live[i];
                for (let j = i + 1; j < live.length; j++) {
                    const b = live[j];
                    const dx = b.x - a.x;
                    const dy = b.y - a.y;
                    const d = Math.hypot(dx, dy) || 0.01;
                    const min = a.r + b.r + 5;
                    if (d >= min) continue;
                    const nx = dx / d;
                    const ny = dy / d;
                    const ma = a.r * a.r;
                    const mb = b.r * b.r;
                    const over = min - d;
                    a.x -= nx * over * (mb / (ma + mb));
                    a.y -= ny * over * (mb / (ma + mb));
                    b.x += nx * over * (ma / (ma + mb));
                    b.y += ny * over * (ma / (ma + mb));
                    // The bump: they trade some speed along the line between them.
                    const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
                    if (rel < 0) {
                        const imp = (-(1 + 0.35) * rel) / (1 / ma + 1 / mb);
                        a.vx -= (imp / ma) * nx;
                        a.vy -= (imp / ma) * ny;
                        b.vx += (imp / mb) * nx;
                        b.vy += (imp / mb) * ny;
                    }
                }
            }
        }
        for (const t of live) {
            t.vx *= 0.92 ** f;
            t.vy *= 0.92 ** f;
            t.x += t.vx * f;
            t.y += t.vy * f;
            // The frame holds them: a soft bounce off its edges.
            const m = 6;
            if (t.x - t.r < m) {
                t.x = m + t.r;
                t.vx = Math.abs(t.vx) * 0.4;
            }
            if (t.x + t.r > W - m) {
                t.x = W - m - t.r;
                t.vx = -Math.abs(t.vx) * 0.4;
            }
            if (t.y - t.r < m) {
                t.y = m + t.r;
                t.vy = Math.abs(t.vy) * 0.4;
            }
            if (t.y + t.r > H - m) {
                t.y = H - m - t.r;
                t.vy = -Math.abs(t.vy) * 0.4;
            }
        }
    }

    function draw() {
        for (const t of live) {
            const k = t.r / t.rT;
            t.el.style.transform = `translate(${(t.x - t.rT).toFixed(1)}px, ${(t.y - t.rT).toFixed(1)}px) scale(${k.toFixed(4)})`;
        }
    }

    let raf = 0;
    let last = 0;
    let visible = true;
    function frame(time) {
        raf = 0;
        const dt = last ? Math.min(64, time - last) : 16.7;
        last = time;
        stepPhysics(dt);
        draw();
        // At rest once nothing moves and every orb has its size: the loop
        // stops until a size changes again.
        const moving = live.some((t) => Math.abs(t.vx) + Math.abs(t.vy) > 0.03 || Math.abs(t.goal - t.r) > 0.3);
        if (moving && visible && !document.hidden) raf = requestAnimationFrame(frame);
    }
    const run = () => {
        if (!raf && visible && !document.hidden && !calm) {
            last = 0;
            raf = requestAnimationFrame(frame);
        }
    };
    function layout() {
        targets();
        if (calm) {
            // Without motion: settle at once, then stand still.
            for (let n = 0; n < 240; n++) stepPhysics(16.7);
            draw();
        } else run();
    }

    function say(it) {
        if (!pill) return;
        const [icon, name] = data.outlets[it[2]];
        const t = T[it[1]];
        const about = it[1] >= 0 ? (t?.el?.querySelector('.b-title')?.textContent ?? '') : (data.others?.[it[3]] ?? '');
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
        span.textContent = ` → ${about}`;
        const time = document.createElement('time');
        time.textContent = fmtHM.format(data.start + it[0] * 1000);
        pill.append(b, span, time);
        pill.hidden = false;
        pill.classList.remove('off');
    }

    // A new item rises from the bottom of the frame as its outlet's icon and
    // flies into its topic's bubble, which then grows; an item of a topic
    // with no bubble rises through the sky and is gone.
    function fly(it, done) {
        const [icon] = data.outlets[it[2]];
        const dot = document.createElement('span');
        dot.className = 'flyer';
        dot.setAttribute('aria-hidden', 'true');
        if (icon) dot.style.backgroundImage = `url(/icons/${icon}.png)`;
        const x0 = W * (0.15 + Math.random() * 0.7);
        dot.style.left = `${x0}px`;
        dot.style.top = `${H}px`;
        box.append(dot);
        const t = it[1] >= 0 ? T[it[1]] : null;
        let frames;
        let duration;
        if (t?.el && t.x !== undefined) {
            // Toward where its bubble is now (it keeps drifting a little).
            const tx = t.x - x0;
            const ty = t.y - H;
            frames = [
                { transform: 'translate(-50%, 0) scale(0.6)', opacity: 0 },
                { transform: 'translate(-50%, -30px) scale(1)', opacity: 1, offset: 0.15 },
                {
                    transform: `translate(calc(-50% + ${tx * 0.35}px), ${ty * 0.55}px) scale(1)`,
                    opacity: 1,
                    offset: 0.55,
                },
                { transform: `translate(calc(-50% + ${tx}px), ${ty}px) scale(0.3)`, opacity: 0.2 },
            ];
            duration = 1300;
        } else {
            const drift = (Math.random() - 0.5) * 160;
            frames = [
                { transform: 'translate(-50%, 0) scale(0.6)', opacity: 0 },
                { transform: 'translate(-50%, -40px) scale(1)', opacity: 1, offset: 0.12 },
                { transform: `translate(calc(-50% + ${drift}px), ${-H - 40}px) scale(0.85)`, opacity: 0 },
            ];
            duration = 3200;
        }
        const anim = dot.animate(frames, { duration, easing: 'cubic-bezier(.45,0,.25,1)', fill: 'forwards' });
        anim.onfinish = () => {
            dot.remove();
            done?.();
        };
    }

    function arrive(it) {
        say(it);
        if (it[1] < 0) {
            fly(it);
            return;
        }
        const t = T[it[1]];
        if (!t.el || !live.includes(t)) {
            fly([it[0], -1, it[2]]);
            return;
        }
        fly(it, () => {
            t.got++;
            t.w = t.h0 + (t.h1 - t.h0) * (t.got / per[it[1]]);
            t.el.classList.remove('hit');
            void t.el.offsetWidth;
            t.el.classList.add('hit');
            layout();
        });
    }

    box.classList.add('on');
    place();
    layout();
    // A new frame size: the sizes follow, the places are kept in proportion.
    let lastW = W;
    let lastH = H;
    const ro = new ResizeObserver(() => {
        const ow = lastW;
        const oh = lastH;
        targets();
        if (ow && oh && (W !== ow || H !== oh)) {
            for (const t of live) {
                t.x *= W / ow;
                t.y *= H / oh;
            }
        }
        lastW = W;
        lastH = H;
        layout();
    });
    ro.observe(box);
    const io = new IntersectionObserver(([e]) => {
        visible = e.isIntersecting;
        run();
    });
    io.observe(box);
    const onShow = () => run();
    document.addEventListener('visibilitychange', onShow);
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
            cancelAnimationFrame(raf);
            ro.disconnect();
            io.disconnect();
            document.removeEventListener('visibilitychange', onShow);
            probe.remove();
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
