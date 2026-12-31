"use strict";

const { positionAlong } = require("./incidentDetails");

const MIN_DELAY_SEC = 30;
const QUOTA_CODES = new Set(["APP_QUOTA_EXCEEDED", "InsufficientFunds"]);

class RoutingError extends Error {
    constructor(kind, retryAfterMs = 0) {
        super(kind);
        this.kind = kind;
        this.retryAfterMs = retryAfterMs;
    }
}

function retryAfterOf(res) {
    const seconds = Number(res.headers?.get("retry-after"));
    return seconds > 0 && isFinite(seconds) ? seconds * 1000 : 0;
}

function requestUrl(route, { apiKey, api }) {
    const params = new URLSearchParams({
        key: apiKey, traffic: api.traffic !== false, departAt: "now",
        routeType: api.routeType ?? "fastest", computeTravelTimeFor: "all",
        routeRepresentation: "polyline", sectionType: "traffic", travelMode: api.travelMode ?? "car"
    });
    for (const value of api.avoid ?? []) params.append("avoid", value);
    const clean = v => String(v).replace(/\s+/g, "");
    return `https://api.tomtom.com/routing/1/calculateRoute/${clean(route.origin)}:${clean(route.destination)}/json?${params}`;
}

function incidentsOf(sections, polyline, api) {
    if (!api.incidents) return [];
    const delayed = (sections ?? []).filter(x => x.sectionType === "TRAFFIC" && x.delayInSeconds > MIN_DELAY_SEC
        && (!api.incidentCategories || api.incidentCategories.includes(x.simpleCategory)));
    if (!delayed.length) return [];
    const positionOf = positionAlong(polyline);
    return delayed.map(x => ({
        startPointIndex: x.startPointIndex, endPointIndex: x.endPointIndex, magnitude: x.magnitudeOfDelay,
        category: x.simpleCategory ?? "OTHER", delaySeconds: x.delayInSeconds,
        position: positionOf(x.startPointIndex, x.endPointIndex)
    }));
}

function parse(json, route, api) {
    const r = json?.routes?.[0];
    if (!r) return null;
    const s = r.summary;
    const polyline = r.legs?.flatMap(leg => leg.points) ?? [];
    return {
        id: route.id, name: route.name,
        travelSeconds: s.travelTimeInSeconds,
        freeFlowSeconds: s.noTrafficTravelTimeInSeconds,
        typicalSeconds: s.historicTrafficTravelTimeInSeconds,
        lengthMeters: s.lengthInMeters,
        arrivalTime: s.arrivalTime ?? null,
        incidents: incidentsOf(r.sections, polyline, api),
        polyline
    };
}

async function fetchReading(route, config, fetchImpl) {
    const res = await fetchImpl(requestUrl(route, config), { signal: AbortSignal.timeout(config.api.timeout ?? 10000) });
    if (res.status === 429 || res.status === 403) {
        const body = await res.json().catch(() => ({}));
        if (QUOTA_CODES.has(body?.detailedError?.code)) throw new RoutingError("quota");
        if (res.status === 429) throw new RoutingError("rate", retryAfterOf(res));
        console.warn(`[MMM-TrafficGlance] unrecognized 403 for route "${route.id ?? route.name}":`, JSON.stringify(body));
        throw new RoutingError("auth");
    }
    if (!res.ok) throw new Error(res.statusText || String(res.status));
    return parse(await res.json(), route, config.api);
}

module.exports = { fetchReading, requestUrl, parse, RoutingError };
