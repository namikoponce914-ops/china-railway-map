"use strict";

const $ = id => document.getElementById(id);
const routesAPI = globalThis.RailRoutes;
const el = (tag, copy, className) => {
  const node = document.createElement(tag);
  if (copy != null) node.textContent = copy;
  if (className) node.className = className;
  return node;
};
const amount = value => value == null ? "未查询到" : `¥${value.toFixed(1)}`;
const duration = value => `${Math.floor(value / 60)}小时${String(value % 60).padStart(2, "0")}分`;
const overnight = days => days === 1 ? "次日到达" : `第 ${days + 1} 天到达`;
const hasCoordinates = station => Number.isFinite(station?.lat) && Number.isFinite(station?.lon);
const serviceName = {high: "高铁动车", conventional: "普速", mixed: "高铁动车 + 普速"};

function createSheet() {
  const dashboard = $("dashboard"), panel = $("panel"), body = $("panel-body"), handle = $("sheet-handle");
  const collapsed = $("panel-collapse"), expanded = $("panel-expand");
  const limits = () => {
    const height = dashboard.clientHeight;
    const bottom = Math.ceil(document.querySelector(".status").getBoundingClientRect().height) + 12;
    return {height, bottom, max: height - bottom, min: $("sheet-head").offsetHeight + 2};
  };
  let height = 0, drag, mode = "partial";
  function size(next, bounds = limits()) {
    const {min, max, bottom, height: viewHeight} = bounds;
    height = Math.max(min, Math.min(max, next));
    dashboard.style.setProperty("--sheet-height", `${height}px`);
    dashboard.style.setProperty("--sheet-bottom", `${bottom}px`);
    body.hidden = height <= min;
    panel.classList.toggle("collapsed", body.hidden);
    collapsed.disabled = body.hidden;
    expanded.disabled = height >= max;
    const percent = value => String(Math.round(100 * value / viewHeight));
    handle.setAttribute("aria-valuemin", percent(min));
    handle.setAttribute("aria-valuemax", percent(max));
    handle.setAttribute("aria-valuenow", percent(height));
  }
  function resize() {
    const bounds = limits();
    size(mode === "collapsed" ? bounds.min : mode === "expanded" ? bounds.max : height || bounds.height * .35, bounds);
  }
  collapsed.addEventListener("click", () => { mode = "collapsed"; resize(); handle.focus(); });
  expanded.addEventListener("click", () => { mode = "expanded"; resize(); handle.focus(); });
  handle.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    drag = {pointer: event.pointerId, y: event.clientY, height, bounds: limits()};
    handle.setPointerCapture(event.pointerId);
  });
  const followPointer = event => {
    if (drag?.pointer !== event.pointerId) return;
    if (event.type === "pointerup" && event.clientY === drag.y) return;
    mode = "partial";
    size(drag.height + drag.y - event.clientY, drag.bounds);
  };
  handle.addEventListener("pointermove", followPointer);
  handle.addEventListener("pointerup", followPointer);
  handle.addEventListener("lostpointercapture", () => { drag = null; });
  handle.addEventListener("keydown", event => {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const bounds = limits();
    mode = event.key === "Home" ? "collapsed" : event.key === "End" ? "expanded" : "partial";
    const next = mode === "collapsed" ? bounds.min : mode === "expanded" ? bounds.max :
      height + (event.key === "ArrowUp" ? 20 : -20);
    size(next, bounds);
  });
  new ResizeObserver(resize).observe(document.querySelector(".status"));
  window.addEventListener("resize", resize);
  resize();
  return function reveal() {
    if (!body.hidden) return;
    mode = "partial";
    size(limits().height * .35);
  };
}

function bindHighlight(map) {
  const fields = [["highlight-width", "width", " px"], ["highlight-opacity", "opacity", "%"]];
  const key = "railway-highlight";
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch { /* Storage may be unavailable. */ }
  function update(persist) {
    const current = {};
    for (const [id, name, unit] of fields) {
      current[name] = Number($(id).value);
      $(id + "-value").value = current[name] + unit;
    }
    map.setHighlight(current);
    if (persist) {
      try { localStorage.setItem(key, JSON.stringify(current)); } catch { /* The current style still applies. */ }
    }
  }
  for (const [id, name] of fields) {
    if (Number.isFinite(saved?.[name])) $(id).value = saved[name];
    $(id).addEventListener("input", () => update(true));
  }
  update(false);
}

// Promise.all preserves the build order even when later parts arrive first.
function mergeRailShards(parts) {
  const {core, stations, fareTables} = Object.assign({}, ...parts);
  const collect = key => parts.flatMap(part => part[key] ?? []);
  return {
    ...core, stations,
    timetable: {...core.timetable, trips: collect("trips")},
    fares: {...fareTables, pairs: collect("pairs"), rows: collect("rows")}
  };
}

class RailShardError extends Error {}

async function load() {
  const shards = {
  "./data/rail-core.json": "sha256-xJBdhKvg7qnyTTmXw6ln+Di487lKsOClY+0d7rNlCpU=",
  "./data/rail-stations.json": "sha256-Zexfp6xsRbT6dTz00zRimBKuW4AOFxw+ObKujfe8aSQ=",
  "./data/rail-fare-tables.json": "sha256-WDETokvdzW1wprNgQOOev4VLzPs44nWkaQ/jDn+NCX0=",
  "./data/rail-trips-01.json": "sha256-1J72L3/v0NU3ogXuSXn8Abd9UIwd6KzsXjzUVHKlIYk=",
  "./data/rail-trips-02.json": "sha256-iJpmjk62Q7fMHekRfZpttvZJwzkTQrFgJU/5GdHQ2mI=",
  "./data/rail-trips-03.json": "sha256-1tTPhYRzMJdmg+30xDX/WxNkaNdhwQgNao9LKBAmJqU=",
  "./data/rail-pairs-01.json": "sha256-jALdiRYXw92t1irhXkMtrL/ssFbYIJYSLW5JBFSL7lw=",
  "./data/rail-pairs-02.json": "sha256-ZkT4dyLX7IUGN4shcR6xx8v9EPoCZPjxn/0uha0uA64=",
  "./data/rail-rows-01.json": "sha256-RZ425soxOUvo5UIgRVRgqf36ESfHUMRufm7AYDpB2W0=",
  "./data/rail-rows-02.json": "sha256-h+JyQ3Z6DL/DRZLhBEYQoAxwley/51jPIyirQcrNU7s=",
  "./data/rail-rows-03.json": "sha256-KrcQmlj/YYvnohTzJiuOb1X+blcbt5bpNAy8fhk0gtM=",
  "./data/rail-rows-04.json": "sha256-vuXCFwushlVamwLg0gEqwiPRAcqyW0dz9r7EWFcW29c=",
  "./data/rail-rows-05.json": "sha256-gbY21UqYlxq1RbJnWDUf2EyTtr7HUo/aJmnWcUbOMog=",
  "./data/rail-rows-06.json": "sha256-dq1SepKPo1s9+oCaT4iHZZLcmW2WkfP25khYnJJZgZA=",
  "./data/rail-rows-07.json": "sha256-yurX+CgdKnmF0ZFdrWTVJtH2LhD0KtxJEu+ku0Y5tik=",
  "./data/rail-rows-08.json": "sha256-oT54T+2l5Yuxbc6uO24ZcKiWJUAqzPRF2q9UQQSMlAI="
};
  const parts = await Promise.all(Object.entries(shards).map(async ([path, integrity]) => {
    try {
      const response = await fetch(path, {integrity});
      if (!response.ok) throw new Error("HTTP " + response.status);
      return await response.json();
    } catch (cause) {
      throw new RailShardError("铁路数据分片 " + path.split("/").pop() + " 加载失败，请检查网络后刷新重试。", {cause});
    }
  }));
  return decodeRailData(mergeRailShards(parts));
}

if (typeof module !== "undefined") module.exports = mergeRailShards;

function tomorrowChina() {
  const today = new Intl.DateTimeFormat("sv-SE", {timeZone: "Asia/Shanghai"}).format(new Date());
  return routesAPI.dateAt(today, 1);
}

function createApp(data) {
  const searchable = data.stations;
  const planner = new routesAPI.Planner(searchable, data.lines, data.timetable, data.fares);
  const seats = Object.keys(data.seats).sort((a, b) => data.seats[a].order - data.seats[b].order);
  const seatLabel = seat => data.seats[seat].label;
  const fieldForSeat = seat => data.seats[seat] ? seat : seats.find(field => seatLabel(field) === seat);
  const stationCode = value => planner.names.get(value)?.telecode || value;
  const executionFares = new Map();
  if (Array.isArray(data.execution_fares)) for (const row of data.execution_fares) {
    if (!row || typeof row !== "object") continue;
    const pair = row.station_pair ?? row["站对"];
    const [from, to] = Array.isArray(pair) ? pair : typeof pair === "string" ? pair.split(/\s*[→—-]\s*/) : [];
    const start = stationCode(row.from_code ?? row.from ?? from);
    const end = stationCode(row.to_code ?? row.to ?? to);
    const train = row.train_code ?? row["车次"];
    const seat = fieldForSeat(row.seat_code ?? row.seat ?? row.seat_type ?? row["席别"]);
    const price = row.price ?? row.execution_price ?? row["执行价"];
    const source = row.source ?? row.website ?? row["来源网站"];
    const date = row.queried_at ?? row.query_date ?? row["查询日期"];
    const travelDate = row.train_date ?? data.fares[0]?.train_date;
    if (!start || !end || !train || !seat || !Number.isFinite(price) || price < 0 ||
        !["携程", "去哪儿", "携程/去哪儿"].includes(source) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{4}-\d{2}-\d{2}$/.test(travelDate)) continue;
    const key = [start, end, train, travelDate].join("|");
    if (!executionFares.has(key)) executionFares.set(key, []);
    executionFares.get(key).push({seat, price, source, date});
  }
  const student = $("student-ticket");
  const chosenSeats = new Map(), fareUpdates = new Map();
  const seatFor = (leg, route) => chosenSeats.get(route.id) || routesAPI.defaultSeat(leg);
  const selectedFare = (leg, route) => routesAPI.seatFare(leg, seatFor(leg, route), student.checked);
  const pricedRoutes = () => routeList.map(route => ({...route,
    cost: routesAPI.fareTotal(route.legs.map(leg => selectedFare(leg, route).value))}));
  const byLine = new Map(data.lines.map(line => [line.name, line]));
  const filter = $("service-filter");
  const allowedTypes = () => routesAPI.typeFilters[filter.value];
  const picked = {from: null, to: null};
  const suggestions = {};
  const places = Object.entries(data.places).map(([name, place]) => ({name, pinyin: place.pinyin, place: true,
    stations: place.stations.map(name => planner.names.get(name)).filter(Boolean)}));
  let map, activeLine = null, selectedRoute = null, selectedLeg = null, pathResult = null, generation = 0,
    routeList = [], activeQuery;
  let activeView = "network";
  let queryTimer;
  const loading = el("p", "正在查找线路…", "empty-state");
  loading.setAttribute("role", "status");
  loading.hidden = true;
  $("results").prepend(loading);
  const labelStation = code => planner.stations.get(code)?.name || code;
  $("date").value = tomorrowChina();
  $("coverage").textContent = `已收录 ${searchable.length.toLocaleString("zh-CN")} 个车站 · ${data.lines.length} 条线路 · 数据截至 ${data.config.dataAsOf}`;
  const revealSheet = createSheet();

  function changeView(view) {
    activeView = view;
    for (const id of ["network", "results"]) $(id).hidden = id !== view;
    for (const button of document.querySelectorAll("[data-view]")) {
      button.classList.toggle("current", button.dataset.view === view);
      button.setAttribute("aria-pressed", String(button.dataset.view === view));
    }
  }

  function renderLines() {
    const text = $("line-filter").value.trim().toLowerCase();
    const allowed = allowedTypes();
    const matches = data.lines.filter(line => line.name.toLowerCase().includes(text) &&
      routesAPI.lineTypes(line).some(type => allowed.has(type)));
    $("lines").replaceChildren();
    if (!matches.length) $("lines").append(el("p", "没有符合筛选条件的线路。", "empty-state"));
    for (const line of matches) {
      const button = el("button", null, "line-list-item");
      button.type = "button";
      button.setAttribute("aria-pressed", String(activeLine === line.name));
      const bar = el("i");
      bar.style.backgroundColor = railLineColor(line);
      const label = el("span", line.name);
      const meta = el("span", `${line.stations.length} 站`);
      button.append(bar, label, meta);
      button.addEventListener("click", () => selectLine(line.name, true));
      $("lines").append(button);
    }
  }

  function selectLine(name, toggle = false) {
    const line = byLine.get(name);
    if (!line) return;
    if (!toggle && activeLine === name && activeView === "network") return;
    activeLine = toggle && name === activeLine && activeView === "network" ? null : name;
    changeView("network");
    renderLines();
    const active = $("lines").querySelector("button[aria-pressed=true]");
    if (active && !$("panel-body").hidden) active.scrollIntoView({block: "nearest"});
    map.setSelection(activeLine ? line.stations.map(name => planner.names.get(name)?.telecode) : null,
      railLineColor(line), null, toggle);
  }

  function setEndpoint(endpoint, field) {
    picked[field] = endpoint;
    $(field).value = endpoint?.name || "";
    closeSuggestions(field);
    map.setPins(Object.values(picked).filter(s => s?.telecode).map(s => s.telecode));
  }

  function chooseEndpoint(endpoint, field, focusMap = false) {
    setEndpoint(endpoint, field);
    if (focusMap && endpoint?.telecode) map.showStation(endpoint);
    query();
  }

  function closeSuggestions(field) {
    $(field + "-matches").hidden = true;
    $(field).setAttribute("aria-expanded", "false");
    $(field).removeAttribute("aria-activedescendant");
  }

  function showSuggestions(field) {
    const input = $(field);
    const panel = $(field + "-matches");
    if (!input.value.trim()) {
      closeSuggestions(field);
      return;
    }
    const value = routesAPI.queryText(input.value);
    const matches = [...places.filter(place => [place.name, place.pinyin].some(key => key.startsWith(value))).slice(0, 6),
      ...routesAPI.findStations(searchable, value)];
    if (!matches.length) {
      closeSuggestions(field);
      return;
    }
    suggestions[field] = {matches, position: -1};
    panel.replaceChildren();
    matches.forEach((endpoint, i) => {
      const button = el("button");
      button.id = field + "-option-" + i;
      button.type = "button";
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", "false");
      const stationInfo = `车站 · ${endpoint.telecode}` + (hasCoordinates(endpoint) ? "" : " · 未收录坐标");
      button.append(el("span", endpoint.name), el("small", endpoint.place ? "地点 · 自动选站" : stationInfo));
      button.addEventListener("mousedown", event => event.preventDefault());
      button.addEventListener("click", () => chooseEndpoint(endpoint, field, true));
      panel.append(button);
    });
    panel.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  for (const field of ["from", "to"]) {
    const updateInput = event => {
      picked[field] = null;
      if (event.isComposing) {
        clearTimeout(queryTimer);
        showQueryLoading(false);
        closeSuggestions(field);
        return;
      }
      showSuggestions(field);
      query();
    };
    $(field).addEventListener("input", updateInput);
    $(field).addEventListener("compositionend", updateInput);
    $(field).addEventListener("focus", () => showSuggestions(field));
    $(field).addEventListener("blur", () => closeSuggestions(field));
    $(field).addEventListener("keydown", event => {
      if (event.key === "Escape") { closeSuggestions(field); return; }
      if ($(field + "-matches").hidden) return;
      const state = suggestions[field];
      if (!state?.matches.length) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        state.position = state.position < 0 ? (direction > 0 ? 0 : state.matches.length - 1) :
          (state.position + direction + state.matches.length) % state.matches.length;
        const id = field + "-option-" + state.position;
        $(field).setAttribute("aria-activedescendant", id);
        $(field + "-matches").querySelectorAll("button").forEach((button, i) =>
          button.setAttribute("aria-selected", String(i === state.position)));
        $(id).scrollIntoView({block: "nearest"});
      } else if (event.key === "Enter" && state.position >= 0) {
        event.preventDefault();
        chooseEndpoint(state.matches[state.position], field, true);
      }
    });
  }

  function resolve(field) {
    const value = routesAPI.queryText($(field).value);
    return picked[field] || places.find(place => place.name === value || place.pinyin === value) ||
      routesAPI.findStations(searchable, value)
      .find(s => [s.name, s.pinyin, s.telecode.toLowerCase(), ...(s.initials || [])].includes(value));
  }

  function describe(route) {
    if (!route) return null;
    const prices = route.legs.map(leg => selectedFare(leg, route).value);
    return {trains: route.legs.map(leg => leg.code), duration: route.duration,
      transfers: route.transfers, overnight: route.overnight, cost: routesAPI.fareTotal(prices),
      legs: route.legs.map(leg => ({train: leg.code, from: labelStation(leg.from), to: labelStation(leg.to),
        date: leg.travelDate, depart: routesAPI.clock(leg.depart), arrive: routesAPI.clock(leg.arrive),
        published_second: student.checked ? null : leg.fare?.price.ze_price ?? null,
        published_hard_seat: student.checked ? null : leg.fare?.price.yz_price ?? null})),
      connections: route.legs.slice(1).map((leg, i) => ({station: labelStation(leg.from),
        minutes: leg.depart - route.legs[i].arrive}))};
  }

  function analysisPayload(route) {
    const routes = pricedRoutes();
    const fast = planner.sort(routes, "fast")[0];
    const cheap = planner.sort(routes, "cheap").find(r => r.cost != null);
    const least = planner.sort(routes, "changes")[0];
    return {selected: describe(route), fastest: describe(fast), cheapest: describe(cheap), fewest: describe(least),
      student: student.checked};
  }

  function queryKey(route) {
    return [labelStation(route.legs[0].from), labelStation(route.legs.at(-1).to), activeQuery.day].join("_");
  }

  function showSummary() {
    const fastest = planner.sort(routeList, "fast")[0];
    const summary = $("summary-analysis");
    if (!fastest) { summary.hidden = true; return; }
    const result = (!student.checked && !chosenSeats.size && RailAI.fromCache(data.ai_analysis, queryKey(fastest), fastest.id)) ||
      RailAI.analyzeRouteLocal(analysisPayload(fastest));
    summary.replaceChildren(el("div", result.summary), el("small", result.source));
    summary.hidden = false;
  }

  function pickRoute(route, focus = true, legIndex = null) {
    selectedRoute = route.id;
    selectedLeg = legIndex;
    activeLine = null;
    map.setPins([route.legs[0].from, route.legs.at(-1).to]);
    if (activeView !== "results") changeView("results");
    $("cards").querySelectorAll(".route").forEach(card => {
      const selected = card.dataset.route === route.id;
      card.classList.toggle("selected", selected);
      card.querySelector("h3 button")?.setAttribute("aria-pressed", String(selected && legIndex == null));
      card.querySelectorAll(".leg-button").forEach((button, i) => {
        button.setAttribute("aria-pressed", String(selected && i === legIndex));
        button.classList.toggle("dimmed", selected && legIndex != null && i !== legIndex);
      });
    });
    map.setSelection(route.path, null, route, focus, legIndex);
  }

  function appendFare(card, route, segmentPrices) {
    const main = el("div", null, "fare");
    const total = el("strong");
    const basis = el("small");
    const recorded = [...new Set(route.legs.map(leg => leg.fare?.recorded_at).filter(Boolean))];
    basis.textContent = recorded.length ? "公布价 · 记录于 " + recorded.join(" / ") : "公布价 · 未查询到";
    const shared = seats.filter(seat => route.legs.every(leg => leg.fare?.price[seat] != null));
    const defaultSeats = [...new Set(route.legs.map(routesAPI.defaultSeat))];
    const commonDefault = defaultSeats.length === 1 && shared.includes(defaultSeats[0]) ? defaultSeats[0] : "";
    const selection = el("select");
    const control = el("label", "席别 ", "seat-select");
    if (!commonDefault) selection.append(new Option(shared.length ? "各程基础席别" : "未查询到共同席别", ""));
    for (const seat of shared) selection.append(new Option(seatLabel(seat), seat));
    selection.value = chosenSeats.get(route.id) || commonDefault;
    selection.disabled = !shared.length;
    control.append(selection);
    main.append(total, basis, control);
    card.append(main);

    const details = el("details", null, "fare-details");
    details.append(el("summary", "全部席别票价"));
    const seatRows = [];
    for (const leg of route.legs) {
      const group = el("section", null, "seat-group");
      const type = routesAPI.trainGroup(leg.type) === "high" ? "动车组" : "普速";
      group.append(el("h4", `${leg.code} · ${type} · ${labelStation(leg.from)} → ${labelStation(leg.to)}`));
      const listed = seats.filter(seat => leg.fare?.price[seat] != null);
      if (!listed.length) group.append(el("p", "未查询到"));
      for (const seat of listed) {
        const row = el("p", null, "seat-price");
        group.append(row);
        seatRows.push({leg, seat, row});
      }
      details.append(group);
    }
    const reference = el("p", null, "execution-fare");
    card.append(details, reference);
    const fares = route.legs.map(leg => leg.fare).filter(Boolean);
    if (route.legs.some(leg => leg.fare && leg.fare.train_date !== leg.travelDate)) {
      const days = [...new Set(fares.map(fare => fare.train_date))];
      card.append(el("p", `乘车日不同的分段参考 ${days.join(" / ")} 乘车日的同车次公布价。`));
    }
    function update() {
      const values = route.legs.map((leg, i) => {
        const fare = selectedFare(leg, route);
        const text = fare.value == null ? "该段未查询到" : amount(fare.value);
        const note = fare.note || (student.checked ? "学生票" : "");
        segmentPrices[i].textContent = [leg.code, seatLabel(seatFor(leg, route)), text, note].filter(Boolean).join(" · ");
        return fare.value;
      });
      const sum = routesAPI.fareTotal(values);
      const missing = route.legs.length > 1 ? "部分缺失（未查询到）" : "未查询到";
      total.textContent = (student.checked ? "学生票 " : "") + `合计 ${sum == null ? missing : amount(sum)}`;
      for (const {leg, seat, row} of seatRows) {
        const fare = routesAPI.seatFare(leg, seat, student.checked);
        row.textContent = [seatLabel(seat), amount(fare.value ?? fare.published), fare.note].filter(Boolean).join(" · ");
      }
      const references = route.legs.flatMap(leg => (executionFares.get([leg.from, leg.to, leg.code, leg.travelDate].join("|")) || [])
        .map(entry => `${entry.source} ${entry.date} · ${leg.code} ${seatLabel(entry.seat)} ${amount(entry.price)}`));
      reference.hidden = !references.length;
      reference.textContent = references.length ? `执行价参考 · ${references.join("；")}${student.checked ? "（全价参考）" : ""}` : "";
    }
    selection.addEventListener("change", () => {
      if (selection.value === commonDefault) chosenSeats.delete(route.id);
      else chosenSeats.set(route.id, selection.value);
      update();
      resetAnalysis();
      updateCheapest();
    });
    fareUpdates.set(route.id, update);
    update();
  }

  function cardFor(route, flags) {
    const card = el("article", null, "route");
    card.dataset.route = route.id;
    const title = el("h3");
    const show = el("button", route.legs.map(leg => leg.code).join(" → "));
    show.type = "button";
    show.setAttribute("aria-pressed", "false");
    show.addEventListener("click", () => pickRoute(route));
    const label = [serviceName[route.kind], ...flags].join(" · ");
    const badges = el("small", label);
    const lowest = el("span", " · 当前最低价", "lowest-fare");
    lowest.hidden = true;
    badges.append(lowest);
    title.append(show, badges);
    card.append(title);
    const endpoints = [[activeQuery.from, route.legs[0].from], [activeQuery.to, route.legs.at(-1).to]];
    const automatic = endpoints.filter(([endpoint]) => endpoint.place)
      .map(([endpoint, code]) => `${labelStation(code)}（地点：${endpoint.name}）`);
    if (automatic.length) card.append(el("p", `已为你选站：${automatic.join("、")}`, "station-choice"));
    const trip = el("dl", null, "itinerary");
    const segmentPrices = [];
    const daytime = value => routesAPI.clock(value) + (value >= 1440 ? ` +${Math.floor(value / 1440)}` : "");
    route.legs.forEach((leg, i) => {
      if (i) trip.append(el("dt", `${labelStation(leg.from)} 同站换乘`),
        el("dd", `等候 ${duration(leg.depart - route.legs[i - 1].arrive)}`));
      const days = Math.floor(leg.arrive / 1440) - Math.floor(leg.depart / 1440);
      const group = routesAPI.trainGroup(leg.type) === "high" ? "G/D/C" : "普速";
      const station = code => labelStation(code) + (hasCoordinates(planner.stations.get(code)) ? "" : "（未收录坐标）");
      const button = el("button", null, "leg-button");
      button.type = "button";
      button.style.setProperty("--leg-color", railLegColors[i]);
      const dot = el("i", null, "leg-dot");
      dot.setAttribute("aria-hidden", "true");
      button.append(dot, el("span", `${leg.code} · ${group} · ${station(leg.from)} → ${station(leg.to)}`),
        el("small", daytime(leg.depart) + "–" + daytime(leg.arrive) + " · " + duration(leg.arrive - leg.depart) +
          (days ? " · " + overnight(days) + " / 过夜" : " · 当日到达")));
      button.addEventListener("click", () => pickRoute(route, selectedRoute !== route.id, i));
      const segment = el("dt", null, "leg-row");
      segment.append(button);
      const price = el("dd", null, "segment-price");
      segmentPrices.push(price);
      trip.append(segment, price);
    });
    card.append(trip);
    const nights = Math.floor(route.arrive / 1440) - Math.floor(route.depart / 1440);
    card.append(el("p", `${duration(route.duration)} · ${route.km ? "约 " + route.km.toLocaleString("zh-CN") + " 公里" : "里程未核实"}` +
      (nights ? " · " + overnight(nights) + " / 过夜" : "")));
    appendFare(card, route, segmentPrices);
    trip.before(card.querySelector(".fare"));

    const details = el("div", null, "analysis");
    details.hidden = true;
    const ai = el("button", "AI 分析", "ai-button");
    ai.type = "button";
    ai.setAttribute("aria-expanded", "false");
    let ready = false;
    card.addEventListener("resetanalysis", () => {
      details.hidden = true;
      details.replaceChildren();
      ai.setAttribute("aria-expanded", "false");
      ai.disabled = false;
      ready = false;
    });
    ai.addEventListener("click", async () => {
      details.hidden = !details.hidden;
      ai.setAttribute("aria-expanded", String(!details.hidden));
      if (ready || details.hidden) return;
      details.textContent = "正在分析…";
      ai.disabled = true;
      const currentQuery = generation;
      const payload = analysisPayload(route);
      const analysis = (!student.checked && !chosenSeats.size &&
        RailAI.fromCache(data.ai_analysis, queryKey(route), route.id)) || RailAI.analyzeRouteLocal(payload);
      if (generation !== currentQuery) return;
      details.replaceChildren(el("div", analysis.text), el("small", analysis.source));
      if (generation === currentQuery && route.id === planner.sort(routeList, "fast")[0]?.id) {
        $("summary-analysis").replaceChildren(el("div", analysis.summary), el("small", analysis.source));
      }
      ready = true;
      ai.disabled = false;
    });
    card.append(ai, details);
    card.addEventListener("click", event => {
      if (!event.target.closest("button, details, label, select, .analysis")) pickRoute(route);
    });
    return card;
  }

  function resetAnalysis() {
    generation++;
    for (const card of $("cards").querySelectorAll(".route")) card.dispatchEvent(new Event("resetanalysis"));
    showSummary();
  }

  function updateCheapest() {
    const cheapest = planner.sort(pricedRoutes(), "cheap").find(route => route.cost != null);
    for (const card of $("cards").querySelectorAll(".route")) {
      card.querySelector(".lowest-fare").hidden = card.dataset.route !== cheapest?.id;
    }
  }

  function renderResults(focus = true) {
    const expandedFares = new Set([...$("cards").querySelectorAll(".fare-details[open]")]
      .map(details => details.closest(".route").dataset.route));
    $("cards").replaceChildren();
    fareUpdates.clear();
    $("leg-legend").hidden = true;
    $("result-options").hidden = routeList.length === 0;
    if (!routeList.length) {
      $("summary-analysis").hidden = true;
      if (pathResult) {
        $("result-status").textContent = "有线路连接，所选日期的发车或换乘时刻未核实。";
        const card = el("article", null, "route");
        card.append(el("h3", "线路参考"), el("p", pathResult.lines.join(" → ")),
          el("p", "未查询到可确认的车次、时刻和票价，请查 12306。"));
        $("cards").append(card);
        map.setSelection(pathResult.path);
      } else {
        $("result-status").textContent = "所选日期和列车类型下未找到可衔接的方案。";
        map.setSelection(null);
      }
      return;
    }

    const options = planner.options(pricedRoutes(), $("sort").value);
    const fastest = planner.sort(routeList, "fast")[0];
    const fewest = planner.sort(routeList, "changes")[0];
    const shown = options.map(r => planner.decorate(r));
    const direct = shown.filter(route => !route.transfers).length;
    const changes = shown.length - direct;
    const maxLegs = Math.max(0, ...shown.map(route => route.legs.length));
    if (maxLegs > 1) {
      $("leg-legend").replaceChildren(...railLegColors.slice(0, maxLegs).map((color, i) => {
        const item = el("span");
        const swatch = el("i");
        swatch.style.setProperty("--light", color);
        item.append(swatch, document.createTextNode(`第 ${i + 1} 程`));
        return item;
      }));
      $("leg-legend").hidden = false;
    }
    const short = shown.length < 3 ? "。所选日期的时刻快照未找到更多可衔接的方案" : "";
    $("result-status").textContent = `${activeQuery.from.name} → ${activeQuery.to.name} · ${direct} 条直达 · ${changes} 条不同换乘方案${short}`;
    showSummary();
    for (const [i, route] of shown.entries()) {
      if (i === 0 && direct) $("cards").append(el("h3", "直达车次", "result-group"));
      if (i === direct && changes) $("cards").append(el("h3", "换乘方案", "result-group"));
      const flags = [];
      if (route.id === fastest.id) flags.push("最快");
      if (route.id === fewest.id) flags.push("最少换乘");
      const card = cardFor(route, flags);
      card.querySelector(".fare-details").open = expandedFares.has(route.id);
      $("cards").append(card);
    }
    updateCheapest();
    const terminalFit = route => Number(activeQuery.from.place && route.legs[0].startsHere) +
      Number(activeQuery.to.place && route.legs.at(-1).endsHere);
    const preferred = [...shown].sort((a, b) => a.transfers - b.transfers ||
      Number(b.verified) - Number(a.verified) || terminalFit(b) - terminalFit(a) || planner.compare(a, b, "fast"))[0];
    const current = shown.find(r => r.id === selectedRoute);
    pickRoute(current || preferred, focus, current ? selectedLeg : null);
  }

  function showQueryLoading(visible) {
    loading.hidden = !visible;
    $("results-head").hidden = visible;
    $("cards").hidden = visible;
  }

  function query({manual = false, focus = true} = {}) {
    clearTimeout(queryTimer);
    const from = resolve("from"), to = resolve("to"), day = $("date").value;
    const pairs = from && to && from !== to ? (from.stations || [from]).flatMap(start =>
      (to.stations || [to]).filter(end => start.telecode !== end.telecode)
        .map(end => [start.telecode, end.telecode])) : [];
    const ready = Boolean(day) && pairs.length > 0;
    const sameQuery = activeQuery?.from === from && activeQuery?.to === to &&
      activeQuery?.day === day && activeQuery?.filter === filter.value;
    if (!manual && (!ready || sameQuery)) {
      showQueryLoading(false);
      if (sameQuery && activeView === "results" && routeList.length && !selectedRoute) renderResults(false);
      return;
    }

    changeView("results");
    revealSheet();
    showQueryLoading(ready);
    if (!ready) {
      generation++;
      chosenSeats.clear();
      fareUpdates.clear();
      activeQuery = null;
      routeList = [];
      pathResult = selectedRoute = activeLine = null;
      selectedLeg = null;
      map.setSelection(null);
      $("leg-legend").hidden = true;
      $("summary-analysis").hidden = true;
      $("result-options").hidden = true;
      $("cards").replaceChildren();
      $("result-status").textContent = from && to && !pairs.length ?
        "请选择不同的出发地与到达地。" : "未收录，请核对地点、站名或日期。";
      return;
    }

    const nextQuery = {from, to, day, filter: filter.value};
    const allowed = allowedTypes();
    queryTimer = setTimeout(() => {
      generation++;
      chosenSeats.clear();
      setEndpoint(from, "from");
      setEndpoint(to, "to");
      activeQuery = nextQuery;
      routeList = planner.searchPairs(pairs, day, allowed);
      pathResult = !routeList.length ? planner.pathBetween(...pairs[0], allowed) : null;
      selectedRoute = null;
      selectedLeg = null;
      renderResults(focus);
      showQueryLoading(false);
    }, manual ? 32 : 300);
  }

  map = new RailwayMap(data, {station: chooseEndpoint,
    line: selectLine, route: route => pickRoute(route, false)});
  bindHighlight(map);
  const offlineNote = "当前离线，已显示本地轮廓和铁路。";
  if (!navigator.onLine) map.status(offlineNote);
  window.addEventListener("offline", () => map.setMode(map.mode, offlineNote));
  window.addEventListener("online", () => {
    map.fallback?.tiles.clear();
    map.setMode(map.mode);
  });
  $("search").addEventListener("submit", event => {
    event.preventDefault();
    query({manual: true});
  });
  $("swap").addEventListener("click", () => {
    const oldFrom = $("from").value, oldTo = $("to").value;
    const start = picked.from, end = picked.to;
    setEndpoint(end, "from");
    setEndpoint(start, "to");
    if (!end) $("from").value = oldTo;
    if (!start) $("to").value = oldFrom;
    query();
  });
  $("date").addEventListener("change", () => query({focus: false}));
  $("line-filter").addEventListener("input", renderLines);
  filter.addEventListener("change", () => {
    const allowed = allowedTypes();
    map.setTypeFilter(allowed);
    if (activeLine && !routesAPI.lineTypes(byLine.get(activeLine)).some(type => allowed.has(type))) {
      activeLine = null;
      map.setSelection(null);
    }
    if (map.selection?.route?.legs.some(leg => !allowed.has(leg.type))) {
      selectedRoute = null;
      map.setSelection(null);
    }
    renderLines();
    query({focus: false});
  });
  $("sort").addEventListener("change", () => { if (activeQuery) renderResults(); });
  student.addEventListener("change", () => {
    $("student-rule").hidden = !student.checked;
    if (!routeList.length) return;
    resetAnalysis();
    if ($("sort").value === "cheap") {
      renderResults(false);
      return;
    }
    for (const update of fareUpdates.values()) update();
    updateCheapest();
  });
  $("basemap").addEventListener("click", () => map.cycle());
  $("reset-north").addEventListener("click", () => map.north());
  $("locate").addEventListener("click", () => { map.home(); map.setSelection(null); activeLine = null; renderLines(); });
  $("zoom-in").addEventListener("click", () => map.zoom(1));
  $("zoom-out").addEventListener("click", () => map.zoom(-1));
  for (const button of document.querySelectorAll("[data-view]")) button.addEventListener("click", () => {
    changeView(button.dataset.view);
    revealSheet();
  });
  renderLines();
  changeView("network");
  return {map, planner};
}

load().then(data => {
  globalThis.railwayApp = createApp(data);
}).catch(error => {
  $("coverage").textContent = "铁路数据无法加载，请检查网络后刷新重试。";
  $("map-notice").textContent = error instanceof RailShardError ? error.message : "铁路数据初始化失败，请刷新重试。";
  $("map-notice").hidden = false;
});
