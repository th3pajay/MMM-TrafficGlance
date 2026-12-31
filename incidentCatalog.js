(function (root) {
    "use strict";

    const SEVERE_COLOR = "#ff4d6d";
    const SEVERE_MAGNITUDE = 4;

    const row = (id, name, glyph, color, { dash = null, timed = true, generic = false, icons = [] } = {}) =>
        ({ id, name, glyph, color, dash, timed, generic, icons });

    const ROWS = [
        row("ROAD_CLOSURE", "Road closed", "■", "#b57bff", { dash: "2 8", timed: false, icons: [8] }),
        row("ACCIDENT", "Accident", "✖", "#ff3b5c", { icons: [1] }),
        row("LANE_CLOSED", "Lane closed", "▌", "#b57bff", { dash: "2 8", timed: false, icons: [7] }),
        row("BROKEN_DOWN_VEHICLE", "Broken-down vehicle", "◐", "#f5a623", { dash: "10 6", icons: [14] }),
        row("DANGEROUS_CONDITIONS", "Dangerous conditions", "▲", "#4dc3ff", { icons: [3] }),
        row("FLOODING", "Flooding", "▲", "#4dc3ff", { icons: [11] }),
        row("ICE", "Ice", "▲", "#4dc3ff", { icons: [5] }),
        row("FOG", "Fog", "▲", "#4dc3ff", { icons: [2] }),
        row("RAIN", "Rain", "▲", "#4dc3ff", { icons: [4] }),
        row("WIND", "Wind", "▲", "#4dc3ff", { icons: [10] }),
        row("JAM", "Jam", "▼", "#ff6b6b", { generic: true, icons: [6] }),
        row("ROAD_WORK", "Roadworks", "◆", "#f5a623", { dash: "10 6", icons: [9] }),
        row("OTHER", "Delay", "●", "#ff6b6b", { generic: true })
    ];

    const IDS = ROWS.map(r => r.id);
    const BY_ID = new Map(ROWS.map((r, i) => [r.id, { ...r, severity: ROWS.length - 1 - i }]));
    const BY_ICON = new Map(ROWS.flatMap(r => r.icons.map(icon => [icon, r.id])));
    const OTHER = BY_ID.get("OTHER");
    const of = category => BY_ID.get(category) ?? OTHER;

    const severity = category => of(category).severity;
    const isGeneric = category => of(category).generic;
    const fromIcon = icon => BY_ICON.get(icon) ?? OTHER.id;
    const glyph = inc => of(inc.category).glyph;
    const dash = inc => of(inc.category).dash;

    function color(inc) {
        const r = of(inc.category);
        return r.generic && inc.magnitude === SEVERE_MAGNITUDE ? SEVERE_COLOR : r.color;
    }

    const delayMinutes = inc => of(inc.category).timed ? Math.round((inc.delaySeconds ?? 0) / 60) : 0;

    function label(inc) {
        const r = of(inc.category), mins = delayMinutes(inc);
        return r.name + (inc.count > 1 ? ` ×${inc.count}` : "") + (mins > 0 ? ` +${mins}m` : "");
    }

    function compare(a, b) {
        return severity(b.category) - severity(a.category)
            || (b.magnitude ?? 0) - (a.magnitude ?? 0)
            || (b.delaySeconds ?? 0) - (a.delaySeconds ?? 0);
    }

    function group(sorted) {
        const groups = new Map();
        for (const inc of sorted) {
            const g = groups.get(inc.category);
            if (g) g.count += inc.count ?? 1;
            else groups.set(inc.category, { ...inc, count: inc.count ?? 1 });
        }
        return [...groups.values()];
    }

    const api = { IDS, severity, isGeneric, fromIcon, glyph, dash, color, delayMinutes, label, compare, group };
    root.IncidentCatalog = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
