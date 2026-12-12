(function (scope) {
  "use strict";

  const openFree = "https://tiles.openfreemap.org/styles/dark";
  const imagery = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
  const nightLights = "https://tiles.arcgis.com/tiles/P3ePLMYs2RVChkJx/arcgis/rest/services/Earth_at_Night_2016/MapServer/tile/{z}/{y}/{x}";
  const modes = ["mixed", "dark", "satellite"];
  const labels = {mixed: "混合底图", dark: "深色矢量", satellite: "卫星影像"};
  const colors = {G: "#58d9ff", D: "#f176c2", conventional: "#6ed5a4", other: "#a58cff"};
  const legColors = ["#38e5f6", "#ffad60", "#ff5bcf", "#ae8bff"];
  const angle = [104, 35];
  const empty = () => ({type: "FeatureCollection", features: []});
  const styleSky = {"sky-color": "#101d35", "horizon-color": "#2d638a", "fog-color": "#162036",
    "sky-horizon-blend": 0.5, "horizon-fog-blend": 0.72, "atmosphere-blend": 0.82};
  const lineColor = line => line.type === "conventional" ? colors.conventional : line.type === "D" ? colors.D :
    /京沪|京广|京哈|沪昆|杭深|沈大|徐兰/.test(line.name) ? colors.G : colors.other;
  const radians = degrees => degrees * Math.PI / 180;
  const mercatorY = lat => Math.log(Math.tan(Math.PI / 4 + radians(Math.max(-85, Math.min(85, lat))) / 2));
  const latitudeFromMercator = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
  const validView = view => view && view.scale > 0 &&
    [view.lon, view.lat, view.scale, view.offsetX, view.offsetY].every(Number.isFinite);
  const segmentDistance = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay;
    const length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };

  function lineFeatures(stations, properties) {
    const features = [];
    let coordinates = [];
    const append = () => {
      if (coordinates.length > 1) features.push({type: "Feature", properties,
        geometry: {type: "LineString", coordinates}});
      coordinates = [];
    };
    for (const station of stations) {
      if (station) coordinates.push([station.lon, station.lat]);
      else append();
    }
    append();
    return features;
  }

  class RailwayMap {
    constructor(data, handlers) {
      this.data = data;
      this.handlers = handlers;
      this.notice = document.getElementById("map-notice");
      this.mode = modes.includes(data.config.basemap) ? data.config.basemap : "mixed";
      this.generation = 0;
      this.selection = null;
      this.pins = [];
      this.hubs = data.stations.filter(s => s.is_hub);
      this.allowed = scope.RailRoutes.typeFilters.all;
      this.highlight = {width: 3, opacity: 100};
      this.byName = new Map(data.stations.map(s => [s.name, s]));
      this.points = new Map(data.stations.map(s => [s.telecode, s]));
      this.lineData = {type: "FeatureCollection", features: data.lines.flatMap(line => lineFeatures(
        line.stations.map(name => this.byName.get(name)), {name: line.name, color: lineColor(line),
          group: line.type === "conventional" ? "conventional" : "high"}))};
      this.container = document.getElementById("map");
      this.fallback = null;
      this.watchdog = null;
      // Pre-split every line at stations without coordinates so the local
      // (non-WebGL) renderer can draw and hit-test the same network.
      this.fallbackLines = data.lines.map(line => {
        const segments = [];
        let segment = [];
        for (const name of line.stations) {
          const station = this.byName.get(name);
          if (station) segment.push(station);
          else if (segment.length) { segments.push(segment); segment = []; }
        }
        if (segment.length) segments.push(segment);
        return {name: line.name, color: lineColor(line),
          group: line.type === "conventional" ? "conventional" : "high",
          segments: segments.filter(part => part.length > 1)};
      });
      this.outlineRings = (data.outline?.features || []).flatMap(feature => {
        const geometry = feature.geometry || {};
        const polygons = geometry.type === "Polygon" ? [geometry.coordinates] :
          geometry.type === "MultiPolygon" ? geometry.coordinates : [];
        return polygons.flatMap(polygon => polygon);
      });
      this.map = this.init();
      if (this.mode === "dark") this.setMode("dark");
    }

    basic(raster = false) {
      const layers = [{id: "background", type: "background", paint: {"background-color": "#050810"}}];
      const style = {version: 8, projection: {type: "globe"}, sky: styleSky,
        glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf", sources: {}, layers};
      if (this.data.outline?.features.length) {
        style.sources.outline = {type: "geojson", data: this.data.outline};
        layers.push({id: "outline", type: "fill", source: "outline",
          paint: {"fill-color": "#102336", "fill-opacity": 0.8, "fill-outline-color": "#396580"}});
      }
      if (raster && navigator.onLine) {
        style.sources.satellite = {type: "raster", tiles: [imagery], tileSize: 256,
          attribution: "Tiles © Esri and imagery contributors"};
        const mixed = raster === "mixed";
        layers.push({id: "satellite", type: "raster", source: "satellite",
          paint: {"raster-opacity": mixed ? 0.65 : 1, "raster-brightness-max": mixed ? 0.66 : 0.9,
            "raster-saturation": mixed ? -0.34 : 0, "raster-fade-duration": 250}});
        if (mixed) {
          style.sources["night-lights"] = {type: "raster", tiles: [nightLights], tileSize: 256, maxzoom: 8,
            attribution: "Night imagery © NASA Earth Observatory / Esri"};
          layers.push({id: "night-lights", source: "night-lights", type: "raster",
            paint: {"raster-opacity": 0.36, "raster-saturation": -0.18, "raster-fade-duration": 250}});
        }
      }
      return style;
    }

    init() {
      if (!scope.maplibregl) {
        this.startFallback();
        return null;
      }
      let map;
      try {
        map = new scope.maplibregl.Map({container: "map", style: this.basic(this.mode !== "dark" && this.mode),
          center: angle, zoom: 3.2, minZoom: 2, maxZoom: 18, maxPitch: 70,
          doubleClickZoom: false, touchZoomRotate: true,
          localIdeographFontFamily: "sans-serif", attributionControl: false});
      } catch {
        // Desktop webviews without WebGL (or with workers blocked) land
        // here; draw the same outline, lines and stations on Canvas 2D.
        this.startFallback();
        return null;
      }
      // MapLibre 5 bundles one-finger double-tap-and-drag with the two-finger handlers.
      map.touchZoomRotate?._tapDragZoom?.disable();
      map.addControl(new scope.maplibregl.AttributionControl({compact: true,
        customAttribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · <a href="https://zouzou.app/en/data">Zouzou</a>'}));
      map.on("style.load", () => this.overlays());
      map.getCanvas().addEventListener("webglcontextlost", event => {
        event.preventDefault();
        if (this.map === map) this.startFallback();
      });
      // If the style/worker pipeline never produces layers (blocked
      // workers in some desktop shells), fall back instead of a blank map.
      this.watchdog = setTimeout(() => {
        if (this.map === map && !map.getSource("rail-lines")) this.startFallback();
      }, 9000);
      map.on("error", event => {
        if (/webgl/i.test(event.error?.message || "")) {
          if (this.map === map) this.startFallback();
          return;
        }
        if ((event.sourceId === "satellite" || event.error?.url?.includes("arcgisonline")) && this.mode !== "dark" &&
            ++this.tileErrors >= 2) {
          this.setMode("dark", "卫星影像暂不可用，已切换为深色底图。");
        }
      });
      this.tileErrors = 0;
      map.on("moveend", () => this.refreshPoints());
      map.on("click", event => this.pick(event));
      map.on("mousemove", event => {
        if (!map.getLayer("station") || !map.getLayer("line")) return;
        const features = map.queryRenderedFeatures(event.point, {layers: ["station", "line"]});
        map.getCanvas().style.cursor = features.length ? "pointer" : "";
      });
      this.updateLabel();
      return map;
    }

    status(message = "") {
      this.notice.textContent = message;
      this.notice.hidden = !message;
    }

    updateLabel() {
      document.getElementById("basemap").title = "切换底图 · " + labels[this.mode];
    }

    async setMode(mode, note = "") {
      if (this.fallback) {
        this.mode = mode;
        this.updateLabel();
        this.status(note);
        this.fallback.rasterNotice = "";
        this.drawFallback();
        return;
      }
      const map = this.map;
      if (!map) return;
      const generation = ++this.generation;
      this.mode = mode;
      this.tileErrors = 0;
      this.status(note);
      this.updateLabel();
      if (mode !== "dark" || !navigator.onLine) {
        map.setStyle(this.basic(mode), {diff: false});
        return;
      }
      try {
        const response = await fetch(openFree, {signal: AbortSignal.timeout(6500)});
        if (!response.ok) throw new Error("底图请求失败");
        const style = await response.json();
        style.projection = {type: "globe"};
        style.sky = styleSky;
        if (generation === this.generation) map.setStyle(style, {diff: false});
      } catch {
        if (generation !== this.generation) return;
        map.setStyle(this.basic(), {diff: false});
        this.status("深色矢量底图暂不可用，已显示本地轮廓和铁路。");
      }
    }

    cycle() { return this.setMode(modes[(modes.indexOf(this.mode) + 1) % modes.length]); }

    overlays() {
      const map = this.map;
      if (!map || map.getSource("rail-lines")) return;
      clearTimeout(this.watchdog);
      map.addSource("rail-lines", {type: "geojson", data: this.lineData});
      map.addSource("rail-points", {type: "geojson", data: empty()});
      map.addSource("selected-rail", {type: "geojson", data: empty()});
      map.addLayer({id: "line-glow", type: "line", source: "rail-lines",
        layout: {"line-cap": "round", "line-join": "round"},
        paint: {"line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 3, 4, 9, 9],
          "line-blur": 3, "line-opacity": 0.3}});
      map.addLayer({id: "line", type: "line", source: "rail-lines",
        layout: {"line-cap": "round", "line-join": "round"},
        paint: {"line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 3, 1.1, 9, 2.4],
          "line-opacity": 0.35}});
      for (const [id, width, opacity, blur] of [["selected-glow", 10, 0.85, 5], ["selected-base", 2.7, 1, 0],
        ["selected-pulse", 1.5, 1, 0]]) {
        const paint = {"line-color": id === "selected-pulse" ? "#f4fdff" : ["get", "color"],
          "line-width": width, "line-blur": blur, "line-opacity": opacity,
          "line-width-transition": {duration: 0, delay: 0},
          "line-opacity-transition": {duration: 0, delay: 0}};
        if (id === "selected-pulse") paint["line-dasharray"] = [1, 4];
        map.addLayer({id, type: "line", source: "selected-rail", paint,
          layout: {"line-cap": "round", "line-join": "round"}});
      }
      const priority = ["any", ["get", "hub"], ["get", "marked"]];
      map.addLayer({id: "station-glow", type: "circle", source: "rail-points",
        paint: {"circle-radius": ["case", priority, 9, 4], "circle-color": "#28cfff",
          "circle-opacity": ["case", priority, 0.7, 0.25], "circle-blur": 0.9}});
      map.addLayer({id: "station", type: "circle", source: "rail-points",
        paint: {"circle-radius": ["case", priority, 3.8, 2.3],
          "circle-color": ["case", ["get", "marked"], "#ffffff", ["get", "hub"], "#dffaff", "#8fc7df"],
          "circle-stroke-width": 0.7, "circle-stroke-color": "#195776"}});
      map.addLayer({id: "station-labels", type: "symbol", source: "rail-points", minzoom: 6,
        layout: {"text-font": ["Noto Sans Regular"], "text-field": ["get", "name"],
          "text-variable-anchor": ["top", "bottom", "left", "right"], "text-radial-offset": 0.65,
          "text-size": ["interpolate", ["linear"], ["zoom"], 6, 10, 10, 13],
          "symbol-sort-key": ["case", ["get", "marked"], 0, ["get", "hub"], 1, 2]},
        paint: {"text-color": "#dcf4ff", "text-halo-color": "#071a2d", "text-halo-width": 1.4}});
      this.setTypeFilter(this.allowed);
      this.setHighlight(this.highlight);
      this.renderSelection();
    }

    showStation(station, popup = false) {
      if ((!this.map && !this.fallback) || !station) return;
      if (!this.points.has(station.telecode)) {
        this.status(`${station.name} · 未收录坐标`);
        return;
      }
      if (this.notice.textContent.endsWith("未收录坐标")) this.status();
      if (this.fallback) {
        const view = this.fallback.view;
        this.animateFallback({lon: station.lon, lat: station.lat,
          scale: Math.max(view.scale, 7000), offsetX: 0, offsetY: -70});
      } else {
        this.map.easeTo({center: [station.lon, station.lat], zoom: Math.max(7, this.map.getZoom()),
          duration: 450, offset: [0, -105]});
      }
      if (popup) this.popup(station);
    }

    popup(station) {
      if (this.fallback) return this.fallbackPopup(station);
      if (!this.map) return;
      this.currentPopup?.remove();
      const container = document.createElement("div");
      container.className = "popup-station";
      const title = document.createElement("strong");
      title.textContent = station.name;
      container.append(title);
      const info = document.createElement("p");
      info.textContent = [station.province, station.telecode, station.types.map(type =>
        type === "numbered" ? "数字车次" : type).join(" / ")].join(" · ");
      container.append(info);
      for (const [field, text] of [["from", "设为出发"], ["to", "设为到达"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "station-action";
        button.textContent = text;
        button.addEventListener("click", () => {
          this.handlers.station(station, field);
          this.currentPopup?.remove();
        });
        container.append(button);
      }
      this.currentPopup = new scope.maplibregl.Popup({closeButton: true, maxWidth: "270px", offset: 10})
        .setLngLat([station.lon, station.lat]).setDOMContent(container).addTo(this.map);
    }

    pick(event) {
      if (!this.map.getLayer("station")) return;
      const {x, y} = event.point;
      const hits = this.map.queryRenderedFeatures([[x - 5, y - 5], [x + 5, y + 5]],
        {layers: ["station", "selected-base", "line"]});
      const stationHits = hits.filter(feature => feature.layer.id === "station");
      if (stationHits.length) {
        const distanceToClick = feature => {
          const point = this.map.project(feature.geometry.coordinates);
          return Math.hypot(point.x - x, point.y - y);
        };
        stationHits.sort((a, b) => distanceToClick(a) - distanceToClick(b));
        return this.popup(this.points.get(stationHits[0].properties.code));
      }
      if (hits.some(feature => feature.layer.id === "selected-base") && this.selection?.route) {
        this.handlers.route(this.selection.route);
        return;
      }
      const line = hits.find(feature => feature.layer.id === "line");
      if (line) this.handlers.line(line.properties.name);
    }

    refreshPoints() {
      if (this.fallback) return this.drawFallback();
      const map = this.map;
      const source = map?.getSource("rail-points");
      if (!source) return;
      const bounds = map.getBounds();
      const selected = this.selectedStationCodes();
      const list = map.getZoom() >= 6 ? this.data.stations : this.hubs;
      const visible = new Set(list.filter(s => s.types.some(type => this.allowed.has(type)) &&
        bounds.contains([s.lon, s.lat])).map(s => s.telecode));
      for (const code of selected) visible.add(code);
      source.setData({type: "FeatureCollection", features: [...visible].map(code => this.points.get(code)).filter(Boolean)
        .map(s => ({type: "Feature", geometry: {type: "Point", coordinates: [s.lon, s.lat]},
          properties: {code: s.telecode, name: s.name, hub: s.is_hub, marked: selected.has(s.telecode)}}))});
    }

    setPins(codes) { this.pins = codes; this.refreshPoints(); }

    setTypeFilter(allowed) {
      this.allowed = allowed;
      if (this.fallback) return this.drawFallback();
      const map = this.map;
      if (!map?.getLayer("line")) return;
      const group = allowed === scope.RailRoutes.typeFilters.high ? "high" : "conventional";
      const filter = allowed === scope.RailRoutes.typeFilters.all ? null : ["==", ["get", "group"], group];
      for (const layer of ["line", "line-glow"]) map.setFilter(layer, filter);
      this.refreshPoints();
    }

    setHighlight(preferences) {
      this.highlight = preferences;
      const {width, opacity} = preferences;
      if (this.fallback) return this.drawFallback();
      const map = this.map;
      if (!map?.getLayer("selected-base")) return;
      for (const [layer, lineWidth, multiplier] of [
        ["selected-base", width, 1], ["selected-glow", width * 2 + 4, .85],
        ["selected-pulse", Math.max(.6, width * .55), 1]
      ]) {
        map.setPaintProperty(layer, "line-width", lineWidth);
        map.setPaintProperty(layer, "line-opacity", ["*", ["get", "emphasis"], opacity / 100 * multiplier]);
      }
    }

    setSelection(path, label, route = null, fit = true, legIndex = null) {
      this.selection = path?.length ? {path, label, route, legIndex} : null;
      this.renderSelection();
      if (this.fallback && this.selection && fit) {
        const coords = path.map(code => this.points.get(code)).filter(Boolean);
        if (coords.length > 1) this.fitFallback(coords);
      }
      if (this.map && this.selection && fit) {
        const coords = path.map(code => this.points.get(code)).filter(Boolean);
        if (coords.length > 1) {
          const bounds = new scope.maplibregl.LngLatBounds();
          coords.forEach(s => bounds.extend([s.lon, s.lat]));
          const small = window.innerWidth <= 620;
          const bottom = Math.min(window.innerHeight * .4, document.getElementById("panel").offsetHeight + 50);
          this.map.fitBounds(bounds, {padding: {top: small ? 135 : 100, left: small ? 25 : 65,
            right: small ? 45 : 80, bottom},
            maxZoom: 9, duration: 600});
        }
      }
    }

    selectionPaths() {
      const selected = this.selection;
      if (!selected) return [];
      if (!selected.route) return [{path: selected.path, color: selected.label || colors.G, emphasis: 1}];
      return selected.route.legPaths.map((path, i) => ({path, color: legColors[i],
        emphasis: selected.legIndex == null || selected.legIndex === i ? 1 : .18}))
        .sort((a, b) => a.emphasis - b.emphasis);
    }

    selectedStationCodes() {
      const selected = this.selection;
      const activePath = selected?.legIndex == null ? selected?.path : selected.route.legPaths[selected.legIndex];
      return new Set([...(activePath || []), ...this.pins]);
    }

    renderSelection() {
      if (this.fallback) {
        this.drawFallback();
        const fb = this.fallback;
        if (this.selection && !fb.animation && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
          fb.animation = setInterval(() => {
            if (!this.selection || document.hidden) return;
            fb.dash = (fb.dash + 1) % 8;
            this.drawFallback();
          }, 120);
        } else if (!this.selection && fb.animation) {
          clearInterval(fb.animation);
          fb.animation = null;
        }
        return;
      }
      const map = this.map;
      const source = map?.getSource("selected-rail");
      if (!source) return;
      source.setData({type: "FeatureCollection", features: this.selectionPaths().flatMap(({path, color, emphasis}) =>
        lineFeatures(path.map(code => this.points.get(code)), {color, emphasis}))});
      map.setPaintProperty("line", "line-opacity", this.selection ? 0.16 : 0.35);
      map.setPaintProperty("line-glow", "line-opacity", this.selection ? 0.12 : 0.3);
      this.refreshPoints();
      if (!this.animation && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const pattern = [[0, 4, 1], [0.6, 4, 0.4], [1, 4, 0], [0, 0.6, 1, 3.4],
          [0, 1.3, 1, 2.7], [0, 2, 1, 2], [0, 2.7, 1, 1.3], [0, 3.4, 1, 0.6]];
        this.animation = setInterval(() => {
          if (this.selection && map.getLayer("selected-pulse") && !document.hidden) {
            map.setPaintProperty("selected-pulse", "line-dasharray", pattern[Math.floor(performance.now() / 95) % pattern.length]);
          }
        }, 95);
      }
    }

    // ---- Local Canvas 2D map (used when WebGL cannot start) ----
    startFallback() {
      if (this.fallback) return;
      clearTimeout(this.watchdog);
      this.map = null;
      const canvas = document.createElement("canvas");
      canvas.className = "fallback-map";
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "全国铁路地图，本地渲染");
      const attribution = document.createElement("div");
      attribution.className = "fallback-attribution";
      attribution.innerHTML = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> · <a href="https://zouzou.app/en/data" target="_blank" rel="noopener">Zouzou</a>';
      const rasterAttribution = document.createElement("span");
      attribution.prepend(rasterAttribution);
      const popup = document.createElement("div");
      popup.className = "fallback-popup";
      popup.hidden = true;
      this.container.replaceChildren(canvas, attribution, popup);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        this.status("当前浏览器无法启动地图。仍可查询车次和线路。");
        return;
      }
      this.fallback = {canvas, ctx, popup, popupStation: null, view: null, width: 0, height: 0,
        pointers: new Map(), drag: null, pinch: null, animation: null, viewAnimation: 0, dash: 0,
        tiles: new Map(), rasterNotice: "", rasterFrame: 0, rasterAttribution};
      for (const id of ["reset-north", "basemap", "locate", "zoom-in", "zoom-out"]) {
        document.getElementById(id).disabled = false;
      }
      this.bindFallback();
      new ResizeObserver(() => this.resizeFallback()).observe(this.container);
      this.updateLabel();
      this.status("电脑端已启用本地地图，线路和站点可正常查看。");
      this.resizeFallback();
      setTimeout(() => {
        if (this.notice.textContent.startsWith("电脑端已启用本地地图")) this.status();
      }, 4500);
      this.renderSelection();
    }

    clampScale(scale) { return Math.max(160, Math.min(90000, scale)); }

    chinaView() {
      const {width, height} = this.fallback;
      const small = width <= 620;
      const top = small ? 150 : 88, left = small ? 18 : 30, right = small ? 52 : 76;
      const bottom = document.getElementById("panel").offsetHeight + 24;
      const scale = Math.min((width - left - right) / radians(135.1 - 73.4),
        Math.max(180, height - top - bottom) / (mercatorY(54.3) - mercatorY(17.8)));
      return {lon: (73.4 + 135.1) / 2,
        lat: latitudeFromMercator((mercatorY(54.3) + mercatorY(17.8)) / 2),
        scale: this.clampScale(scale), offsetX: (left - right) / 2, offsetY: (top - bottom) / 2};
    }

    resizeFallback() {
      const fb = this.fallback;
      if (!fb) return;
      const width = this.container.clientWidth, height = this.container.clientHeight;
      if (!width || !height || (width === fb.width && height === fb.height && fb.view)) return;
      fb.width = width;
      fb.height = height;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      fb.dpr = dpr;
      fb.canvas.width = Math.round(width * dpr);
      fb.canvas.height = Math.round(height * dpr);
      if (!fb.view) fb.view = this.chinaView();
      this.drawFallback();
    }

    projectFallback(lon, lat, view = this.fallback.view) {
      const fb = this.fallback;
      return [fb.width / 2 + view.offsetX + (radians(lon) - radians(view.lon)) * view.scale,
        fb.height / 2 + view.offsetY - (mercatorY(lat) - mercatorY(view.lat)) * view.scale];
    }

    unprojectFallback(x, y, view = this.fallback.view) {
      const fb = this.fallback;
      return {lon: view.lon + (x - fb.width / 2 - view.offsetX) / view.scale * 180 / Math.PI,
        lat: latitudeFromMercator(mercatorY(view.lat) - (y - fb.height / 2 - view.offsetY) / view.scale)};
    }

    centerFallbackOn(geo, x, y, scale, offsets) {
      const fb = this.fallback;
      return {lon: geo.lon - (x - fb.width / 2 - offsets.offsetX) / scale * 180 / Math.PI,
        lat: latitudeFromMercator(mercatorY(geo.lat) + (y - fb.height / 2 - offsets.offsetY) / scale),
        scale, offsetX: offsets.offsetX, offsetY: offsets.offsetY};
    }

    animateFallback(target, duration = 450) {
      const fb = this.fallback;
      if (!fb) return;
      cancelAnimationFrame(fb.viewAnimation);
      const from = validView(fb.view) ? {...fb.view} : fb.lastView || this.chinaView();
      target = {offsetX: 0, offsetY: 0, ...target};
      if (!validView(target)) return this.drawFallback();
      if (!duration || matchMedia("(prefers-reduced-motion: reduce)").matches) {
        fb.view = target;
        return this.drawFallback();
      }
      const started = performance.now();
      const step = now => {
        const t = Math.min(1, (now - started) / duration);
        const eased = 1 - (1 - t) ** 3;
        fb.view = {lon: from.lon + (target.lon - from.lon) * eased,
          lat: from.lat + (target.lat - from.lat) * eased,
          scale: Math.exp(Math.log(from.scale) + (Math.log(target.scale) - Math.log(from.scale)) * eased),
          offsetX: from.offsetX + (target.offsetX - from.offsetX) * eased,
          offsetY: from.offsetY + (target.offsetY - from.offsetY) * eased};
        this.drawFallback();
        if (t < 1) fb.viewAnimation = requestAnimationFrame(step);
      };
      fb.viewAnimation = requestAnimationFrame(step);
    }

    fitFallback(coords) {
      const fb = this.fallback;
      const small = window.innerWidth <= 620;
      const top = small ? 135 : 100, left = small ? 25 : 65, right = small ? 45 : 80;
      const bottom = Math.min(window.innerHeight * .4, document.getElementById("panel").offsetHeight + 50);
      const lons = coords.map(s => s.lon), lats = coords.map(s => s.lat);
      const lonSpan = Math.max(radians(Math.max(...lons) - Math.min(...lons)), 0.001);
      const latSpan = Math.max(mercatorY(Math.max(...lats)) - mercatorY(Math.min(...lats)), 0.001);
      const scale = this.clampScale(Math.min((fb.width - left - right) / lonSpan,
        (fb.height - top - bottom) / latSpan, 42000));
      this.animateFallback({lon: (Math.max(...lons) + Math.min(...lons)) / 2,
        lat: latitudeFromMercator((mercatorY(Math.max(...lats)) + mercatorY(Math.min(...lats))) / 2),
        scale, offsetX: (left - right) / 2, offsetY: (top - bottom) / 2}, 600);
    }

    fallbackGroup() {
      return this.allowed === scope.RailRoutes.typeFilters.all ? null :
        this.allowed === scope.RailRoutes.typeFilters.high ? "high" : "conventional";
    }

    visibleFallbackStations() {
      const fb = this.fallback;
      const selected = this.selectedStationCodes();
      const list = fb.view.scale >= 5200 ? this.data.stations : this.hubs;
      const visible = new Map();
      for (const station of list) {
        if (!station.types.some(type => this.allowed.has(type))) continue;
        const [x, y] = this.projectFallback(station.lon, station.lat);
        if (x >= -20 && x <= fb.width + 20 && y >= -20 && y <= fb.height + 20) {
          visible.set(station.telecode, station);
        }
      }
      for (const code of selected) {
        const station = this.points.get(code);
        if (station) visible.set(code, station);
      }
      return [...visible.values()];
    }

    fallbackTiles(template, maxZoom) {
      const fb = this.fallback;
      const {view, width, height, tiles} = fb;
      const worldSize = 2 * Math.PI * view.scale;
      const z = Math.max(0, Math.min(maxZoom, Math.floor(Math.log2(worldSize / 256))));
      const count = 2 ** z, size = worldSize / count;
      const originX = width / 2 + view.offsetX - (radians(view.lon) + Math.PI) * view.scale;
      const originY = height / 2 + view.offsetY + (mercatorY(view.lat) - Math.PI) * view.scale;
      const firstX = Math.floor(-originX / size), lastX = Math.ceil((width - originX) / size);
      const firstY = Math.max(0, Math.floor(-originY / size));
      const lastY = Math.min(count, Math.ceil((height - originY) / size));
      const visible = [];
      for (let y = firstY; y < lastY; y++) for (let x = firstX; x < lastX; x++) {
        const wrappedX = ((x % count) + count) % count;
        const url = template.replace("{z}", z).replace("{y}", y).replace("{x}", wrappedX);
        let tile = tiles.get(url);
        if (!tile || (tile.failed && Date.now() > tile.retryAt)) {
          const image = new Image();
          tile = {image};
          const done = ready => {
            clearTimeout(timeout);
            image.onload = image.onerror = null;
            tile.ready = ready;
            tile.failed = !ready;
            tile.retryAt = Date.now() + 60_000;
            if (!fb.rasterFrame) fb.rasterFrame = requestAnimationFrame(() => {
              fb.rasterFrame = 0;
              this.drawFallback();
            });
          };
          const timeout = setTimeout(() => done(false), 10_000);
          image.onload = () => done(true);
          image.onerror = () => done(false);
          image.src = url;
        }
        tiles.delete(url);
        tiles.set(url, tile);
        const left = Math.round(originX + x * size), top = Math.round(originY + y * size);
        visible.push({tile, rect: [left, top, Math.round(originX + (x + 1) * size) - left,
          Math.round(originY + (y + 1) * size) - top]});
      }
      while (tiles.size > 192) tiles.delete(tiles.keys().next().value);
      return visible;
    }

    drawFallbackRaster() {
      if (!navigator.onLine) {
        this.fallback.rasterAttribution.textContent = "";
        return;
      }
      const fb = this.fallback;
      const mixed = this.mode === "mixed";
      const satellite = this.mode === "dark" ? [] : this.fallbackTiles(imagery, 19);
      const lights = mixed ? this.fallbackTiles(nightLights, 8) : [];
      const failed = [...satellite, ...lights].some(({tile}) => tile.failed);
      const drawSatellite = satellite.some(({tile}) => tile.ready) &&
        (!lights.length || lights.some(({tile}) => tile.ready) || !lights.every(({tile}) => tile.failed));
      const notice = failed ? (drawSatellite ? "部分夜景瓦片加载失败，缺失区域显示本地轮廓。" :
        "卫星夜景瓦片加载失败，已显示本地轮廓和铁路。") : "";
      if (notice) {
        if (this.notice.textContent !== notice && !this.notice.textContent.endsWith("未收录坐标")) this.status(notice);
      } else if (fb.rasterNotice && this.notice.textContent === fb.rasterNotice) this.status();
      fb.rasterNotice = notice;
      fb.rasterAttribution.textContent = drawSatellite ?
        (mixed ? "影像 © Esri · 夜间灯光 © NASA / Esri · " : "影像 © Esri · ") : "";
      if (!drawSatellite) return;
      const {ctx} = fb;
      ctx.save();
      if (lights.some(({tile}) => tile.failed)) {
        ctx.beginPath();
        ctx.rect(0, 0, fb.width, fb.height);
        for (const {tile, rect} of lights) if (tile.failed) ctx.rect(...rect);
        ctx.clip("evenodd");
      }
      for (const {tile, rect} of satellite) if (tile.ready) {
        ctx.drawImage(tile.image, ...rect);
        if (mixed) {
          ctx.fillStyle = "rgba(4,13,27,0.60)";
          ctx.fillRect(...rect);
        }
      }
      if (mixed) {
        ctx.beginPath();
        for (const {tile, rect} of satellite) if (tile.ready) ctx.rect(...rect);
        ctx.clip();
        ctx.globalCompositeOperation = "screen";
        ctx.globalAlpha = .56;
        for (const {tile, rect} of lights) if (tile.ready) ctx.drawImage(tile.image, ...rect);
      }
      ctx.restore();
    }

    drawFallback() {
      const fb = this.fallback;
      if (!fb?.width || !fb.height) return;
      // Keep a separate snapshot so even in-place corruption can be undone before projection.
      if (!validView(fb.view)) fb.view = fb.lastView || this.chinaView();
      fb.lastView = {...fb.view};
      const {ctx, width, height} = fb;
      ctx.setTransform(fb.dpr, 0, 0, fb.dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      // Graticule
      ctx.strokeStyle = "rgba(91,183,222,0.07)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let lon = 70; lon <= 140; lon += 10) {
        const [x1, y1] = this.projectFallback(lon, 0), [x2, y2] = this.projectFallback(lon, 60);
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      }
      for (let lat = 10; lat <= 60; lat += 10) {
        const [x1, y1] = this.projectFallback(60, lat), [x2, y2] = this.projectFallback(150, lat);
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      }
      ctx.stroke();
      // China outline from the bundled local geometry
      ctx.beginPath();
      for (const ring of this.outlineRings) {
        ring.forEach(([lon, lat], index) => {
          const [x, y] = this.projectFallback(lon, lat);
          if (index) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        });
        ctx.closePath();
      }
      ctx.fillStyle = this.mode === "dark" ? "rgba(11,26,42,0.9)" : "rgba(16,35,54,0.88)";
      ctx.fill("evenodd");
      ctx.strokeStyle = "#396580";
      ctx.lineWidth = 1;
      ctx.stroke();
      this.drawFallbackRaster();
      // Rail network: glow pass, then core pass
      const group = this.fallbackGroup();
      const lines = this.fallbackLines.filter(line => !group || line.group === group);
      for (const [lineWidth, alpha] of [[3.2, this.selection ? 0.08 : 0.16],
          [1.1, this.selection ? 0.2 : 0.42]]) {
        ctx.lineWidth = lineWidth;
        for (const line of lines) {
          ctx.strokeStyle = line.color;
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          for (const segment of line.segments) {
            segment.forEach((station, index) => {
              const [x, y] = this.projectFallback(station.lon, station.lat);
              if (index) ctx.lineTo(x, y); else ctx.moveTo(x, y);
            });
          }
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      // Selected line / route
      for (const {path, color, emphasis} of this.selectionPaths()) {
        const features = lineFeatures(path.map(code => this.points.get(code)), {});
        const trace = () => {
          ctx.beginPath();
          for (const {geometry} of features) {
            geometry.coordinates.forEach(([lon, lat], index) => {
              const [x, y] = this.projectFallback(lon, lat);
              if (index) ctx.lineTo(x, y); else ctx.moveTo(x, y);
            });
          }
        };
        const {width: highlightWidth, opacity} = this.highlight;
        ctx.setLineDash([]);
        ctx.strokeStyle = color;
        ctx.globalAlpha = opacity / 100 * .85 * emphasis;
        ctx.lineWidth = highlightWidth * 2 + 4;
        trace(); ctx.stroke();
        ctx.globalAlpha = opacity / 100 * emphasis;
        ctx.lineWidth = highlightWidth;
        trace(); ctx.stroke();
        ctx.strokeStyle = "#f4fdff";
        ctx.lineWidth = Math.max(.6, highlightWidth * .55);
        ctx.setLineDash([2, 6]);
        ctx.lineDashOffset = -fb.dash;
        trace(); ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
      // Stations and labels
      const selected = this.selectedStationCodes();
      const stations = this.visibleFallbackStations();
      for (const station of stations) {
        const [x, y] = this.projectFallback(station.lon, station.lat);
        const marked = selected.has(station.telecode);
        ctx.beginPath();
        ctx.arc(x, y, marked || station.is_hub ? 6 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = marked || station.is_hub ? "rgba(40,207,255,0.22)" : "rgba(40,207,255,0.16)";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y, marked ? 4.2 : station.is_hub ? 3.2 : 2.2, 0, Math.PI * 2);
        ctx.fillStyle = marked ? "#ffffff" : station.is_hub ? "#dffaff" : "#8fc7df";
        ctx.fill();
        ctx.strokeStyle = "#195776";
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
      if (fb.view.scale >= 1700) {
        const ranked = [...stations].sort((a, b) =>
          Number(selected.has(b.telecode)) - Number(selected.has(a.telecode)) ||
          Number(b.is_hub) - Number(a.is_hub));
        const occupied = new Set();
        ctx.font = "11px 'PingFang SC', 'Microsoft YaHei', sans-serif";
        ctx.textAlign = "left";
        let drawn = 0;
        for (const station of ranked) {
          if (drawn >= 220) break;
          const marked = selected.has(station.telecode);
          if (!marked && !station.is_hub && fb.view.scale < 5200) continue;
          const [x, y] = this.projectFallback(station.lon, station.lat);
          const key = `${Math.round(x / 72)},${Math.round(y / 18)}`;
          if (!marked && occupied.has(key)) continue;
          occupied.add(key);
          ctx.strokeStyle = "#071a2d";
          ctx.lineWidth = 3;
          ctx.strokeText(station.name, x + 7, y - 6);
          ctx.fillStyle = "#dcf4ff";
          ctx.fillText(station.name, x + 7, y - 6);
          drawn++;
        }
      }
      if (fb.popupStation) this.positionFallbackPopup();
    }

    fallbackPopup(station) {
      const fb = this.fallback;
      fb.popupStation = station;
      const title = document.createElement("strong");
      title.textContent = station.name;
      const info = document.createElement("p");
      info.textContent = [station.province, station.telecode, station.types.map(type =>
        type === "numbered" ? "数字车次" : type).join(" / ")].join(" · ");
      const close = document.createElement("button");
      close.type = "button";
      close.className = "fallback-popup-close";
      close.setAttribute("aria-label", "关闭");
      close.textContent = "×";
      close.addEventListener("click", () => this.hideFallbackPopup());
      fb.popup.replaceChildren(close, title, info);
      for (const [field, text] of [["from", "设为出发"], ["to", "设为到达"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "station-action";
        button.textContent = text;
        button.addEventListener("click", () => {
          this.handlers.station(station, field);
          this.hideFallbackPopup();
        });
        fb.popup.append(button);
      }
      fb.popup.hidden = false;
      this.positionFallbackPopup();
    }

    hideFallbackPopup() {
      if (!this.fallback) return;
      this.fallback.popup.hidden = true;
      this.fallback.popupStation = null;
    }

    positionFallbackPopup() {
      const fb = this.fallback;
      if (!fb.popupStation || fb.popup.hidden) return;
      const [x, y] = this.projectFallback(fb.popupStation.lon, fb.popupStation.lat);
      const popupWidth = fb.popup.offsetWidth || 240;
      const popupHeight = fb.popup.offsetHeight || 110;
      fb.popup.style.left = `${Math.max(10, Math.min(fb.width - popupWidth - 10, x - popupWidth / 2))}px`;
      const above = y - popupHeight - 14;
      fb.popup.style.top = `${above >= 90 ? above : Math.min(fb.height - popupHeight - 10, y + 14)}px`;
    }

    pickFallback(x, y) {
      let nearest = null, nearestDistance = 13;
      for (const station of this.visibleFallbackStations()) {
        const [sx, sy] = this.projectFallback(station.lon, station.lat);
        const distance = Math.hypot(sx - x, sy - y);
        if (distance < nearestDistance) { nearest = station; nearestDistance = distance; }
      }
      if (nearest) return this.fallbackPopup(nearest);
      const pathDistance = segments => {
        let best = Infinity;
        for (const segment of segments) {
          let previous = null;
          for (const station of segment) {
            const point = this.projectFallback(station.lon, station.lat);
            if (previous) best = Math.min(best, segmentDistance(x, y, previous[0], previous[1], point[0], point[1]));
            previous = point;
          }
        }
        return best;
      };
      if (this.selection?.route) {
        const stations = this.selection.path.map(code => this.points.get(code)).filter(Boolean);
        if (pathDistance([stations]) <= 8) return this.handlers.route(this.selection.route);
      }
      const group = this.fallbackGroup();
      let bestLine = null, bestDistance = 8;
      for (const line of this.fallbackLines) {
        if (group && line.group !== group) continue;
        const distance = pathDistance(line.segments);
        if (distance < bestDistance) { bestLine = line; bestDistance = distance; }
      }
      if (bestLine) return this.handlers.line(bestLine.name);
      this.hideFallbackPopup();
    }

    bindFallback() {
      const fb = this.fallback;
      const canvas = fb.canvas;
      canvas.addEventListener("pointerdown", event => {
        cancelAnimationFrame(fb.viewAnimation);
        canvas.setPointerCapture(event.pointerId);
        fb.pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
        if (fb.pointers.size === 1) {
          fb.drag = {x: event.clientX, y: event.clientY, lon: fb.view.lon, lat: fb.view.lat,
            time: performance.now(), moved: false};
          fb.pinch = null;
        } else if (fb.pointers.size === 2) {
          const [a, b] = [...fb.pointers.values()];
          fb.pinch = {distance: Math.hypot(a.x - b.x, a.y - b.y),
            mid: {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}, view: {...fb.view}};
          fb.drag = null;
        }
        canvas.style.cursor = "grabbing";
      });
      canvas.addEventListener("pointermove", event => {
        if (!fb.pointers.has(event.pointerId)) return;
        fb.pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
        if (fb.pinch && fb.pointers.size >= 2) {
          const [a, b] = [...fb.pointers.values()];
          const mid = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
          const rect = canvas.getBoundingClientRect();
          const geo = this.unprojectFallback(fb.pinch.mid.x - rect.left, fb.pinch.mid.y - rect.top, fb.pinch.view);
          const scale = this.clampScale(fb.pinch.view.scale *
            Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, fb.pinch.distance));
          fb.view = this.centerFallbackOn(geo, mid.x - rect.left, mid.y - rect.top, scale, fb.pinch.view);
          this.drawFallback();
          return;
        }
        if (!fb.drag) return;
        const dx = event.clientX - fb.drag.x, dy = event.clientY - fb.drag.y;
        if (Math.hypot(dx, dy) > 4) fb.drag.moved = true;
        if (!fb.drag.moved) return;
        fb.view = {...fb.view,
          lon: Math.max(40, Math.min(170, fb.drag.lon - dx / fb.view.scale * 180 / Math.PI)),
          lat: Math.max(-60, Math.min(75,
            latitudeFromMercator(mercatorY(fb.drag.lat) + dy / fb.view.scale)))};
        this.drawFallback();
      });
      const release = event => {
        const wasDrag = fb.drag;
        fb.pointers.delete(event.pointerId);
        if (fb.pointers.size < 2) fb.pinch = null;
        if (!fb.pointers.size) {
          fb.drag = null;
          canvas.style.cursor = "grab";
          if (wasDrag && !wasDrag.moved && performance.now() - wasDrag.time < 600) {
            const rect = canvas.getBoundingClientRect();
            this.pickFallback(event.clientX - rect.left, event.clientY - rect.top);
          }
        }
      };
      canvas.addEventListener("pointerup", release);
      canvas.addEventListener("pointercancel", release);
      canvas.addEventListener("wheel", event => {
        event.preventDefault();
        cancelAnimationFrame(fb.viewAnimation);
        const rect = canvas.getBoundingClientRect();
        const x = event.clientX - rect.left, y = event.clientY - rect.top;
        const geo = this.unprojectFallback(x, y);
        const factor = Math.max(.5, Math.min(2, Math.exp(-event.deltaY * 0.0015)));
        fb.view = this.centerFallbackOn(geo, x, y, this.clampScale(fb.view.scale * factor), fb.view);
        this.drawFallback();
      }, {passive: false});
      // Double-click / double-tap zoom stays off, matching the WebGL map.
      canvas.addEventListener("dblclick", event => event.preventDefault());
    }

    home() {
      if (this.fallback) return this.animateFallback(this.chinaView());
      this.map?.easeTo({center: angle, zoom: 3.2, bearing: 0, pitch: 0, duration: 500});
    }
    north() { if (!this.fallback) this.map?.easeTo({bearing: 0, pitch: 0}); }
    zoom(amount) {
      if (this.fallback) {
        const view = this.fallback.view;
        return this.animateFallback({...view, scale: this.clampScale(view.scale * 2 ** amount)}, 260);
      }
      if (this.map) this.map.easeTo({zoom: this.map.getZoom() + amount});
    }
  }

  scope.RailwayMap = RailwayMap;
  scope.railLineColor = lineColor;
  scope.railLegColors = legColors;
})(globalThis);
