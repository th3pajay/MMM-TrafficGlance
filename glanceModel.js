(function (root) {
    "use strict";

    const isNode = typeof window === "undefined" && typeof module !== "undefined";
    const { heroWindows, parseWindow } = isNode ? require("./configNormalizer") : root.TrafficGlanceConfig;
    const Incidents = isNode ? require("./incidentCatalog") : root.IncidentCatalog;
    const Theme = isNode ? require("./ColorTheme") : root.ColorTheme;

    const TREND_ARROWS = { up: "↑", down: "↓", stable: "→" };
    const AXIS_HEADROOM = 1.04;
    const VISIBLE_CAUSES = 2;
    const ERRORS = {
        auth: { title: "API key rejected", sub: "Check apiKey in config.js. Retrying hourly." },
        config: { title: "No routes configured", sub: "Add a route in config.js." },
        rate: { title: "Too many requests", sub: "TomTom asked to wait. Retrying soon." },
        network: { title: "Traffic data unavailable", sub: "No usable reply from TomTom. Retrying." }
    };

    const clock = date => date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    function inWindow({ from, to }, minute) {
        return from <= to ? minute >= from && minute < to : minute >= from || minute < to;
    }

    function pickHero(routes, configRoutes, now) {
        const d = new Date(now), minute = d.getHours() * 60 + d.getMinutes();
        const heroOf = new Map(configRoutes.map(r => [r.id, r.hero]));
        for (const route of routes) {
            const active = heroWindows(heroOf.get(route.id)).find(text => {
                const w = parseWindow(text);
                return w && inWindow(w, minute);
            });
            if (active) return { id: route.id, why: active.replace("-", "–") };
        }
        const over = r => r.historicalAverage > 0 ? (r.currentDuration - r.historicalAverage) / r.historicalAverage : 0;
        const worst = routes.reduce((a, b) => over(b) > over(a) ? b : a);
        return { id: worst.id, why: over(worst) > 0 ? "most delayed" : "" };
    }

    function deltaText(r, display) {
        if (display.showDelta === false || !r.historicalAverage) return "";
        const d = Math.round(r.currentDuration - r.historicalAverage);
        return d === 0 ? "±0" : (d > 0 ? "+" : "") + d;
    }

    function trendOf(r, display) {
        if (r.stale || display.showTrend === false || !TREND_ARROWS[r.trendDirection]) return null;
        return { direction: r.trendDirection, arrow: TREND_ARROWS[r.trendDirection] };
    }

    function viewRoute(r, config, now) {
        const incidents = config.api.incidents && r.incidents?.length ? [...r.incidents].sort(Incidents.compare) : [];
        return {
            id: r.id,
            name: r.name,
            minutes: r.currentDuration,
            colorClass: Theme.getRouteColorClass(r, config.thresholds),
            delta: deltaText(r, config.display),
            trend: trendOf(r, config.display),
            arrival: clock(r.arrivalTime ? new Date(r.arrivalTime) : new Date(now + r.currentDuration * 60000)),
            asOf: r.stale ? `as of ${clock(new Date(r.updatedAt))}` : "",
            distance: r.distanceKm ? `${r.distanceKm} km` : "",
            usual: r.historicalAverage || null,
            usualLearned: r.usualSource === "history",
            freeFlow: r.freeFlowDuration > 0 ? Math.min(r.freeFlowDuration, r.currentDuration) : null,
            marks: incidents.map(i => ({
                color: Incidents.color(i), glyph: Incidents.glyph(i), position: i.position ?? 0.5, minutes: Incidents.delayMinutes(i)
            })),
            causes: Incidents.group(incidents).map(i => ({ color: Incidents.color(i), glyph: Incidents.glyph(i), label: Incidents.label(i) })),
            sparkline: r.sparklineData
        };
    }

    function stampText({ quotaExhausted, fetchError, updatedAt }, hasData, now) {
        if (quotaExhausted || !hasData || !updatedAt) return "";
        return fetchError
            ? `${fetchError === "auth" ? "bad API key · " : ""}stale ${Math.max(1, Math.round((now - updatedAt) / 60000))}m`
            : `updated ${clock(new Date(updatedAt))}`;
    }

    function noticeOf({ quotaExhausted, fetchError, nextReset }, hasData) {
        if (quotaExhausted) return { title: "API quota reached", sub: `Live times resume ${nextReset ? clock(new Date(nextReset)) : "midnight UTC"}` };
        return fetchError && !hasData ? ERRORS[fetchError] ?? ERRORS.network : null;
    }

    function build(state, config, now = Date.now()) {
        const { routes, quotaExhausted, fetchError } = state;
        const hasData = routes.length > 0;
        const notice = noticeOf(state, hasData);
        const rows = routes.map(r => viewRoute(r, config, now));
        const picked = hasData ? pickHero(routes, config.routes, now) : null;
        const lead = picked && rows.find(r => r.id === picked.id);
        return {
            loading: !hasData && !notice,
            stale: hasData && Boolean(fetchError),
            quota: Boolean(quotaExhausted),
            notice,
            hero: lead ? { ...lead, why: picked.why, hiddenCauses: Math.max(0, lead.causes.length - VISIBLE_CAUSES) } : null,
            rows,
            missing: hasData || notice ? config.routes.filter(c => !routes.some(r => r.id === c.id)).map(c => c.name) : [],
            axisMax: Math.max(1, ...rows.map(r => Math.max(r.minutes, r.usual ?? 0))) * AXIS_HEADROOM,
            stamp: stampText(state, hasData, now)
        };
    }

    const api = { build };
    root.TrafficGlanceModel = api;
    if (isNode) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
