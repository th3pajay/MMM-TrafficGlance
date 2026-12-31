"use strict";

const { computePacedIntervalMs, nextUtcMidnight, DAY_MS } = require("./quotaPacing");
const { fetchReading } = require("./tomtomRouting");
const { IncidentFeed } = require("./incidentDetails");

const ROUTE_GAP_MS = 300;
const MIN_INTERVAL_MS = 60000;
const DEFAULT_INTERVAL_MS = 300000;
const AUTH_RETRY_MS = 3600000;
const KEEP_FAILED_MS = 3600000;
const RATE_RETRY_MS = 3000;
const MAX_RATE_RETRY_MS = 15000;
const RATE_BACKOFF_MS = [300000, 900000, 3600000];
const MAX_SLEEP_MS = 600000;
const TREND_SAMPLES = 4;
const EMPTY_SPARKLINE = { points: [], baseline: null, stdDev: null, incidents: [] };

const warn = (...args) => console.warn("[MMM-TrafficGlance]", ...args);
const toMinutes = seconds => Math.round(seconds / 60);

function openTrafficDb(config) {
    const { TrafficStore, routeKey } = require("./trafficStore");
    const legacyKeys = new Map(config.routes.map(r => [r.id, routeKey(r, config.api)]));
    return { store: TrafficStore.open(__dirname + "/traffic.db", { legacyKeys }), routeKey };
}

class PollingCycle {
    constructor({
        notify,
        openHistory = openTrafficDb,
        fetchImpl = (...args) => fetch(...args),
        now = () => Date.now(),
        sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
        setTimer = (fn, ms) => setTimeout(fn, ms),
        clearTimer = id => clearTimeout(id)
    }) {
        Object.assign(this, { _notify: notify, _openHistory: openHistory, _fetch: fetchImpl, _now: now, _sleep: sleep, _setTimer: setTimer, _clearTimer: clearTimer });
        this._feed = new IncidentFeed({ fetchImpl, now, sleep });
        this._config = null;
        this._fingerprint = null;
        this._history = undefined;
        this._recent = new Map();
        this._kept = new Map();
        this._lastUpdate = null;
        this._rateStrikes = 0;
        this._backoffUntil = 0;
        this._timer = null;
        this._running = false;
        this._superseded = false;
        this._stopped = false;
        this._quotaUntil = 0;
        this._prunedAt = 0;
    }

    configure(config) {
        const fingerprint = JSON.stringify(config);
        const changed = fingerprint !== this._fingerprint;
        if (changed) {
            if (this._config && this._config.apiKey !== config.apiKey && this._quotaUntil) this._quotaUntil = 1;
            this._config = config;
            this._fingerprint = fingerprint;
            this._lastUpdate = null;
            this._kept.clear();
            this._rateStrikes = this._backoffUntil = 0;
            this._feed.reset();
        }
        if (this._running) {
            this._superseded ||= changed;
            return;
        }
        if (this._quotaUntil > this._now()) this._notify("QUOTA_EXHAUSTED", { nextResetTime: this._quotaUntil });
        else if (this._lastUpdate) this._notify("TRAFFIC_UPDATE", this._lastUpdate);
        else if (this._backoffUntil > this._now()) this._notify("FETCH_ERROR", { category: "rate" });
        else this._tick();
    }

    stop() {
        this._stopped = true;
        this._clearTimer(this._timer);
        this._history?.store.close();
        this._history = null;
    }

    async _tick() {
        this._clearTimer(this._timer);
        if (this._quotaUntil > this._now()) {
            this._schedule(this._quotaSleep());
            return;
        }
        if (this._quotaUntil) {
            this._quotaUntil = 0;
            this._notify("QUOTA_RESTORED", {});
        }
        this._running = true;
        this._superseded = false;
        let delay = DEFAULT_INTERVAL_MS;
        try {
            delay = await this._poll(this._config);
        } catch (e) {
            warn("polling failed:", e.message);
        }
        this._running = false;
        this._schedule(this._superseded ? 0 : delay);
    }

    _schedule(ms) {
        if (this._stopped) return;
        this._timer = this._setTimer(() => this._tick(), ms);
    }

    _quotaSleep() {
        return Math.min(MAX_SLEEP_MS, this._quotaUntil - this._now());
    }

    _fail(category) {
        this._lastUpdate = null;
        this._notify("FETCH_ERROR", { category });
    }

    async _poll(config) {
        if (!config.routes.length) {
            this._fail("config");
            return this._interval(config);
        }
        this._ensureHistory(config);
        this._prune(config);

        const { readings, halt } = await this._readRoutes(config);
        const detailed = halt || this._stopped ? readings : await this._feed.apply(readings, config, this._history?.store);
        if (this._stopped) return 0;
        for (const r of detailed) this._withStore(s => s.record(this._keyOf(r.route, config), r.travelSeconds, r.incidents, r.at));

        if (this._superseded) return 0;
        if (detailed.length) {
            this._rateStrikes = this._backoffUntil = 0;
            this._publish(detailed, config);
        }
        if (halt) return this._halt(halt, config, detailed.length > 0);
        if (!detailed.length) this._fail("network");
        return this._interval(config);
    }

    _publish(readings, config) {
        const now = this._now();
        const fresh = new Set(readings.map(r => r.route));
        for (const r of readings) this._kept.set(r.route, this._report(r, config));
        const routes = config.routes
            .filter(route => now - this._kept.get(route)?.updatedAt <= KEEP_FAILED_MS)
            .map(route => ({ ...this._kept.get(route), stale: !fresh.has(route) }));
        this._lastUpdate = { updatedAt: now, routes };
        this._notify("TRAFFIC_UPDATE", this._lastUpdate);
    }

    async _readRoutes(config) {
        const readings = [];
        let retried = false;
        for (const [i, route] of config.routes.entries()) {
            if (i > 0) await this._sleep(ROUTE_GAP_MS);
            if (this._stopped || this._superseded) break;
            try {
                let reading;
                try {
                    reading = await this._read(route, config);
                } catch (e) {
                    const wait = e.retryAfterMs || RATE_RETRY_MS;
                    if (e.kind !== "rate" || retried || wait > MAX_RATE_RETRY_MS) throw e;
                    retried = true;
                    await this._sleep(wait);
                    if (this._stopped || this._superseded) break;
                    reading = await this._read(route, config);
                }
                if (reading) readings.push({ ...reading, route, at: this._seconds() });
                else warn(`no route found for "${route.id ?? route.name}"`);
            } catch (e) {
                if (e.kind) return { readings, halt: e };
                warn(`fetch failed for route "${route.id ?? route.name}":`, e.message);
            }
        }
        return { readings, halt: null };
    }

    _read(route, config) {
        this._withStore(s => s.recordCall(this._seconds()));
        return fetchReading(route, config, this._fetch);
    }

    _halt({ kind, retryAfterMs = 0 }, config, published) {
        if (kind === "auth") {
            warn("API key rejected, retrying in one hour");
            this._fail("auth");
            return AUTH_RETRY_MS;
        }
        if (kind === "rate" && this._rateStrikes < RATE_BACKOFF_MS.length) {
            const delay = Math.max(RATE_BACKOFF_MS[this._rateStrikes++], Math.min(retryAfterMs, DAY_MS), this._interval(config));
            warn(`rate limited, retrying in ${Math.round(delay / 60000)} minutes`);
            this._backoffUntil = this._now() + delay;
            if (!published) this._fail("rate");
            return delay;
        }
        this._rateStrikes = this._backoffUntil = 0;
        warn("quota exhausted");
        this._quotaUntil = nextUtcMidnight(this._now());
        this._lastUpdate = null;
        this._notify("QUOTA_EXHAUSTED", { nextResetTime: this._quotaUntil });
        return this._quotaSleep();
    }

    _interval(config) {
        const ms = this._pacedInterval(config);
        return Number.isFinite(ms) ? Math.min(DAY_MS, ms) : DEFAULT_INTERVAL_MS;
    }

    _pacedInterval(config) {
        const configured = Math.max(MIN_INTERVAL_MS, Number(config.updateInterval) || DEFAULT_INTERVAL_MS);
        const { adaptivePacing, monthlyQuota } = config.api;
        const now = this._now();
        const callsThisMonth = this._withStore(s => s.callsThisMonth(now), null);
        if (callsThisMonth === null || adaptivePacing === false || !monthlyQuota || !config.routes.length) return configured;
        return Math.round(computePacedIntervalMs({
            quota: monthlyQuota, callsThisMonth, routesCount: config.routes.length, now, configuredIntervalMs: configured
        }));
    }

    _seconds() {
        return Math.floor(this._now() / 1000);
    }

    _ensureHistory(config) {
        if (this._history !== undefined) return;
        try {
            this._history = this._openHistory(config);
        } catch (e) {
            this._history = null;
            warn("history disabled, traffic.db unavailable:", e.message);
        }
    }

    _withStore(fn, fallback) {
        if (!this._history) return fallback;
        try {
            return fn(this._history.store);
        } catch (e) {
            warn("traffic.db error:", e.message);
            return fallback;
        }
    }

    _prune(config) {
        if (this._now() - this._prunedAt <= DAY_MS) return;
        this._prunedAt = this._now();
        this._withStore(s => s.prune({ lookbackHours: config.sparkline.lookbackHours, now: this._seconds() }));
    }

    _keyOf(route, config) {
        return this._history ? this._history.routeKey(route, config.api) : route.id;
    }

    _report(r, config) {
        const key = this._keyOf(r.route, config);
        const live = toMinutes(r.travelSeconds);
        const usual = this._usual(key, r);
        return {
            id: r.id, name: r.name,
            updatedAt: r.at * 1000,
            currentDuration: live,
            historicalAverage: usual.minutes,
            usualSource: usual.source,
            freeFlowDuration: r.freeFlowSeconds > 0 ? toMinutes(r.freeFlowSeconds) : null,
            distanceKm: r.lengthMeters ? Math.round(r.lengthMeters / 100) / 10 : null,
            arrivalTime: r.arrivalTime,
            delayFactor: r.freeFlowSeconds > 0 ? r.travelSeconds / r.freeFlowSeconds : 1,
            trendDirection: this._trend(key, live),
            incidents: r.incidents,
            polyline: r.polyline,
            sparklineData: this._withStore(s => s.sparkline(key, config.sparkline, this._seconds()), EMPTY_SPARKLINE)
        };
    }

    _usual(key, r) {
        const own = this._withStore(s => s.usualAt(key, r.at), null);
        if (own != null) return { minutes: toMinutes(own), source: "history" };
        if (r.typicalSeconds > 0) return { minutes: toMinutes(r.typicalSeconds), source: "tomtom" };
        return { minutes: null, source: null };
    }

    _trend(key, live) {
        let recent = this._withStore(s => s.recent(key, TREND_SAMPLES).map(toMinutes), null);
        if (!recent) {
            recent = [...(this._recent.get(key) ?? []), live].slice(-TREND_SAMPLES);
            this._recent.set(key, recent);
        }
        const prior = recent.slice(0, -1);
        if (!prior.length) return "stable";
        const diff = live - prior.reduce((a, b) => a + b, 0) / prior.length;
        return diff >= 1 ? "up" : diff <= -1 ? "down" : "stable";
    }
}

module.exports = { PollingCycle };
