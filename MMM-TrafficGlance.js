Module.register("MMM-TrafficGlance", {
    defaults: {},

    getStyles: () => ["MMM-TrafficGlance.css", "leaflet.css"],
    getScripts: () => [
        "leaflet.js", "incidentCatalog.js", "configNormalizer.js", "ColorTheme.js", "glanceModel.js",
        "routeOverlay.js", "mapControls.js", "MapRenderer.js", "SvgMapRenderer.js", "TemplateEngine.js", "SettingsPanel.js"
    ],

    NARROW_PX: 320,

    start() {
        this.config = TrafficGlanceConfig.normalize(this.config);
        this._settings = new SettingsPanel({
            onLoad: () => this.sendSocketNotification("SETTINGS_LOAD"),
            onSave: changes => this.sendSocketNotification("SETTINGS_SAVE", changes)
        });
        this._state = { routes: [], quotaExhausted: false, fetchError: null, updatedAt: null, nextReset: null };
        this._glance = null; this._prev = new Map(); this._mapEngine = null; this._initMapPending = false;
        this._wrapper = null; this._basemap = null; this._narrow = false; this._width = 0;
        this.sendSocketNotification("CONFIG", this.config);
    },

    socketNotificationReceived(notification, payload) {
        if (notification === "SETTINGS_DATA") this._settings.showData(payload);
        else if (notification === "SETTINGS_SAVED") this._settings.showSaved();
        else if (notification === "SETTINGS_ERROR") this._settings.showError(payload);
        else if (notification === "BASEMAP_DATA") {
            this._basemap = payload;
            this._mapEngine?.setBasemap?.(payload);
        } else if (notification === "TRAFFIC_UPDATE") {
            this._update({ routes: payload.routes, updatedAt: payload.updatedAt, fetchError: null });
        } else if (notification === "QUOTA_EXHAUSTED") {
            this._mapEngine?.setQuotaMode(true);
            this._update({ quotaExhausted: true, nextReset: payload.nextResetTime });
        } else if (notification === "QUOTA_RESTORED") {
            this._mapEngine?.setQuotaMode(false);
            this._update({ quotaExhausted: false });
        } else if (notification === "FETCH_ERROR") this._update({ fetchError: payload.category });
    },

    _update(changes) {
        Object.assign(this._state, changes);
        if (this._wrapper) this._render(); else this.updateDom();
    },

    getDom() {
        if (!this._wrapper) this._build();
        this._render();
        return this._wrapper;
    },

    _animate() {
        return this.config.display.animations !== false;
    },

    _build() {
        const w = this._wrapper = document.createElement("div");
        const showMap = this.config.display.showMap !== false;
        w.className = "traffic-root";
        w.classList.toggle("tg-anim", this._animate());
        w.classList.toggle("tg-nomap", !showMap);
        if (this.config.maxWidth) w.style.setProperty("--tg-max", this.config.maxWidth);
        if (this.config.scale && this.config.scale !== 1) w.style.zoom = this.config.scale;
        w.style.setProperty("--tg-map-height", this.config.map.height);
        w.innerHTML = `<div class="tg-mapblk">${showMap ? '<div id="traffic-map-container"></div>' : ""}<div class="tg-hero"></div><span class="tg-stamp"></span></div>`
            + '<div class="tg-band"><div class="tg-rows"></div><div class="tg-axis"><span class="tg-axis-tools"></span><span class="tg-axis-scale"></span></div></div>';
        this._hero = w.querySelector(".tg-hero");
        this._stamp = w.querySelector(".tg-stamp");
        this._rows = w.querySelector(".tg-rows");
        this._scale = w.querySelector(".tg-axis-scale");
        this._settings.attach(w, w.querySelector(".tg-axis-tools"));
        if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => this._onResize()).observe(w);
        setInterval(() => {
            if (this._state.fetchError) this._stamp.textContent = TrafficGlanceModel.build(this._state, this.config).stamp;
        }, 60000);
        if (showMap) {
            this._initMapPending = true;
            setTimeout(() => requestAnimationFrame(() => this._initMap()), 100);
        }
    },

    _onResize() {
        const width = this._wrapper.clientWidth;
        if (!width || width === this._width) return;
        this._width = width;
        this._narrow = width < this.NARROW_PX;
        this._wrapper.classList.toggle("tg-narrow", this._narrow);
        if (!this._narrow && !this._mapEngine && !this._initMapPending && this.config.display.showMap !== false) this._initMap();
        if (this._glance?.hero && !this._glance.quota) this._renderHero(this._glance);
        this._mapEngine?.invalidateSize();
        this._drawMap();
    },

    _render() {
        const g = this._glance = TrafficGlanceModel.build(this._state, this.config);
        this._wrapper.classList.toggle("tg-loading", g.loading);
        this._wrapper.classList.toggle("tg-stale", g.stale);
        this._wrapper.classList.toggle("tg-quota", g.quota);
        this._renderHero(g);
        this._renderBand(g);
        this._stamp.textContent = g.stamp;
        this._drawMap();
        this._prev = new Map(g.rows.map(r => [r.id, r.minutes]));
    },

    _from(r) {
        return this._animate() ? this._prev.get(r.id) ?? 0 : r.minutes;
    },

    _numHtml(r, cls) {
        return `<span class="tg-num ${cls}" data-from="${this._from(r)}" data-to="${r.minutes}">${r.minutes}</span>`;
    },

    _trendHtml({ trend }) {
        return trend ? `<span class="tg-trend ${trend.direction}">${trend.arrow}</span>` : "";
    },

    _renderHero(g) {
        const el = this._hero, r = g.hero;
        if (g.notice) {
            el.className = "tg-hero tg-notice";
            el.innerHTML = `<div class="tg-hero-title">${g.notice.title}</div><div class="tg-hero-sub">${g.notice.sub}</div>`;
            return;
        }
        if (!r) {
            el.className = "tg-hero tg-skeleton";
            el.innerHTML = `<span class="tg-sk tg-sk-name"></span><span class="tg-sk tg-sk-num"></span><span class="tg-sk tg-sk-spark"></span><div class="tg-hero-sub">Analyzing TomTom Traffic...</div>`;
            return;
        }
        const causes = r.causes.map(c => `<span class="tg-inc-item"><i style="color:${c.color}">${c.glyph}</i>${c.label}</span>`).join("");
        const meta = [r.asOf || `arr ${r.arrival}`, r.distance].filter(Boolean).map(text => `<span>${text}</span>`).join("");
        el.className = `tg-hero tg-${r.colorClass}${r.asOf ? " tg-old" : ""}`;
        el.innerHTML = '<div class="tg-hero-head"><span class="tg-hero-name"></span><span class="tg-hero-why"></span></div>'
            + `<div class="tg-hero-main">${this._numHtml(r, "tg-hero-num")}<div class="tg-hero-meta">${r.delta ? `<span class="tg-delta">${r.delta} min</span> ` : ""}${this._trendHtml(r)}<small>${meta}</small></div></div>`
            + '<div class="tg-hero-spark"></div>'
            + (causes ? `<div class="tg-inc-list${r.hiddenCauses ? " tg-inc-scroll" : ""}" style="--tg-n:${r.hiddenCauses}"><div class="tg-inc-track">${causes}</div></div>` : "");
        el.querySelector(".tg-hero-name").textContent = r.name;
        el.querySelector(".tg-hero-why").textContent = r.why;
        this._heroSpark(r, el.querySelector(".tg-hero-spark"));
        this._countUp(el);
    },

    _heroSpark({ sparkline: data, usual }, host) {
        if (this.config.sparkline.enabled === false || !data?.points?.length) return;
        const c = host.appendChild(document.createElement("canvas"));
        c.className = "sparkline-canvas";
        c.style.height = this.config.sparkline.height + "px";
        setTimeout(() => {
            if (!c.isConnected) return;
            const e = new SparklineEngine(c, data, this.config, {
                width: Math.max(60, host.clientWidth), height: this.config.sparkline.height, usual, density: MapRenderer.density(this.config.scale)
            });
            e.render();
            if (!e.nowPoint || !this._animate()) return;
            const ping = host.appendChild(document.createElement("span"));
            ping.className = "tg-nowping";
            ping.style.cssText = `left:${e.nowPoint.x}px;top:${e.nowPoint.y}px;background:${e.nowPoint.color}`;
        }, 50);
    },

    _renderBand({ rows, missing, hero, axisMax, loading }) {
        if (loading) {
            this._rows.innerHTML = Array.from({ length: Math.max(1, this.config.routes.length) }, (_, i) =>
                `<div class="tg-row" style="--i:${i}"><span class="tg-sk tg-sk-cell"></span><span class="tg-sk tg-sk-cell"></span><span class="tg-strip"><span class="tg-sk tg-sk-strip"></span></span></div>`).join("");
            this._scale.innerHTML = "";
            return;
        }
        const f = v => (Math.max(0, v) / axisMax).toFixed(4);
        const pos = v => `calc(6px + (100% - var(--tg-tail)) * ${f(v)})`;
        const wid = v => `calc((100% - var(--tg-tail)) * ${f(v)})`;
        this._rows.innerHTML = rows.map((r, i) => {
            const now = r.minutes, prev = this._from(r), usual = r.usual ?? 0;
            const tail = [[r.delta, this._trendHtml(r)].filter(Boolean).join(" "), r.asOf || r.arrival].filter(Boolean).join(" · ");
            const marks = r.marks.map(m =>
                `<i class="tg-strip-inc" style="left:${pos(prev * m.position)};color:${m.color}" data-l="${pos(now * m.position)}">${m.glyph}${m.minutes > 0 ? "+" + m.minutes : ""}</i>`).join("");
            return `<div class="tg-row tg-${r.colorClass}${r.id === hero.id ? " tg-is-hero" : ""}${r.asOf ? " tg-old" : ""}" style="--i:${i}">`
                + '<span class="tg-row-name"></span>'
                + `<span class="tg-row-num">${this._numHtml(r, "")}<small>m</small></span>`
                + '<span class="tg-strip">'
                + `<i class="tg-strip-line" style="width:${wid(prev)}" data-w="${wid(now)}"></i>`
                + (r.freeFlow ? `<i class="tg-strip-ff" style="width:${wid(Math.min(r.freeFlow, prev))}" data-w="${wid(r.freeFlow)}"></i>` : "")
                + '<i class="tg-strip-start"></i>'
                + `<i class="tg-strip-end" style="left:${pos(prev)}" data-l="${pos(now)}"></i>`
                + (r.usual ? `<i class="tg-strip-usual" style="left:${pos(r.usual)}" data-u="usual ${r.usual}${r.usualLearned ? " · learned" : ""}"></i>` : "")
                + marks
                + `<span class="tg-strip-tail" style="left:${pos(Math.max(prev, usual))}" data-l="${pos(Math.max(now, usual))}">${tail}</span>`
                + "</span></div>";
        }).join("") + missing.map((_, i) =>
            `<div class="tg-row tg-old" style="--i:${rows.length + i}"><span class="tg-row-name"></span><span class="tg-row-num"></span><span class="tg-strip"><span class="tg-strip-none">no data</span></span></div>`).join("");
        const names = [...rows.map(r => r.name), ...missing];
        this._rows.querySelectorAll(".tg-row-name").forEach((el, i) => { el.textContent = names[i]; });
        this._scale.innerHTML = !rows.length ? "" : `<span>0</span><span>${Math.round(axisMax / 2)}</span><span>${Math.round(axisMax)} min</span>`;
        this._countUp(this._rows);
        requestAnimationFrame(() => requestAnimationFrame(() => {
            this._rows.querySelectorAll("[data-w]").forEach(e => { e.style.width = e.dataset.w; });
            this._rows.querySelectorAll("[data-l]").forEach(e => { e.style.left = e.dataset.l; });
        }));
    },

    _countUp(root) {
        if (!this._animate()) return;
        const counters = [...root.querySelectorAll(".tg-num")]
            .map(el => ({ el, from: Number(el.dataset.from), to: Number(el.dataset.to) }))
            .filter(c => c.from !== c.to);
        if (!counters.length) return;
        for (const c of counters) c.el.textContent = c.from;
        const t0 = performance.now();
        const step = t => {
            const k = Math.min(1, Math.max(0, (t - t0) / 900)), eased = 1 - (1 - k) ** 3;
            for (const c of counters) {
                const text = String(Math.round(c.from + (c.to - c.from) * eased));
                if (c.el.textContent !== text) c.el.textContent = text;
            }
            if (k < 1 && counters[0].el.isConnected) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    },

    _heroPad() {
        if (!this._hero.offsetWidth || this._glance.quota) return null;
        return [this._hero.offsetLeft + this._hero.offsetWidth + 19, 19];
    },

    _drawMap() {
        if (!this._mapEngine || !this._glance?.hero || this._narrow) return;
        this._mapEngine.draw(this._state.routes, { heroId: this._glance.hero.id, paddingTopLeft: this._heroPad(), covers: [this._hero, this._stamp] });
    },

    _initMap(attempt = 0) {
        this._initMapPending = false;
        if (this._mapEngine) return;
        if (attempt > 10) {
            console.warn("[MMM-TrafficGlance] Map failed to initialize after 10 attempts");
            return;
        }
        const el = document.getElementById("traffic-map-container");
        if (!el || el.offsetParent === null) {
            this._initMapPending = true;
            setTimeout(() => this._initMap(attempt + 1), 1000);
            return;
        }
        if (this.config.map.renderer === "svg") {
            this._mapEngine = new SvgMapRenderer("traffic-map-container", this.config, {
                requestBasemap: bbox => this.sendSocketNotification("BASEMAP_REQUEST", bbox)
            });
            if (this._basemap) this._mapEngine.setBasemap(this._basemap);
        } else {
            this._mapEngine = new MapRenderer("traffic-map-container", this.config);
        }
        this._drawMap();
        if (this._state.quotaExhausted) this._mapEngine.setQuotaMode(true);
    }
});
