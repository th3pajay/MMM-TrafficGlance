(function (root) {
    "use strict";

    const isNode = typeof window === "undefined" && typeof module !== "undefined";
    const INCIDENT_CATEGORIES = (isNode ? require("./incidentCatalog") : root.IncidentCatalog).IDS;
    const MAP_PRESETS = {
        leaflet: { renderer: "leaflet", tileProvider: "osm" },
        "leaflet-fr": { renderer: "leaflet", tileProvider: "osmfr" },
        "leaflet-tomtom": { renderer: "leaflet", tileProvider: "tomtom" },
        svg: { renderer: "svg" }
    };
    const LINE_STYLES = ["curved", "stepped"];
    const PX_RE = /^(\d+(?:\.\d+)?)px$/;
    const WINDOW_RE = /^([01]?\d|2[0-3]):([0-5]\d)-([01]?\d|2[0-3]):([0-5]\d)$/;

    const defaults = () => ({
        apiKey: undefined,
        routes: [],
        updateInterval: 300000,
        maxWidth: null,
        scale: 1,
        thresholds: { warning: 10, critical: 1.25 },
        display: { showDelta: true, showTrend: true, showMap: true, animations: true },
        map: {
            width: "100%", height: "312px", zoom: null, center: null, padding: [20, 20],
            renderer: "leaflet", tileProvider: "osm", zoomControlSize: 26, showScale: true, showIncidentMarkers: true
        },
        api: {
            adaptivePacing: true, monthlyQuota: 20000, timeout: 10000, routeType: "fastest", travelMode: "car",
            traffic: true, avoid: [], incidents: true, incidentCategories: null,
            incidentDetails: false, incidentMonthlyQuota: 2500
        },
        sparkline: {
            enabled: true, width: 192, height: 48, showBaseline: true, showNowIndicator: true, showNowLabel: true,
            maxDataPoints: 50, lookbackHours: 48, showBaselineLabel: true, useZScoreColors: true,
            showXAxisLabels: true, showIncidents: true, lineStyle: "linear"
        }
    });

    const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
    const isNum = v => typeof v === "number" && Number.isFinite(v);

    function deepMerge(target, source) {
        if (!isObj(source)) return target;
        for (const [k, v] of Object.entries(source)) {
            if (isObj(v) && isObj(target[k])) deepMerge(target[k], v);
            else target[k] = Array.isArray(v) ? v.slice() : isObj(v) ? deepMerge({}, v) : v;
        }
        return target;
    }

    function applyLegacy(cfg, raw) {
        if (isNum(raw.updateInterval)) cfg.updateInterval = raw.updateInterval;
        if (typeof raw.maxWidth === "string" || raw.maxWidth === null) cfg.maxWidth = raw.maxWidth;
        for (const key of ["thresholds", "display", "api"]) deepMerge(cfg[key], raw[key]);
        if (isObj(raw.map)) deepMerge(cfg.map, raw.map);
        if (isObj(raw.sparkline)) deepMerge(cfg.sparkline, raw.sparkline);
    }

    function setIncidents(cfg, value) {
        const cats = Array.isArray(value) ? value.filter(c => INCIDENT_CATEGORIES.includes(c)) : null;
        const on = Array.isArray(value) ? cats.length > 0 : value === true;
        cfg.api.incidents = on;
        cfg.api.incidentCategories = on && cats && cats.length < INCIDENT_CATEGORIES.length ? cats : null;
        cfg.map.showIncidentMarkers = on;
        cfg.sparkline.showIncidents = on;
    }

    function px(v, fallback) {
        const m = typeof v === "string" ? PX_RE.exec(v) : null;
        return m ? Math.round(Number(m[1])) : fallback;
    }

    function setMap(cfg, value) {
        cfg.display.showMap = value !== false;
        if (value !== false) Object.assign(cfg.map, MAP_PRESETS[value]);
    }

    function getMap(cfg) {
        if (cfg.display.showMap === false) return false;
        if (cfg.map.renderer === "svg") return "svg";
        return { osmfr: "leaflet-fr", tomtom: "leaflet-tomtom" }[cfg.map.tileProvider] ?? "leaflet";
    }

    function setSparkline(cfg, value) {
        cfg.sparkline.enabled = value !== false;
        if (typeof value === "string") cfg.sparkline.lineStyle = value;
    }

    function getSparkline({ sparkline: s }) {
        return s.enabled === false ? false : LINE_STYLES.includes(s.lineStyle) ? s.lineStyle : true;
    }

    function setQuota(cfg, value) {
        cfg.api.adaptivePacing = value > 0;
        if (value > 0) cfg.api.monthlyQuota = value;
    }

    function getIncidents({ api: a }) {
        return a.incidents ? (Array.isArray(a.incidentCategories) && a.incidentCategories.length ? a.incidentCategories : true) : false;
    }

    const isBool = v => typeof v === "boolean";
    const isPositive = v => isNum(v) && v > 0;
    const opt = (value, label) => ({ value, label });
    const setting = (path, section, label, field, accepts, write, read) => ({ field: { path, section, label, ...field }, path, accepts, write, read });
    const number = (min, max, integer) => ({ type: "number", min, max, ...(integer && { integer }) });
    const boolean = { type: "boolean" };

    const SETTINGS = [
        setting("refreshMinutes", "General", "Refresh interval (minutes)", number(1, 1440), isPositive,
            (c, v) => { c.updateInterval = Math.round(v * 60000); }, c => Math.round((c.updateInterval / 60000) * 100) / 100),
        setting("monthlyQuota", "General", "Monthly API quota (0 = no pacing)", number(0, 1000000, true), isNum,
            setQuota, c => c.api.adaptivePacing === false ? 0 : c.api.monthlyQuota),
        setting("width", "General", "Max width (px, 0 = no limit)", number(0, 3000, true), isNum,
            (c, v) => { c.maxWidth = v > 0 ? v + "px" : null; }, c => px(c.maxWidth, 0)),
        setting("scale", "General", "Scale (1 = 100%)", number(0.5, 3), isPositive,
            (c, v) => { c.scale = Math.min(3, Math.max(0.5, v)); }, c => c.scale),
        setting("map", "Map", "Map", {
            type: "choice",
            options: [opt("leaflet", "Leaflet (OpenStreetMap)"), opt("leaflet-fr", "Leaflet (OpenStreetMap France)"),
                opt("leaflet-tomtom", "Leaflet (TomTom night)"), opt("svg", "SVG (vector)"), opt(false, "Off")]
        }, v => v === false || (typeof v === "string" && Object.hasOwn(MAP_PRESETS, v)), setMap, getMap),
        setting("mapHeight", "Map", "Map height (px)", number(60, 2000, true), isPositive,
            (c, v) => { c.map.height = v + "px"; }, c => px(c.map.height, 312)),
        setting("sparkline", "Display", "Sparkline", {
            type: "choice", options: [opt(true, "Straight"), opt("curved", "Curved"), opt("stepped", "Stepped"), opt(false, "Off")]
        }, v => isBool(v) || v === "linear" || LINE_STYLES.includes(v), setSparkline, getSparkline),
        setting("incidents", "Display", "Incidents (none = off)", { type: "incidents", options: INCIDENT_CATEGORIES },
            v => isBool(v) || Array.isArray(v), setIncidents, getIncidents),
        setting("incidentDetails", "Display", "Accident and cause details (extra API calls)", boolean, isBool,
            (c, v) => { c.api.incidentDetails = v; }, c => c.api.incidentDetails === true),
        setting("showDelta", "Display", "Show delta vs average", boolean, isBool,
            (c, v) => { c.display.showDelta = v; }, c => c.display.showDelta !== false),
        setting("showTrend", "Display", "Show trend arrow", boolean, isBool,
            (c, v) => { c.display.showTrend = v; }, c => c.display.showTrend !== false),
        setting("animations", "Display", "Animations", boolean, isBool,
            (c, v) => { c.display.animations = v; }, c => c.display.animations !== false),
        setting("warnAt", "Display", "Yellow when slower than usual by (%)", number(0, 100), isNum,
            (c, v) => { c.thresholds.warning = v; }, c => c.thresholds.warning),
        setting("criticalAt", "Display", "Red when slower than usual by (%)", number(1, 400), isNum,
            (c, v) => { c.thresholds.critical = 1 + v / 100; }, c => Math.round((c.thresholds.critical - 1) * 100))
    ];
    const SCHEMA = [...SETTINGS.map(s => s.field), { path: "routes", section: "Routes", label: "Routes", type: "routes" }];

    function applySimple(cfg, raw) {
        for (const s of SETTINGS) if (s.accepts(raw[s.path])) s.write(cfg, raw[s.path]);
    }

    function normalize(raw) {
        const src = isObj(raw) ? raw : {};
        const cfg = defaults();
        cfg.apiKey = src.apiKey;
        cfg.routes = Array.isArray(src.routes) ? src.routes : [];
        applyLegacy(cfg, src);
        applySimple(cfg, src);
        deepMerge(cfg, src.advanced);
        return cfg;
    }

    const toSimple = cfg => Object.fromEntries(SETTINGS.map(s => [s.path, s.read(cfg)]));

    function isOverridden(raw, path) {
        if (!isObj(raw.advanced)) return false;
        const { advanced, ...plain } = raw;
        const read = SETTINGS.find(s => s.path === path)?.read ?? (cfg => cfg[path]);
        return JSON.stringify(read(normalize(raw))) !== JSON.stringify(read(normalize(plain)));
    }

    function heroWindows(value) {
        const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
        return list.map(x => String(x).replace(/\s+/g, "")).filter(Boolean);
    }

    function parseWindow(text) {
        const m = WINDOW_RE.exec(text);
        return m ? { from: m[1] * 60 + +m[2], to: m[3] * 60 + +m[4] } : null;
    }

    const api = { normalize, toSimple, isOverridden, heroWindows, parseWindow, SCHEMA, INCIDENT_CATEGORIES };
    root.TrafficGlanceConfig = api;
    if (isNode) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
