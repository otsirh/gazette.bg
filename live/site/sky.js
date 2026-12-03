// The sky of the news. Every topic is a glowing ball: the more outlets write
// about it, the bigger and hotter it is (violet when it is barely talked
// about, through magenta and orange, to white-gold when everyone is on it).
// Every item is its outlet's icon flying into its ball.
//
// On a first visit the last 24 hours play back in REPLAY_MS, so the reader
// sees topics being born and catching fire; the slider goes to any moment of
// the day. After that the sky is live: the balls beat as fast as items come
// in, and what arrives while the page is open flies in.

const REPLAY_MS = 18000;
const FLY_MS = [900, 1500];
const TZ = 'Europe/Sofia';

const fmtClock = new Intl.DateTimeFormat('bg-BG', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

const tempOf = (h) => Math.max(1, Math.min(99, Math.round((Math.log1p(h) / Math.log1p(40)) * 100)));

// The ember scale, from barely warm to white-hot.
const STOPS = [
    [0, [88, 80, 140]],
    [30, [124, 58, 237]],
    [50, [219, 39, 119]],
    [68, [249, 115, 22]],
    [84, [250, 204, 21]],
    [100, [255, 247, 214]],
];
function emberOf(t) {
    for (let k = 1; k < STOPS.length; k++) {
        if (t <= STOPS[k][0]) {
            const [t0, c0] = STOPS[k - 1];
            const [t1, c1] = STOPS[k];
            const f = (t - t0) / (t1 - t0);
            return c0.map((v, i) => Math.round(v + (c1[i] - v) * f));
        }
    }
    return STOPS.at(-1)[1];
}
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

function whenLabel(ms) {
    const k = dayKey.format(ms);
    const now = Date.now();
    const day = k === dayKey.format(now) ? 'Днес' : k === dayKey.format(now - 86400000) ? 'Вчера' : '';
    return `${day} ${fmtClock.format(ms)}`.trim();
}

// Words that fit a width, at most `lines` lines, the last one cut with „…“.
function wrap(ctx, text, width, lines) {
    const words = text.split(/\s+/);
    const out = [];
    let line = '';
    for (let i = 0; i < words.length; i++) {
        const next = line ? `${line} ${words[i]}` : words[i];
        if (ctx.measureText(next).width <= width || !line) {
            line = next;
            continue;
        }
        out.push(line);
        line = words[i];
        if (out.length === lines) {
            line = '';
            break;
        }
    }
    if (line && out.length < lines) out.push(line);
    const used = out.join(' ').split(/\s+/).length;
    if (used < words.length && out.length) {
        let last = out.at(-1);
        // Drop whole words while there are several; a lone word is cut
        // short instead, so the line never ends up as a bare „…“.
        while (last && ctx.measureText(`${last}…`).width > width) {
            last = /\s/.test(last) ? last.replace(/\s*\S+$/, '') : last.slice(0, -1);
        }
        out[out.length - 1] = `${last}…`;
    }
    return out;
}

export function initSky(root, { replay = false, since = 0 } = {}) {
    const data = JSON.parse(root.querySelector('[data-sky-data]').textContent);
    const stage = root.querySelector('[data-sky-stage]');
    const canvas = stage.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const tip = root.querySelector('[data-sky-tip]');
    const clockEl = root.querySelector('[data-sky-clock]');
    const nowEl = root.querySelector('[data-sky-now]');
    const range = root.querySelector('[data-sky-range]');
    const played = root.querySelector('[data-sky-played]');
    const playBtn = root.querySelector('[data-sky-play]');
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

    const { start, now: end, step } = data;
    const icons = data.outlets.map(([icon, name]) => {
        let img = null;
        if (icon) {
            img = new Image();
            img.src = `/icons/${icon}.png`;
        }
        return { img, name };
    });
    const sumMax = Math.max(1e-6, ...data.topics[0].heat.map((_, k) => data.topics.reduce((a, t) => a + t.heat[k], 0)));

    let W = 0;
    let H = 0;
    let scale = 1;
    const topics = data.topics.map((t, i) => ({ ...t, i, x: 0, y: 0, vx: 0, vy: 0, r: 0, flash: 0, phase: i * 1.7 }));
    // The words above the sky (the heading, the sentence, the note) overlap
    // the stage; the balls keep clear of them, so the words stay readable.
    let keepOut = [];
    function measureKeepOut() {
        const s = stage.getBoundingClientRect();
        keepOut = [...root.querySelectorAll('.sky-head > *')]
            .map((el) => el.getBoundingClientRect())
            .filter((b) => b.width && b.height && b.bottom > s.top)
            .map((b) => ({ l: b.left - s.left, t: b.top - s.top, r: b.right - s.left, b: b.bottom - s.top }));
    }

    function layout() {
        const dpr = Math.min(2, devicePixelRatio || 1);
        W = stage.clientWidth;
        H = stage.clientHeight;
        if (!W || !H) return;
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        measureKeepOut();
        const fill = W < 600 ? 0.42 : 0.34;
        scale = Math.sqrt((fill * W * H) / (Math.PI * sumMax));
        topics.forEach((t, i) => {
            if (t.x) return;
            const a = i * 2.39996;
            const d = Math.sqrt(i) * Math.min(W, H) * 0.13;
            t.x = (W > 900 ? W * 0.6 : W / 2) + Math.cos(a) * d * (W > H ? 1.4 : 1);
            t.y = H / 2 + Math.sin(a) * d;
        });
    }

    const heatAt = (t, ms) => {
        const k = Math.max(0, Math.min(t.heat.length - 1, (ms - start) / step));
        const k0 = Math.floor(k);
        const k1 = Math.min(t.heat.length - 1, k0 + 1);
        return t.heat[k0] + (t.heat[k1] - t.heat[k0]) * (k - k0);
    };

    // The clock of the sky: the moment of the day it shows.
    let t = replay ? start : end;
    let playing = false;
    let next = 0; // the next item to emit while playing
    const particles = [];

    function seek(ms) {
        t = ms;
        next = data.items.findIndex((it) => start + it[0] * 1000 > t);
        if (next < 0) next = data.items.length;
    }
    seek(t);

    function emit(item, delay = 0) {
        const topic = topics[item[1]];
        const edge = Math.floor(Math.random() * 4);
        const along = Math.random();
        const sx = edge === 0 ? along * W : edge === 1 ? W + 20 : edge === 2 ? along * W : -20;
        const sy = edge === 0 ? -20 : edge === 1 ? along * H : edge === 2 ? H + 20 : along * H;
        particles.push({
            item,
            topic,
            sx,
            sy,
            bend: (Math.random() - 0.5) * 0.8,
            born: performance.now() + delay,
            dur: FLY_MS[0] + Math.random() * (FLY_MS[1] - FLY_MS[0]),
        });
    }

    function showNow(item) {
        if (!nowEl) return;
        const o = icons[item[2]];
        const topic = topics[item[1]];
        nowEl.textContent = '';
        const b = document.createElement('b');
        b.textContent = o.name;
        const span = document.createElement('span');
        span.textContent = ` → ${topic.title}`;
        const time = document.createElement('time');
        time.textContent = ` · ${fmtClock.format(start + item[0] * 1000)}`;
        nowEl.append(b, span, time);
    }

    let lastUi = 0;
    function ui(force = false) {
        const n = performance.now();
        if (!force && n - lastUi < 120) return;
        lastUi = n;
        const f = (t - start) / (end - start);
        if (range && document.activeElement !== range) range.value = String(Math.round(f * 1000));
        if (played) played.style.width = `${(f * 100).toFixed(2)}%`;
        const live = t >= end && !playing;
        root.classList.toggle('is-live', live);
        root.classList.toggle('is-playing', playing);
        if (clockEl) clockEl.textContent = live ? 'Сега' : whenLabel(t);
        if (playBtn) playBtn.setAttribute('aria-label', playing ? 'Спри' : 'Пусни деня отначало');
    }

    // ─── Physics: each ball is pulled to the middle, and pushed from the others.
    function physics(dt) {
        if (!W || !H) return;
        const k = Math.min(2, dt / 16);
        const cx = W > 900 ? W * 0.6 : W / 2;
        const cy = H / 2;
        for (const a of topics) {
            const target = Math.sqrt(Math.max(0, heatAt(a, t))) * scale;
            a.r += (target - a.r) * Math.min(1, 0.12 * k);
            a.vx += (cx - a.x) * 0.0016 * k * (H / W);
            a.vy += (cy - a.y) * 0.0016 * k;
        }
        for (let pass = 0; pass < 2; pass++) {
            for (let i = 0; i < topics.length; i++) {
                const a = topics[i];
                if (a.r < 1) continue;
                for (let j = i + 1; j < topics.length; j++) {
                    const b = topics[j];
                    if (b.r < 1) continue;
                    const dx = b.x - a.x;
                    const dy = b.y - a.y;
                    const d = Math.hypot(dx, dy) || 0.01;
                    const min = a.r + b.r + 6;
                    if (d < min) {
                        const push = ((min - d) / d) * 0.5;
                        const wa = b.r / (a.r + b.r);
                        a.x -= dx * push * wa;
                        a.y -= dy * push * wa;
                        b.x += dx * push * (1 - wa);
                        b.y += dy * push * (1 - wa);
                    }
                }
            }
        }
        // Out of the words: a ball that touches a block of text is pushed off
        // its nearest side.
        const pad = 14;
        for (const a of topics) {
            if (a.r < 1) continue;
            for (const k of keepOut) {
                const qx = Math.max(k.l, Math.min(k.r, a.x));
                const qy = Math.max(k.t, Math.min(k.b, a.y));
                const dx = a.x - qx;
                const dy = a.y - qy;
                const d = Math.hypot(dx, dy);
                const min = a.r + pad;
                if (d >= min) continue;
                if (d > 0.01) {
                    a.x += (dx / d) * (min - d);
                    a.y += (dy / d) * (min - d);
                } else {
                    // The centre is inside the block: out by the shortest way.
                    const out = [
                        [k.r + min - a.x, 1, 0],
                        [a.y - (k.t - min), 0, -1],
                        [k.b + min - a.y, 0, 1],
                        [a.x - (k.l - min), -1, 0],
                    ].sort((p, q) => p[0] - q[0])[0];
                    a.x += out[1] * out[0];
                    a.y += out[2] * out[0];
                }
            }
        }
        for (const a of topics) {
            a.vx *= 0.86;
            a.vy *= 0.86;
            a.x += a.vx * k;
            a.y += a.vy * k;
            const m = a.r + 4;
            a.x = Math.max(m, Math.min(W - m, a.x));
            a.y = Math.max(m, Math.min(H - m, a.y));
            a.flash = Math.max(0, a.flash - dt / 700);
        }
    }

    // ─── Drawing.
    function drawBall(a, time) {
        if (a.r < 2) return;
        const temp = tempOf(heatAt(a, t));
        const c = emberOf(temp);
        // Live, a ball beats as fast as items came in over the last hour.
        const live = t >= end && !playing;
        const rate = live ? 0.6 + Math.min(4, a.hour / 4) : 0;
        const beat = live && !calm ? 1 + 0.035 * Math.sin(a.phase + (time / 1000) * rate * Math.PI) : 1;
        const r = a.r * beat * (1 + a.flash * 0.08);
        // Glow.
        ctx.globalCompositeOperation = 'lighter';
        const g = ctx.createRadialGradient(a.x, a.y, r * 0.6, a.x, a.y, r * 2.1);
        g.addColorStop(0, rgba(c, 0.2 + a.flash * 0.25));
        g.addColorStop(1, rgba(c, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(a.x, a.y, r * 2.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
        // Body: a hot core, a deep rim.
        const body = ctx.createRadialGradient(a.x - r * 0.35, a.y - r * 0.4, r * 0.05, a.x, a.y, r);
        const core = c.map((v) => Math.min(255, v + 70));
        body.addColorStop(0, rgba(core, 1));
        body.addColorStop(0.55, rgba(c, 0.95));
        body.addColorStop(
            1,
            rgba(
                c.map((v) => v * 0.45),
                0.95,
            ),
        );
        ctx.fillStyle = body;
        ctx.beginPath();
        ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
        ctx.fill();
        // A ring when something just flew in.
        if (a.flash > 0) {
            ctx.strokeStyle = rgba(core, a.flash * 0.8);
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(a.x, a.y, r * (1 + (1 - a.flash) * 0.5), 0, Math.PI * 2);
            ctx.stroke();
        }
        // Words: the topic, and how many outlets write about it now. They are
        // set by the ball's size, not by its beat, so they hold still.
        const base = a.r;
        if (base < 34) return;
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.6)';
        ctx.shadowBlur = 10;
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const size = Math.round(Math.max(10, Math.min(19, base * 0.15)) * 2) / 2;
        const lh = size * 1.18;
        // The body font: narrower than the display one, so more of the
        // title fits a ball before it is cut.
        ctx.font = `750 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
        const fitted = wrap(ctx, a.title, base * 1.6, base > 100 ? 4 : base > 52 ? 3 : 2);
        const showCount = live && base > 46;
        const small = Math.max(10.5, size * 0.72);
        const blockH = fitted.length * lh + (showCount ? small * 1.6 : 0);
        let y = a.y - blockH / 2 + lh / 2;
        for (const line of fitted) {
            ctx.fillText(line, a.x, y);
            y += lh;
        }
        if (showCount) {
            ctx.font = `650 ${small}px system-ui, -apple-system, "Segoe UI", sans-serif`;
            ctx.fillStyle = 'rgba(255,255,255,0.85)';
            ctx.fillText(a.outlets === 1 ? '1 медия' : `${a.outlets} медии`, a.x, y + small * 0.35);
        }
        ctx.restore();
    }

    const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);

    function drawParticles(time) {
        for (let i = particles.length - 1; i >= 0; i--) {
            const p = particles[i];
            const f = (time - p.born) / p.dur;
            if (f < 0) continue;
            if (f >= 1) {
                p.topic.flash = 1;
                particles.splice(i, 1);
                continue;
            }
            const e = ease(f);
            const tx = p.topic.x;
            const ty = p.topic.y;
            const mx = (p.sx + tx) / 2 + (ty - p.sy) * p.bend;
            const my = (p.sy + ty) / 2 - (tx - p.sx) * p.bend;
            const u = 1 - e;
            const x = u * u * p.sx + 2 * u * e * mx + e * e * tx;
            const y = u * u * p.sy + 2 * u * e * my + e * e * ty;
            const c = emberOf(tempOf(heatAt(p.topic, t)));
            const size = 18 * (1 - Math.max(0, f - 0.8) * 4);
            // Trail.
            const e2 = ease(Math.max(0, f - 0.08));
            const u2 = 1 - e2;
            const x2 = u2 * u2 * p.sx + 2 * u2 * e2 * mx + e2 * e2 * tx;
            const y2 = u2 * u2 * p.sy + 2 * u2 * e2 * my + e2 * e2 * ty;
            const grad = ctx.createLinearGradient(x2, y2, x, y);
            grad.addColorStop(0, rgba(c, 0));
            grad.addColorStop(1, rgba(c, 0.7));
            ctx.strokeStyle = grad;
            ctx.lineWidth = 3;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(x2, y2);
            ctx.lineTo(x, y);
            ctx.stroke();
            const img = icons[p.item[2]].img;
            ctx.save();
            ctx.beginPath();
            ctx.arc(x, y, size / 2 + 2, 0, Math.PI * 2);
            ctx.fillStyle = rgba(c, 1);
            ctx.fill();
            ctx.beginPath();
            ctx.arc(x, y, size / 2, 0, Math.PI * 2);
            ctx.clip();
            if (img?.complete && img.naturalWidth) ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
            else {
                ctx.fillStyle = '#fff';
                ctx.fill();
            }
            ctx.restore();
        }
    }

    // ─── The loop.
    let raf = 0;
    let prev = performance.now();
    let visible = true;
    function frame(time) {
        raf = 0;
        const dt = Math.min(64, time - prev);
        prev = time;
        if (playing) {
            t = Math.min(end, t + (dt * (end - start)) / REPLAY_MS);
            while (next < data.items.length && start + data.items[next][0] * 1000 <= t) {
                const item = data.items[next++];
                // In a burst, not every icon flies, or the sky turns to sand;
                // every ball still gets its heat.
                if (particles.length < 90) emit(item);
                showNow(item);
            }
            if (t >= end) playing = false;
        }
        physics(dt);
        ctx.clearRect(0, 0, W, H);
        for (const a of topics) drawBall(a, time);
        drawParticles(time);
        ui();
        if (visible) raf = requestAnimationFrame(frame);
    }
    const kick = () => {
        if (!raf && visible) {
            prev = performance.now();
            raf = requestAnimationFrame(frame);
        }
    };

    function play() {
        if (playing) {
            playing = false;
            ui(true);
            return;
        }
        particles.length = 0;
        if (t >= end) seek(start);
        playing = true;
        kick();
    }

    // ─── Hover and tap: which ball is under the finger.
    const hit = (ev) => {
        const b = canvas.getBoundingClientRect();
        const x = ev.clientX - b.left;
        const y = ev.clientY - b.top;
        return topics.find((a) => a.r > 6 && Math.hypot(a.x - x, a.y - y) <= a.r);
    };
    function onMove(ev) {
        const a = hit(ev);
        canvas.style.cursor = a ? 'pointer' : '';
        if (!tip) return;
        if (!a || ev.pointerType === 'touch') {
            tip.hidden = true;
            return;
        }
        tip.href = `/s/${a.id}/`;
        tip.textContent = '';
        const temp = document.createElement('b');
        temp.textContent = a.outlets === 1 ? '1 медия пише' : `${a.outlets} медии пишат`;
        const title = document.createElement('span');
        title.textContent = a.title;
        const more = document.createElement('small');
        more.textContent = a.hour ? `+${a.hour} за последния час · отвори →` : 'отвори темата →';
        tip.append(temp, title, more);
        tip.hidden = false;
        const left = Math.max(8, Math.min(W - 260, a.x + a.r * 0.7));
        tip.style.transform = `translate(${left}px, ${Math.max(8, a.y - a.r * 0.7)}px)`;
    }
    function onClick(ev) {
        const a = hit(ev);
        if (a) location.href = `/s/${a.id}/`;
    }
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', () => {
        if (tip) tip.hidden = true;
    });
    canvas.addEventListener('click', onClick);
    playBtn?.addEventListener('click', play);
    range?.addEventListener('input', () => {
        playing = false;
        particles.length = 0;
        seek(start + (Number(range.value) / 1000) * (end - start));
        ui(true);
        kick();
    });

    const ro = new ResizeObserver(() => {
        layout();
        kick();
    });
    ro.observe(stage);
    // The heading can change height without the stage (a font arrives).
    const head = root.querySelector('.sky-head');
    if (head) ro.observe(head);
    const io = new IntersectionObserver(([e]) => {
        visible = e.isIntersecting;
        kick();
    });
    io.observe(stage);
    // A tab opened in the background draws as soon as it is shown.
    const onShow = () => {
        if (!document.hidden) kick();
    };
    document.addEventListener('visibilitychange', onShow);

    // The stage is shown only now, so it has a size to lay out.
    root.classList.add('ready');
    layout();
    // Settle the balls before the first frame, so nothing jumps.
    const tSaved = t;
    t = replay ? start : end;
    for (let i = 0; i < 160; i++) physics(16);
    t = tSaved;
    if (replay && !calm) playing = true;
    else if (since && !calm) {
        // Live: what came in since the page was last drawn flies in.
        const fresh = data.items.filter((it) => start + it[0] * 1000 > since).slice(-30);
        for (const [i, it] of fresh.entries()) emit(it, i * 180);
        if (fresh.length) showNow(fresh.at(-1));
    }
    ui(true);
    document.fonts?.load('700 20px Unbounded').then(kick, () => {});
    kick();

    return {
        get now() {
            return end;
        },
        destroy() {
            cancelAnimationFrame(raf);
            raf = 0;
            visible = false;
            ro.disconnect();
            io.disconnect();
            document.removeEventListener('visibilitychange', onShow);
        },
    };
}
