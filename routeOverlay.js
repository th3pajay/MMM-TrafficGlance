(function (root) {
    "use strict";

    const isNode = typeof window === "undefined" && typeof module !== "undefined";
    const Incidents = isNode ? require("./incidentCatalog") : root.IncidentCatalog;
    const Theme = isNode ? require("./ColorTheme") : root.ColorTheme;

    function viewRoute(route, line, config, isHero) {
        const showPins = config.map.showIncidentMarkers !== false;
        const segments = [], pins = [];
        for (const inc of route.incidents ?? []) {
            const part = line.slice(inc.startPointIndex, inc.endPointIndex + 1);
            if (!part.length) continue;
            const color = Incidents.color(inc);
            if (part.length > 1) segments.push({ line: part, color, width: isHero ? 8 : 6, dash: Incidents.dash(inc) });
            if (showPins) pins.push({ at: part[part.length >> 1], color, label: Incidents.label(inc) });
        }
        return {
            isHero,
            colorClass: Theme.getRouteColorClass(route, config.thresholds),
            color: Theme.getRouteColor(route, config.thresholds),
            width: isHero ? 7 : 5,
            casingWidth: isHero ? 12 : 10,
            line, segments, pins,
            badge: { at: line[line.length - 1], name: route.name, minutes: `${route.currentDuration}′` }
        };
    }

    function build(trafficData, config, heroId) {
        const extent = { south: Infinity, west: Infinity, north: -Infinity, east: -Infinity };
        const routes = [], starts = new Map();
        for (const route of trafficData) {
            const line = route.polyline.map(p => [p.latitude, p.longitude]);
            if (!line.length) continue;
            for (const [lat, lon] of line) {
                if (lat < extent.south) extent.south = lat;
                if (lat > extent.north) extent.north = lat;
                if (lon < extent.west) extent.west = lon;
                if (lon > extent.east) extent.east = lon;
            }
            starts.set(line[0].join(","), line[0]);
            routes.push(viewRoute(route, line, config, route.id === heroId));
        }
        return { routes, starts: [...starts.values()], extent: routes.length ? extent : null };
    }

    const api = { build };
    root.RouteOverlay = api;
    if (isNode) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
