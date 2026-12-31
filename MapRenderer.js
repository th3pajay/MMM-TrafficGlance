class MapRenderer {
    static OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
    static PROVIDERS = {
        osm: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19, className: 'tg-osm-dark', attribution: MapRenderer.OSM_ATTRIBUTION },
        osmfr: { url: 'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', maxZoom: 19, className: 'tg-osm-dark', attribution: MapRenderer.OSM_ATTRIBUTION },
        tomtom: { url: 'https://api.tomtom.com/map/1/tile/basic/night/{z}/{x}/{y}.png?key={key}', maxZoom: 22, hiDpi: true, attribution: '&copy; <a href="https://www.tomtom.com">TomTom</a>' }
    };
    static FLOW_URL = 'https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key={key}';
    static FLOW_MAX_ZOOM = 19;
    static DEFAULT_CENTER = [47.3, 19.1];
    static DEFAULT_ZOOM = 10;

    static density(scale, dpr = globalThis.devicePixelRatio) {
        const s = scale > 0 && isFinite(scale) ? scale : 1;
        const d = dpr > 0 && isFinite(dpr) ? dpr : 1;
        return s * d;
    }

    static tileGrid(density, hiDpi = false, maxZoom = 19) {
        const r = density > 0 && isFinite(density) ? density : 1;
        const retina = hiDpi && r > 1;
        const raw = Math.round(Math.log2(retina ? r / 2 : r));
        const offset = Math.max(-2, Math.min(2, retina ? Math.max(0, raw) : r > 1 ? Math.max(1, raw) : raw)) || 0;
        return {
            retina,
            tileSize: 256 / 2 ** offset,
            zoomOffset: offset,
            minNativeZoom: Math.max(0, -offset),
            maxNativeZoom: maxZoom - offset
        };
    }

    static tileBleed(density) {
        const r = density > 0 && isFinite(density) ? density : 1;
        return Math.max(1, Math.ceil(1 / (r * Math.SQRT1_2)));
    }

    constructor(containerId, config) {
        this.config = config;
        this.map = L.map(containerId, {
            zoomControl: false,
            attributionControl: true,
            dragging: true,
            scrollWheelZoom: true,
            touchZoom: false,
            zoomSnap: 0.25,
            fadeAnimation: config.display?.animations !== false
        });
        this._idle = new MapControls.IdleReturn(() => this._fitHome());
        this._zoom = MapControls.zoomPill(delta => this.zoomBy(delta));
        this.map.getContainer().appendChild(this._zoom.el);
        this._updateZoom();
        this.map.on("zoomend", () => this._updateZoom());
        this.map.on("dragstart", () => this._idle.touch());
        this.map.getContainer().addEventListener("wheel", () => this._idle.touch(), { passive: true });
        this.routeLayer = L.layerGroup().addTo(this.map);
        const { url, ...tileOptions } = MapRenderer.PROVIDERS[config.map?.tileProvider] ?? MapRenderer.PROVIDERS.osm;
        this.tileLayer = this._tileLayer(url, tileOptions).addTo(this.map);
        this.flowLayer = null;
        if (config.map.showScale !== false)
            L.control.scale({ position: 'bottomright', metric: true, imperial: false }).addTo(this.map);
    }

    _tileLayer(url, { hiDpi, maxZoom, ...opts }) {
        const density = MapRenderer.density(this.config.scale);
        const { retina, ...grid } = MapRenderer.tileGrid(density, hiDpi, maxZoom);
        const bleed = MapRenderer.tileBleed(density);
        const layer = L.tileLayer(retina ? `${url}&tileSize=512` : url, {
            ...opts,
            ...grid,
            maxZoom,
            key: this.config.apiKey ?? "",
            updateWhenZooming: false,
            updateWhenIdle: true,
            referrerPolicy: 'strict-origin-when-cross-origin'
        });
        const size = grid.tileSize + bleed + "px";
        layer.on("tileloadstart", ({ tile }) => {
            tile.decoding = "async";
            tile.style.width = size;
            tile.style.height = size;
        });
        return layer;
    }

    setQuotaMode(on) {
        if (!this.map) return;
        if (!on) {
            if (this.flowLayer) this.map.removeLayer(this.flowLayer);
            this.flowLayer = null;
            return;
        }
        if (this._homeZoom == null) {
            this._homeZoom = this.config.map.zoom || MapRenderer.DEFAULT_ZOOM;
            this.map.setView(this.config.map.center || MapRenderer.DEFAULT_CENTER, this._homeZoom);
            this._updateZoom();
        }
        this.flowLayer ??= this._tileLayer(MapRenderer.FLOW_URL, { hiDpi: true, maxZoom: MapRenderer.FLOW_MAX_ZOOM, opacity: 0.7 }).addTo(this.map);
    }

    invalidateSize() {
        this.map?.invalidateSize();
    }

    _updateZoom() {
        this._zoom?.set(this._homeZoom == null ? 1 : 2 ** (this.map.getZoom() - this._homeZoom));
    }

    zoomBy(delta) {
        if (!this.map) return;
        this._idle.touch();
        this.map.setZoom(this.map.getZoom() + delta);
    }

    destroy() {
        this._idle.clear();
        this._zoom?.el.remove();
        this.map?.remove();
        this._zoom = this.map = this.tileLayer = this.flowLayer = this.routeLayer = this._home = this._bounds = this._drawnData = null;
    }

    draw(trafficData, { heroId, paddingTopLeft, covers = [] } = {}) {
        if (!this.map || !trafficData?.length) return;
        if (trafficData !== this._drawnData || heroId !== this._drawnHero) {
            this._paint(RouteOverlay.build(trafficData, this.config, heroId));
            this._drawnData = trafficData;
            this._drawnHero = heroId;
        }
        this._fit(paddingTopLeft);
        this._placeBadges(paddingTopLeft, covers);
    }

    _placeBadges(paddingTopLeft, covers) {
        if (!this._bounds) return;
        const pad = L.point(this.config.map.padding || [20, 20]);
        const size = this.map.getSize(), at = latLng => this.map.project(latLng, this._homeZoom);
        const middle = at(this._bounds.getSouthWest()).add(at(this._bounds.getNorthEast())).divideBy(2);
        const shift = size.add(L.point(paddingTopLeft ?? pad)).subtract(pad).divideBy(2).subtract(middle);
        const badges = this._badges.map(b => ({ el: b.el, ...at(b.at).add(shift) }));
        MapControls.placeBadges(badges, { width: size.x, height: size.y }, [...covers, this._zoom.el]);
    }

    _marker(at, options, icon) {
        return L.marker(at, { interactive: false, keyboard: false, ...options, icon: L.divIcon({ className: '', ...icon }) }).addTo(this.routeLayer);
    }

    _paint({ routes, starts, extent }) {
        this.routeLayer.clearLayers();
        this._badges = [];
        const animate = this.config.display?.animations !== false;
        const line = (latLngs, options) =>
            L.polyline(latLngs, { lineJoin: 'round', lineCap: 'round', interactive: false, ...options }).addTo(this.routeLayer);

        for (const r of routes) {
            line(r.line, { color: '#000', weight: r.casingWidth, opacity: 0.75 });
            line(r.line, { color: r.color, weight: r.width, opacity: 0.95 });
            for (const s of r.segments) line(s.line, { color: s.color, weight: s.width, opacity: 1, dashArray: s.dash });
            if (animate) line(r.line, { color: '#fff', weight: 2, dashArray: '2 12', className: `tg-flow tg-flow-${r.colorClass}` });
            for (const p of r.pins) {
                this._marker(p.at, { interactive: true }, { iconSize: [12, 12], iconAnchor: [6, 6], html: `<span class="tg-inc" style="background:${p.color}"></span>` })
                    .bindTooltip(p.label, { direction: 'top' });
            }
            const el = MapControls.badge(r.badge, r.colorClass);
            this._marker(r.badge.at, { zIndexOffset: r.isHero ? 1000 : 0 }, { iconSize: [0, 0], html: el });
            this._badges[r.isHero ? "unshift" : "push"]({ el, at: r.badge.at });
        }
        for (const at of starts) this._marker(at, {}, { iconSize: [10, 10], iconAnchor: [5, 5], html: '<span class="tg-home"></span>' });
        this._bounds = extent && L.latLngBounds([extent.south, extent.west], [extent.north, extent.east]);
    }

    _fit(paddingTopLeft) {
        if (!this._bounds) return;
        const pad = this.config.map.padding || [20, 20];
        this._homeZoom = this.map.getBoundsZoom(this._bounds, false, L.point(paddingTopLeft ?? pad).add(L.point(pad)));
        this._home = paddingTopLeft ? { paddingTopLeft, paddingBottomRight: pad } : { padding: pad };
        if (this._idle.active) this._updateZoom();
        else this._fitHome();
    }

    _fitHome() {
        if (!this.map || !this._home) return;
        this.map.fitBounds(this._bounds, this._home);
        this._updateZoom();
    }
}
