# MMM-TrafficGlance

Real-time traffic for MagicMirror² with TomTom routing, historical sparklines and a live route map.

![MagicMirror](https://img.shields.io/badge/MagicMirror-v2.33.0-blue)
![Version](https://img.shields.io/badge/Version-1.2.14-yellow)
![License](https://img.shields.io/badge/License-MIT-lightgrey)
![Node](https://img.shields.io/badge/Node-%3E%3D22.5-green)

<p align="center">
<img src="Media/MMM-TrafficGlance.gif?raw=true" alt="In-use" width="256"/>
</p>

<details open>
<summary><h2>Quick start</h2></summary>

**Requirements**

- MagicMirror² v2.x
- Node.js 22.5 or newer (built-in `node:sqlite`; on 22.5 to 22.10 add `--experimental-sqlite` to the start command)
- A TomTom API key from [developer.tomtom.com](https://developer.tomtom.com/)

**Install** (no `npm install` needed)

```bash
cd ~/MagicMirror/modules
git clone https://github.com/th3pajay/MMM-TrafficGlance.git
```

**Configure**

```javascript
{
    module: "MMM-TrafficGlance",
    position: "bottom_center",
    config: {
        apiKey: "YOUR_TOMTOM_API_KEY",
        routes: [
            { id: "to-work", name: "Work", origin: "48.8584,2.2945", destination: "48.8606,2.3376", hero: "06:30-09:30" },
            { id: "to-home", name: "Home", origin: "48.8606,2.3376", destination: "48.8584,2.2945" }
        ]
    }
}
```

Only `apiKey` and `routes` are required. Configs from earlier versions (nested `display`, `map`, `api`, `thresholds`, `sparkline`) keep working; where both styles set the same option, the flat option wins.

</details>

<details>
<summary><h2>Options</h2></summary>

**Routes**

| Field | Description |
|-------|-------------|
| `id`, `name` | Unique id and display name |
| `origin`, `destination` | `"lat,lon"` |
| `hero` | Optional time window(s) when this route is the hero card, e.g. `"06:30-09:30"` or `["06:30-09:30", "16:00-18:30"]`. No match: the most delayed route |

**Display**

| Option | Default | Description |
|--------|---------|-------------|
| `map` | `"leaflet"` | `"leaflet"`, `"leaflet-fr"`, `"leaflet-tomtom"`, `"svg"` (experimental) or `false` |
| `mapHeight` | `312` | Map height in px |
| `width` | `0` | Max module width in px. The map is hidden below 320 px |
| `scale` | `1` | Size multiplier, 0.5 to 3 |
| `sparkline` | `true` | `true`, `"curved"`, `"stepped"`, `false` |
| `incidents` | `true` | `true`, `false`, or a list of `ROAD_CLOSURE`, `ACCIDENT`, `LANE_CLOSED`, `BROKEN_DOWN_VEHICLE`, `DANGEROUS_CONDITIONS`, `FLOODING`, `ICE`, `FOG`, `RAIN`, `WIND`, `JAM`, `ROAD_WORK`, `OTHER`. TomTom routing only reports `JAM`, `ROAD_WORK`, `ROAD_CLOSURE` and `OTHER`; the rest need `incidentDetails` |
| `incidentDetails` | `false` | Looks up the real cause of incidents near your routes (accident, lane closed, ice and so on). Uses TomTom's Incident Details API, which has its own allowance (see `api.incidentMonthlyQuota`) and needs `incidents` on |
| `showDelta`, `showTrend`, `animations` | `true` | Toggle delta vs usual, trend arrow, motion |
| `warnAt` / `criticalAt` | `10` / `25` | % slower than usual for yellow / red |

**Refresh and quota**

A route that fails to load keeps its last reading for one hour, marked "as of HH:MM", then shows "no data".

| Option | Default | Description |
|--------|---------|-------------|
| `refreshMinutes` | `5` | Minimum interval; slows automatically to fit the quota |
| `monthlyQuota` | `20000` | Your TomTom calls per month, `0` disables pacing. When exhausted, traffic tiles show until midnight UTC. A short "too many requests" reply only delays polling (5, 15, then 60 minutes) |

**Settings popup.** The hamburger button next to the strip scale edits these options and saves them back into `config.js` (`config.js.bak` is written first). Restart MagicMirror afterwards. If the module entry can't be parsed, or `advanced` overrides the option you changed, nothing is edited and the popup says why.

</details>

<details>
<summary><h2>Advanced</h2></summary>

Put these inside `advanced`, e.g. `advanced: { api: { travelMode: "truck" }, map: { zoom: 12 } }`. It is applied last.

| Option | Default | Description |
|--------|---------|-------------|
| `api.timeout` | `10000` | HTTP timeout (ms) |
| `api.routeType` | `"fastest"` | `"fastest"`, `"shortest"`, `"eco"`, `"thrilling"` |
| `api.travelMode` | `"car"` | `"car"`, `"truck"`, `"taxi"`, `"bus"`, `"pedestrian"`, `"bicycle"` |
| `api.traffic` | `true` | Include live traffic |
| `api.incidentMonthlyQuota` | `2500` | Incident Details calls per month, counted separately from `monthlyQuota`. Calls are one per area covering your routes, at least 10 minutes apart, and stretch automatically so the month never exceeds this. `0` turns `incidentDetails` off |
| `api.avoid` | `[]` | `"tollRoads"`, `"motorways"`, `"ferries"`, `"unpavedRoads"`, `"carpools"`, `"alreadyUsedRoads"` |
| `map.width` | `"100%"` | Container width |
| `map.zoom` | `null` | Fixed zoom 1-19, or auto-fit |
| `map.center` | `null` | Fixed `[lat, lon]`, or auto-fit |
| `map.padding` | `[20, 20]` | Auto-fit padding `[vertical, horizontal]` px |
| `map.showScale` | `true` | Distance scale bar |
| `map.zoomControlSize` | `26` | Deprecated and ignored: the zoom control is a 20 px pill above the scale |
| `sparkline.width` / `sparkline.height` | `192` / `48` | Minimum canvas size in px; the chart expands to fill the row |
| `sparkline.lookbackHours` | `48` | Window shown in the sparkline |
| `sparkline.maxDataPoints` | `50` | The window is averaged into this many points |
| `sparkline.show*` (`Baseline`, `BaselineLabel`, `NowIndicator`, `NowLabel`, `XAxisLabels`), `useZScoreColors` | `true` | Individual elements |
| `sparkline.colors` | `{}` | `{ critical, warning, good, baseline }` hex colours |

</details>

<details>
<summary><h2>History and "usual"</h2></summary>

Every poll is stored in `traffic.db` in the module folder. From it the module learns what is usual for each route per weekday and 15-minute slot: the median of the last 8 same weekdays. Once a slot has 3 weeks of samples, this own baseline drives the delta, the colours, the "usual" tick on the strip and the dashed "Usual" line in the sparkline. Until then TomTom's historic travel time is used.

History is keyed on the route itself (origin, destination, travel mode, route type, avoid, traffic), so renaming a route keeps it and changing the route starts a fresh baseline. Raw polls are kept 7 days (or `lookbackHours`, if longer), baseline slots 8 weeks. Every TomTom request is counted for `monthlyQuota` pacing, failed ones included. Incident Details requests are counted in a separate table against `api.incidentMonthlyQuota`. With `incidentDetails` on, the real causes are stored too, so sparkline markers match the map. Databases from earlier versions are migrated on first start.

</details>

<details>
<summary><h2>Help</h2></summary>

| Symptom | What to do |
|---------|------------|
| No data / retrying | Check API key and network, then `pm2 restart MagicMirror` |
| `API key rejected` in logs | Check the key at TomTom. The module retries once an hour; reloading the page retries at once |
| No map | Module narrower than 320 px, or `map: false` |
| Sparklines empty | History builds over a few polls; the own "usual" takes 3 weeks per weekday slot |
| `history disabled` in logs | `node:sqlite` unavailable: Node older than 22.5, or 22.5 to 22.10 without `--experimental-sqlite` |

Logs: `pm2 logs MagicMirror`

</details>

## License

MIT. Credits: [MagicMirror²](https://magicmirror.builders/), [TomTom Traffic API](https://developer.tomtom.com/), [Leaflet](https://leafletjs.com/) 1.9.4, included under its BSD 2-Clause licence (`leaflet.LICENSE`).
