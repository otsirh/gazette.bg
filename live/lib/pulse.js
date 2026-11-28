// The numbers of the day: how much came in, and from whom.
import { outletOf } from '../sources.js';

const HOUR = 3600 * 1000;
export const DAY = 24 * HOUR;

// The last day across every story: how many items, from how many outlets,
// and when the newest came in.
export function dayStats(stories, now) {
    const items = stories.flatMap((s) => s.items).filter((i) => i.at <= now && now - i.at < DAY);
    return {
        items: items.length,
        outlets: new Set(items.map((i) => outletOf(i.source))).size,
        last: items.length ? Math.max(...items.map((i) => i.at)) : 0,
    };
}

// Items per outlet over the last day, most first: [{ outlet, source, count }].
// `source` is one of the outlet's own source ids, for its name and icon.
export function outletCounts(stories, now) {
    const by = new Map();
    for (const s of stories) {
        for (const i of s.items) {
            if (i.at > now || now - i.at >= DAY) continue;
            const o = outletOf(i.source);
            const e = by.get(o) ?? { outlet: o, source: i.source, count: 0 };
            // The outlet's site names it better than its video channel.
            if (e.source.endsWith('-yt') && !i.source.endsWith('-yt')) e.source = i.source;
            e.count++;
            by.set(o, e);
        }
    }
    return [...by.values()].sort((a, b) => b.count - a.count || a.outlet.localeCompare(b.outlet));
}
