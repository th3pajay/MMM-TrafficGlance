class SvgMapRenderer {
    static NS = "http://www.w3.org/2000/svg";
    static KINDS = ["water", "river", "tertiary", "secondary", "primary", "motorway"];
    static MAX_ZOOM_IN = 16;
    static BASEMAP_PAD = 0.25;
    static DRAG_THRESHOLD_PX = 3;

    constructor(containerId, config, hooks = {}) {
        this.config = config;
        this.hooks = hooks;
        this.container = document.getElementById(containerId);
        this._base = null;
        this._requestedKey = null;
        this._userView = false;
        this._drag = null;
        this._labels = [];
        this._extent = null;
        this.home = null;
        this.view = null;
        this._idle = new MapControls.IdleReturn(() => this._goHome());
        this._build();
        this._measure();
    }

    static project(lat, lon) {
        return [lon, -(180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];
    }

    static _el(name, attrs = {}, parent = null) {
        const el = document.createElementNS(SvgMapRenderer.NS, name);
        for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
        if (parent) parent.appendChild(el);
        return el;
    }

    static _div(cls, parent) {
        const el = document.createElement("div");
        el.className = cls;
        return parent ? parent.appendChild(el) : el;
    }

    static _path(points, close = false) {
        let d = "";
        for (let i = 0; i < points.length; i++) {
            const [x, y] = SvgMapRenderer.project(points[i][0], points[i][1]);
            d += (i ? "L" : "M") + x.toFixed(5) + " " + y.toFixed(5);
        }
        return close ? d + "Z" : d;
    }

    _build() {
        this.root = SvgMapRenderer._div("tg-svg-map");
        this.svg = SvgMapRenderer._el("svg", { class: "tg-svg", preserveAspectRatio: "xMidYMid slice" }, this.root);
        this.baseGroup = SvgMapRenderer._el("g", { class: "tg-base" }, this.svg);
        this.routeGroup = SvgMapRenderer._el("g", { class: "tg-routes" }, this.svg);
        this.labelLayer = SvgMapRenderer._div("tg-svg-labels", this.root);

        this._zoom = MapControls.zoomPill(delta => this.zoomBy(delta));
        this.root.appendChild(this._zoom.el);
        SvgMapRenderer._div("tg-svg-attribution", this.root).textContent = "© OpenStreetMap contributors";
        if (this.config.map.showScale !== false) {
            this.scale = SvgMapRenderer._div("tg-svg-scale", this.root);
            this.scaleLabel = this.scale.appendChild(document.createElement("span"));
        }

        this.svg.addEventListener("pointerdown", e => this._dragStart(e));
        this.svg.addEventListener("pointermove", e => this._dragMove(e));
        this.svg.addEventListener("pointerup", e => this._dragEnd(e));
        this.svg.addEventListener("pointercancel", e => this._dragEnd(e));
        this.svg.addEventListener("dblclick", () => this._goHome());
        this.root.addEventListener("wheel", e => this._wheel(e), { passive: false });
        this.container.appendChild(this.root);
    }

    _dragStart(e) {
        if (e.button !== 0 || !this.view) return;
        this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY, view: { ...this.view }, rect: this.svg.getBoundingClientRect() };
        this.svg.setPointerCapture(e.pointerId);
        this.svg.classList.add("tg-dragging");
    }

    _dragMove(e) {
        const d = this._drag;
        if (!d || d.id !== e.pointerId || !d.rect.width || !d.rect.height) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (!d.moved && Math.abs(dx) + Math.abs(dy) < SvgMapRenderer.DRAG_THRESHOLD_PX) return;
        if (!d.moved) this._idle.touch();
        d.moved = this._userView = true;
        this.view = { ...d.view, x: d.view.x - (dx / d.rect.width) * d.view.w, y: d.view.y - (dy / d.rect.height) * d.view.h };
        this._scheduleApply();
    }

    _dragEnd(e) {
        if (!this._drag || this._drag.id !== e.pointerId) return;
        if (this._drag.moved) this._idle.touch();
        this._drag = null;
        this.svg.classList.remove("tg-dragging");
    }

    _wheel(e) {
        e.preventDefault();
        const r = this.svg.getBoundingClientRect();
        if (!r.width || !r.height) return;
        this._zoomAt(e.deltaY < 0 ? 0.8 : 1.25, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    }

    _goHome() {
        this._idle.clear();
        this._userView = false;
        this._drag = null;
        if (!this.home || !this.svg) return;
        this.svg.classList.remove("tg-dragging");
        this.view = { ...this.home };
        this._applyView();
        this._updateZoom();
    }

    _measure() {
        this._width = this.container.clientWidth || 300;
        this._height = this.container.clientHeight || 220;
    }

    _applyView() {
        if (!this.view || !this.svg) return;
        const { x, y, w, h } = this.view;
        this.svg.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
        const perUnit = Math.max(this._width / w, this._height / h);
        const left = this._width / 2 - (x + w / 2) * perUnit, top = this._height / 2 - (y + h / 2) * perUnit;
        for (const l of this._labels) l.el.style.transform = `translate(${(left + l.x * perUnit).toFixed(1)}px, ${(top + l.y * perUnit).toFixed(1)}px)`;
        this._updateScale(perUnit);
    }

    _scheduleApply() {
        this._raf ||= requestAnimationFrame(() => {
            this._raf = 0;
            this._applyView();
        });
    }

    _updateScale(perUnit) {
        if (!this.scale) return;
        const latRad = 2 * Math.atan(Math.exp(-((this.view.y + this.view.h / 2) * Math.PI) / 180)) - Math.PI / 2;
        const metersPerPx = (111320 * Math.cos(latRad)) / perUnit;
        if (!(metersPerPx > 0)) return;
        const target = metersPerPx * 100;
        const pow = 10 ** Math.floor(Math.log10(target));
        const nice = [5, 2, 1].map(m => m * pow).find(v => v <= target) ?? pow;
        this.scale.style.width = Math.max(nice / metersPerPx, 10) + "px";
        this.scaleLabel.textContent = nice >= 1000 ? `${nice / 1000} km` : `${nice} m`;
    }

    _zoomAt(factor, fx, fy) {
        if (!this.home || !this.view) return;
        const w = Math.max(this.home.w / SvgMapRenderer.MAX_ZOOM_IN, this.view.w * factor);
        if (w >= this.home.w) {
            this._goHome();
            return;
        }
        const h = w * (this.home.h / this.home.w);
        this.view = { x: this.view.x + fx * (this.view.w - w), y: this.view.y + fy * (this.view.h - h), w, h };
        this._userView = true;
        this._idle.touch();
        this._scheduleApply();
        this._updateZoom();
    }

    _updateZoom() {
        this._zoom?.set(this.home.w / this.view.w);
    }

    zoomBy(delta) {
        this._zoomAt(0.5 ** delta, 0.5, 0.5);
    }

    _fit(paddingTopLeft) {
        const { south, west, north, east } = this._extent;
        const [minX, minY] = SvgMapRenderer.project(north, west), [maxX, maxY] = SvgMapRenderer.project(south, east);
        const cw = this._width, ch = this._height;
        const [padY, padX] = this.config.map.padding || [20, 20];
        const extraX = Math.max((paddingTopLeft?.[0] ?? 0) - padX, 0), extraY = Math.max((paddingTopLeft?.[1] ?? 0) - padY, 0);
        const bw = Math.max(maxX - minX, 1e-5), bh = Math.max(maxY - minY, 1e-5);
        const scale = Math.max(bw / Math.max(cw - 2 * padX - extraX, 10), bh / Math.max(ch - 2 * padY - extraY, 10));
        const w = cw * scale, h = ch * scale;
        this.home = { x: (minX + maxX) / 2 - (extraX / 2) * scale - w / 2, y: (minY + maxY) / 2 - (extraY / 2) * scale - h / 2, w, h };
        if (!this._userView || !this.view) this.view = { ...this.home };
        this._applyView();
        this._updateZoom();
    }

    _requestBasemap() {
        if (!this.hooks.requestBasemap) return;
        const { south, west, north, east } = this._extent;
        const padLat = Math.max((north - south) * SvgMapRenderer.BASEMAP_PAD, 0.02);
        const padLon = Math.max((east - west) * SvgMapRenderer.BASEMAP_PAD, 0.02);
        const bbox = [south - padLat, west - padLon, north + padLat, east + padLon];
        const b = this._base?.bbox;
        if (b && bbox[0] >= b[0] && bbox[1] >= b[1] && bbox[2] <= b[2] && bbox[3] <= b[3]) return;
        const key = bbox.map(v => v.toFixed(3)).join(",");
        if (key === this._requestedKey) return;
        this._requestedKey = key;
        this.hooks.requestBasemap(bbox);
    }

    setBasemap(data) {
        if (!this.baseGroup || !Array.isArray(data?.features)) return;
        this._base = data;
        const byKind = new Map(SvgMapRenderer.KINDS.map(k => [k, []]));
        for (const { k, p } of data.features) {
            const last = p[p.length - 1];
            const closed = k === "water" && p.length > 3 && p[0][0] === last[0] && p[0][1] === last[1];
            byKind.get(k)?.push(SvgMapRenderer._path(p, closed));
        }
        this.baseGroup.textContent = "";
        for (const [kind, ds] of byKind) {
            if (ds.length) SvgMapRenderer._el("path", { class: `tg-base-${kind}`, d: ds.join(""), "vector-effect": "non-scaling-stroke" }, this.baseGroup);
        }
    }

    setQuotaMode() {}

    invalidateSize() {
        this._measure();
    }

    destroy() {
        this._idle.clear();
        cancelAnimationFrame(this._raf);
        this.root?.remove();
        this.root = this.svg = this.scale = this.scaleLabel = this.baseGroup = this.routeGroup = this.labelLayer = null;
        this._base = this._zoom = this._drawnData = null;
        this._labels = [];
    }

    _placeBadges(covers) {
        const { x, y, w, h } = this.home, width = this._width, height = this._height;
        const perUnit = Math.max(width / w, height / h);
        const badges = this._badges.map(({ el, label }) => ({
            el, x: width / 2 + (label.x - x - w / 2) * perUnit, y: height / 2 + (label.y - y - h / 2) * perUnit
        }));
        MapControls.placeBadges(badges, { width, height }, [...covers, this._zoom.el]);
    }

    draw(trafficData, { heroId, paddingTopLeft, covers = [] } = {}) {
        if (!this.svg || !trafficData?.length) return;
        if (trafficData !== this._drawnData || heroId !== this._drawnHero) {
            this._paint(RouteOverlay.build(trafficData, this.config, heroId));
            this._drawnData = trafficData;
            this._drawnHero = heroId;
        }
        if (!this._extent) return;
        this._fit(paddingTopLeft);
        this._placeBadges(covers);
        this._requestBasemap();
    }

    _label([lat, lon], content, parent) {
        const [x, y] = SvgMapRenderer.project(lat, lon);
        const label = { el: SvgMapRenderer._div("tg-svg-label", parent), x, y };
        this._labels.push(label);
        label.el.appendChild(content);
        return label;
    }

    static _dot(cls) {
        const el = document.createElement("span");
        el.className = cls;
        return el;
    }

    _paint({ routes, starts, extent }) {
        const animate = this.config.display?.animations !== false;
        const lines = document.createDocumentFragment(), labels = document.createDocumentFragment();
        const line = (d, stroke, width, extra) => SvgMapRenderer._el("path", {
            d, fill: "none", stroke, "stroke-width": width,
            "stroke-linejoin": "round", "stroke-linecap": "round", "vector-effect": "non-scaling-stroke", ...extra
        }, lines);
        this._labels = [];

        for (const r of routes) {
            const d = SvgMapRenderer._path(r.line);
            line(d, "#000", r.casingWidth, { opacity: 0.75 });
            line(d, r.color, r.width, { opacity: 0.95 });
            for (const s of r.segments) line(SvgMapRenderer._path(s.line), s.color, s.width, s.dash ? { "stroke-dasharray": s.dash } : {});
            if (animate) line(d, "#fff", 2, { "stroke-dasharray": "2 12", class: `tg-flow tg-flow-${r.colorClass}` });
            for (const p of r.pins) {
                const pin = SvgMapRenderer._dot("tg-inc");
                pin.style.background = p.color;
                pin.title = p.label;
                this._label(p.at, pin, labels);
            }
        }
        for (const at of starts) this._label(at, SvgMapRenderer._dot("tg-home"), labels);
        this._badges = [];
        for (const r of [...routes].sort((a, b) => a.isHero - b.isHero)) {
            const el = MapControls.badge(r.badge, r.colorClass);
            this._badges.unshift({ el, label: this._label(r.badge.at, el, labels) });
        }
        this.routeGroup.replaceChildren(lines);
        this.labelLayer.replaceChildren(labels);
        this._extent = extent;
    }
}
