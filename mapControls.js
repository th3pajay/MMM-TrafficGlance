(function (root) {
    "use strict";

    const IDLE_HOME_MS = 60000;
    const EDGE_PX = 4;
    const ANCHOR_PX = 4;
    const BADGE_GAP_PX = 6;

    class IdleReturn {
        constructor(onIdle, delay = IDLE_HOME_MS) {
            this._onIdle = onIdle;
            this._delay = delay;
            this._timer = null;
        }

        get active() {
            return this._timer !== null;
        }

        touch() {
            clearTimeout(this._timer);
            this._timer = setTimeout(() => {
                this._timer = null;
                this._onIdle();
            }, this._delay);
        }

        clear() {
            clearTimeout(this._timer);
            this._timer = null;
        }
    }

    function zoomPill(onStep) {
        const el = document.createElement("div");
        el.className = "tg-zoom-pill";
        el.innerHTML = '<button type="button" data-z="-1" aria-label="Zoom out">\u2212</button>'
            + '<span class="tg-zlevel"></span>'
            + '<button type="button" data-z="1" aria-label="Zoom in">+</button>';
        el.querySelectorAll("button").forEach(b => b.addEventListener("click", () => onStep(Number(b.dataset.z))));
        ["pointerdown", "click", "dblclick", "wheel"].forEach(evt => el.addEventListener(evt, e => e.stopPropagation()));
        const label = el.querySelector(".tg-zlevel");
        return {
            el,
            set(ratio) {
                const r = ratio > 0 && isFinite(ratio) ? ratio : 1;
                const text = `${Number(r.toFixed(r < 10 ? 2 : 0))}\u00d7`;
                if (label.textContent !== text) label.textContent = text;
            }
        };
    }

    function badge({ name, minutes }, colorClass) {
        const el = document.createElement("span");
        el.className = `tg-badge tg-${colorClass}`;
        for (const [cls, text] of [["tg-badge-name", name], ["tg-badge-min", minutes]]) {
            const part = el.appendChild(document.createElement("span"));
            part.className = cls;
            part.textContent = text;
        }
        return el;
    }

    function overlap(a, b) {
        return Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
            * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    }

    function bestSpot({ x, y, w, h }, area, taken) {
        const clamp = (v, size, limit) => Math.max(EDGE_PX, Math.min(limit - size - EDGE_PX, v));
        const blocked = [...taken, { x: x - ANCHOR_PX, y: y - ANCHOR_PX, w: 2 * ANCHOR_PX, h: 2 * ANCHOR_PX }];
        const spots = [
            [x - w / 2, y - h - BADGE_GAP_PX], [x - w / 2, y + BADGE_GAP_PX],
            [x + BADGE_GAP_PX, y - h / 2], [x - w - BADGE_GAP_PX, y - h / 2],
            [x + BADGE_GAP_PX, y - h - BADGE_GAP_PX], [x + BADGE_GAP_PX, y + BADGE_GAP_PX]
        ].map(([left, top]) => ({ x: clamp(left, w, area.width), y: clamp(top, h, area.height), w, h }));
        const cost = spot => blocked.reduce((sum, b) => sum + overlap(spot, b), 0);
        return spots.reduce((best, spot) => cost(spot) < cost(best) ? spot : best);
    }

    function placeBadges(badges, area, covers) {
        const taken = covers.map(el => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }));
        for (const { el, x, y } of badges) {
            const spot = bestSpot({ x, y, w: el.offsetWidth, h: el.offsetHeight }, area, taken);
            taken.push(spot);
            el.style.transform = `translate(${(spot.x - x).toFixed(1)}px, ${(spot.y - y).toFixed(1)}px)`;
        }
    }

    const api = { IdleReturn, zoomPill, badge, bestSpot, placeBadges };
    root.MapControls = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
