(function (scope) {
  "use strict";

  const dayMinutes = 1440;
  const highSpeed = new Set(["G", "D", "C"]);
  const conventional = new Set(["K", "T", "Z", "N", "V", "S", "Y", "L", "numbered"]);
  const trainType = code => /^\d/.test(code) ? "numbered" : code.charAt(0);
  const trainGroup = type => highSpeed.has(type) ? "high" : "conventional";
  const typeFilters = {high: highSpeed, conventional, all: new Set([...highSpeed, ...conventional])};
  const lineTypes = line => line.types || [line.type];
  const defaultSeat = leg => highSpeed.has(leg.type) ? "ze_price" : "yz_price";
  const mainFare = leg => leg.fare?.price[defaultSeat(leg)];
  const studentDiscounts = new Set(["ze_price", "zy_price", "srrb_price"]);
  const fullPriceSeats = new Set(["tz_price", "swz_price", "gr_price", "rw_price", "rz_price"]);

  function seatFare(leg, seat, student = false) {
    const published = leg.fare?.price[seat];
    if (published == null || !student) return {value: published};
    const high = highSpeed.has(leg.type);
    if ((high && (seat === "tz_price" || seat === "swz_price")) || (!high && fullPriceSeats.has(seat))) {
      return {value: published, note: "学生票不优惠"};
    }
    let studentPrice;
    if (high && studentDiscounts.has(seat)) studentPrice = published * .75;
    if (!high && seat === "yz_price") studentPrice = published * .5;
    if (!high && seat === "yw_price") {
      const hardSeat = leg.fare.price.yz_price;
      if (hardSeat == null) return {note: "学生票未查询到，缺硬座公布价"};
      studentPrice = published - hardSeat * .5;
    }
    return studentPrice == null ? {published, note: "学生票优惠未核实 · 公布价参考"} :
      {value: Math.round(studentPrice * 2) / 2, note: "学生票"};
  }

  function fareTotal(values) {
    return values.some(value => value == null) ? null :
      values.reduce((sum, value) => sum + Math.round(value * 10), 0) / 10;
  }
  const queryText = text => text.trim().toLowerCase().normalize("NFKC").replace(/\s+/g, "");
  const dateAt = (value, offset) => {
    const date = new Date(value + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  };
  const minutes = time => time.split(":").reduce((h, m) => 60 * Number(h) + Number(m));
  const clock = value => {
    const minute = value % dayMinutes;
    return String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
  };
  const distance = (a, b) => {
    if (!Number.isFinite(a?.lat) || !Number.isFinite(b?.lat)) return null;
    const lat = (a.lat + b.lat) * Math.PI / 360;
    return 111.195 * Math.hypot(b.lat - a.lat, (b.lon - a.lon) * Math.cos(lat));
  };
  const findStations = (stations, text) => {
    const value = queryText(text);
    if (!value) return [];
    const match = (s, exact) => [s.name, s.pinyin, s.telecode.toLowerCase(), ...(s.initials || [])]
      .some(key => exact ? key === value : key.startsWith(value));
    return stations.filter(s => match(s, false) || s.name.includes(value))
      .sort((a, b) => Number(match(b, true)) - Number(match(a, true)) || Number(b.is_hub) - Number(a.is_hub))
      .slice(0, 12);
  };

  class Planner {
    constructor(stations, lines, timetable, fares) {
      this.stations = new Map(stations.map(s => [s.telecode, s]));
      this.names = new Map(stations.map(s => [s.name, s]));
      this.lines = lines;
      this.timetable = timetable;
      this.byStation = new Map();
      this.adjacency = new Map();
      this.lineByName = new Map(lines.map(line => [line.name, line]));
      this.geometryPaths = new Map();
      this.fares = new Map();
      this.faresByTrainNo = new Map();
      this.staticFares = new Map();
      this.faresByPair = new Map();
      this.publishedPairs = new Map();
      this.publishedConventionalPairs = new Map();
      this.publishedRuns = new Map();
      const published = timetable.published || {};
      for (const [source, target] of [[published.pairs, this.publishedPairs],
        [published.conventional_pairs, this.publishedConventionalPairs]]) {
        for (const [day, pairs] of Object.entries(source || {})) {
          for (const [from, to, trains] of pairs) target.set([from, to, day].join("|"), new Set(trains));
        }
      }
      this.addFares(fares);
      for (const group of [timetable.trips, published.trips || []]) for (const [id, code, calendar, stops, runDate, segment] of group) {
        if (!typeFilters.all.has(trainType(code))) continue;
        const service = {id, code, calendar, stops, runDate};
        if (runDate && !segment) this.publishedRuns.set(`${id}|${runDate}`, service);
        for (let i = 0; i < stops.length; i++) {
          const key = stops[i][0];
          if (!this.byStation.has(key)) this.byStation.set(key, []);
          this.byStation.get(key).push([service, i]);
        }
      }
      for (const line of lines) {
        const seq = line.stations.map(n => this.names.get(n)?.telecode);
        for (let i = 1; i < seq.length; i++) {
          this.connect(seq[i - 1], seq[i], line.name);
          this.connect(seq[i], seq[i - 1], line.name);
        }
      }
    }

    connect(a, b, name) {
      if (!a || !b || a === b) return;
      if (!this.adjacency.has(a)) this.adjacency.set(a, new Map());
      const edges = this.adjacency.get(a);
      if (!edges.has(b)) edges.set(b, []);
      edges.get(b).push(name);
    }

    addFares(fares) {
      for (const fare of fares) {
        if (!typeFilters.all.has(trainType(fare.train_code))) continue;
        const pair = [fare.from_code, fare.to_code, fare.train_date].join("|");
        this.fares.set(`${pair}|${fare.train_code}`, fare);
        if (!this.faresByPair.has(pair)) this.faresByPair.set(pair, new Map());
        this.faresByPair.get(pair).set(fare.train_code, fare);
        if (!fare.train_no) continue;
        this.faresByTrainNo.set(`${pair}|${fare.train_no}`, fare);
        const key = [fare.from_code, fare.to_code, fare.train_no].join("|");
        if ((this.staticFares.get(key)?.recorded_at || "") <= fare.recorded_at) this.staticFares.set(key, fare);
      }
    }

    fareFor(from, to, day, code) {
      return this.fares.get([from, to, day, code].join("|"));
    }

    active(trip, day) {
      if (trip.runDate) return trip.runDate === day;
      if (this.publishedRuns.has(`${trip.id}|${day}`)) return false;
      const [from, to, days] = this.timetable.calendars[trip.calendar] || [];
      return from <= day && day <= to && (!days || days.includes(day));
    }

    matchingLine(codes, allowed) {
      const first = this.stations.get(codes[0]);
      const last = this.stations.get(codes.at(-1));
      if (!first || !last) return null;
      const candidates = first.lines.filter(name => last.lines.includes(name)).map(name => this.lineByName.get(name))
        .filter(line => lineTypes(line).some(type => allowed.has(type)));
      for (const line of candidates) {
        const i = line.stations.indexOf(first.name);
        const j = line.stations.indexOf(last.name);
        const section = line.stations.slice(Math.min(i, j), Math.max(i, j) + 1);
        if (j < i) section.reverse();
        let cursor = -1;
        if (codes.every(code => {
          cursor = section.indexOf(this.stations.get(code)?.name, cursor + 1);
          return cursor >= 0;
        })) return {name: line.name, codes: section.map(name => this.names.get(name).telecode)};
      }
      return null;
    }

    pathBetween(from, to, allowed = typeFilters.all) {
      const group = allowed === highSpeed ? "high" : allowed === conventional ? "conventional" : "all";
      const key = [from, to, group].join("|");
      if (this.geometryPaths.has(key)) return this.geometryPaths.get(key);
      const previous = new Map([[from, null]]);
      const queue = [[0, from]];
      const costs = new Map(queue.map(([cost, code]) => [code, cost]));
      while (queue.length) {
        queue.sort((a, b) => b[0] - a[0]);
        const [cost, current] = queue.pop();
        if (cost !== costs.get(current)) continue;
        if (current === to) {
          const path = [];
          const names = [];
          let cursor = to;
          while (cursor !== null) {
            path.unshift(cursor);
            const step = previous.get(cursor);
            if (step) names.unshift(step.name);
            cursor = step?.parent ?? null;
          }
          const pathResult = {path, lines: [...new Set(names)]};
          if (this.geometryPaths.size >= 3000) this.geometryPaths.clear();
          this.geometryPaths.set(key, pathResult);
          return pathResult;
        }
        for (const [next, tracks] of this.adjacency.get(current) || []) {
          const name = tracks.find(track => lineTypes(this.lineByName.get(track)).some(type => allowed.has(type)));
          const km = distance(this.stations.get(current), this.stations.get(next));
          if (!name || km == null) continue;
          const nextCost = cost + km + 0.1;
          if (nextCost >= (costs.get(next) ?? Infinity)) continue;
          costs.set(next, nextCost);
          previous.set(next, {parent: current, name});
          queue.push([nextCost, next]);
        }
      }
      return null;
    }

    leg(service, left, right, offset, day) {
      const from = service.stops[left][0], to = service.stops[right][0];
      let depart = service.stops[left][2] + offset * dayMinutes;
      let arrive = service.stops[right][1] + offset * dayMinutes;
      const travelDate = dateAt(day, Math.floor(depart / dayMinutes));
      const pair = [from, to, travelDate].join("|");
      const group = trainGroup(trainType(service.code));
      const confirmed = (group === "high" ? this.publishedPairs : this.publishedConventionalPairs).get(pair);
      const exact = this.faresByTrainNo.get(`${pair}|${service.id}`);
      if (!exact && confirmed && !confirmed.has(service.id)) return null;
      if (exact) {
        const start = Math.floor(depart / dayMinutes) * dayMinutes;
        depart = start + minutes(exact.depart);
        arrive = start + minutes(exact.arrive) + exact.arrival_day * dayMinutes;
      }
      const fare = exact || this.staticFares.get([from, to, service.id].join("|"));
      const code = fare?.train_code || service.code;
      return {code, type: trainType(code), from, to, depart, arrive,
        travelDate, fare, verified: Boolean(confirmed || exact), startsHere: left === 0,
        endsHere: right === service.stops.length - 1, stops: service.stops.slice(left, right + 1).map(stop => stop[0])};
    }

    decorate(route) {
      const path = [], legPaths = [], names = new Set();
      let km = 0;
      for (const leg of route.legs) {
        const stops = leg.stops.filter(code => this.stations.has(code));
        const allowed = typeFilters[trainGroup(leg.type)];
        const through = this.matchingLine(stops, allowed);
        let legPath;
        if (through) {
          legPath = through.codes;
          names.add(through.name);
        } else {
          legPath = stops.flatMap((stop, i) => {
            if (!i) return [stop];
            const hop = this.matchingLine([stops[i - 1], stop], allowed);
            if (hop) {
              names.add(hop.name);
              return hop.codes.slice(1);
            }
            const graph = this.pathBetween(stops[i - 1], stop, allowed);
            graph?.lines.forEach(name => names.add(name));
            return graph?.path.slice(1) || [stop];
          });
        }
        const pair = [leg.from, leg.to].sort().join("|");
        const referenceKm = {"AOH|VNP": 1318, "BXP|IZQ": 2298};
        const legKm = referenceKm[pair] ?? legPath.reduce((sum, code, i) => i ?
          sum + (distance(this.stations.get(legPath[i - 1]), this.stations.get(code)) ?? 0) : sum, 0);
        km += legKm;
        legPaths.push(legPath);
        path.push(...(path.length ? legPath.slice(1) : legPath));
      }
      return {...route, path, legPaths, lines: [...names], km: Math.round(km)};
    }

    collect(from, to, day, allowed, includeTwoTransfers = true) {
      const origins = (this.byStation.get(from) || []).filter(([trip]) => allowed.has(trainType(trip.code)));
      const ends = (this.byStation.get(to) || []).filter(([trip]) => allowed.has(trainType(trip.code)));
      const tripsByDestination = new Map();
      const direct = new Map();
      const incoming = new Map();
      const withConventional = allowed !== highSpeed;
      const durationLimit = (withConventional ? 84 : 34) * 60;
      const offsets = withConventional ? [-3, -2, -1, 0, 1, 2, 3, 4] : [-1, 0, 1];
      const runDates = new Map(offsets.map(offset => [offset, dateAt(day, offset)]));
      const firstOffset = stop => -Math.floor(stop[2] / dayMinutes);
      const add = (list, key, value) => {
        if (!list.has(key)) list.set(key, []);
        list.get(key).push(value);
      };
      for (const [trip, destination] of ends) {
        tripsByDestination.set(trip, destination);
        for (const offset of offsets) {
          if (!this.active(trip, runDates.get(offset))) continue;
          for (let i = 0; i < destination; i++) {
            const stop = trip.stops[i];
            const departure = stop[2] + offset * dayMinutes;
            if (departure < 0 || departure > durationLimit + dayMinutes || stop[0] === from || stop[0] === to ||
                trip.stops.slice(i + 1, destination).some(stop => stop[0] === from)) continue;
            add(incoming, stop[0], {trip, i, destination, offset, departure});
          }
        }
      }

      const directRoutes = new Map();
      const transfers = new Map();
      const push = legs => {
        if (legs.some((leg, i) => !leg || !allowed.has(leg.type) || leg.arrive <= leg.depart ||
            (i && (leg.from !== legs[i - 1].to || leg.depart - legs[i - 1].arrive < 15)))) return;
        const signature = legs.map(l => [l.code, l.from, l.to].join(" ")).join(" / ");
        const depart = legs[0].depart, arrive = legs.at(-1).arrive;
        const prices = legs.map(mainFare);
        const groups = new Set(legs.map(leg => trainGroup(leg.type)));
        const kind = groups.size > 1 ? "mixed" : groups.values().next().value;
        const hubs = legs.slice(1).map(leg => leg.from).join("|");
        const route = {id: signature, legs, depart, arrive, duration: arrive - depart, hubs, kind,
          verified: legs.every(leg => leg.verified),
          transfers: legs.length - 1, overnight: Math.floor(arrive / dayMinutes) > Math.floor(depart / dayMinutes),
          cost: fareTotal(prices)};
        if (!hubs) { directRoutes.set(signature, route); return; }
        if (!transfers.has(hubs)) transfers.set(hubs, new Map());
        const choices = transfers.get(hubs);
        for (const criterion of ["fast", "cheap"]) {
          const key = `${criterion}|${route.verified}|${kind}`;
          const previous = choices.get(key);
          if (!previous || this.compare(route, previous, criterion) < 0) choices.set(key, route);
        }
      };
      const results = () => [...directRoutes.values(), ...[...transfers.values()].flatMap(choices => [...new Set(choices.values())])];
      const lastLeg = next => {
        if (next.leg === undefined) next.leg = this.leg(next.trip, next.i, next.destination, next.offset, day);
        return next.leg;
      };
      for (const [trip, i] of origins) {
        const offset = firstOffset(trip.stops[i]);
        if (!this.active(trip, runDates.get(offset))) continue;
        const destination = tripsByDestination.get(trip);
        if (destination > i) {
          const leg = this.leg(trip, i, destination, offset, day);
          if (leg) direct.set(leg.code, leg);
        }
      }
      for (const fare of this.faresByPair.get([from, to, day].join("|"))?.values() || []) {
        if (!allowed.has(trainType(fare.train_code))) continue;
        const known = direct.get(fare.train_code);
        const depart = minutes(fare.depart), arrive = minutes(fare.arrive) + fare.arrival_day * dayMinutes;
        direct.set(fare.train_code, {code: fare.train_code, type: trainType(fare.train_code), from, to, depart,
          arrive, travelDate: day, fare, verified: true, startsHere: fare.train_from_code === from,
          endsHere: fare.train_to_code === to, stops: known?.stops || [from, to]});
      }
      for (const leg of direct.values()) push([leg]);

      const firstByStation = new Map();
      for (const [trip, i] of origins) {
        const offset = firstOffset(trip.stops[i]);
        if (!this.active(trip, runDates.get(offset))) continue;
        const depart = trip.stops[i][2] + offset * dayMinutes;
        for (let j = i + 1; j < trip.stops.length; j++) {
          const stop = trip.stops[j];
          const arrival = stop[1] + offset * dayMinutes;
          if (stop[0] === to || arrival - depart > (withConventional ? durationLimit : 1200)) break;
          if (!this.stations.has(stop[0]) || stop[0] === from) continue;
          const first = this.leg(trip, i, j, offset, day);
          if (!first) continue;
          add(firstByStation, stop[0], {trip, first});
          for (const next of incoming.get(stop[0]) || []) {
            const wait = next.departure - first.arrive;
            if (wait < 15 || wait > 16 * 60 || trip.id === next.trip.id || trip.code === next.trip.code) continue;
            const finalArrival = next.trip.stops[next.destination][1] + next.offset * dayMinutes;
            if (finalArrival - first.depart > durationLimit) continue;
            push([first, lastLeg(next)]);
          }
        }
      }
      if (!includeTwoTransfers || directRoutes.size + transfers.size >= 3) return results();

      for (const [change, arrivals] of firstByStation) {
        for (const {trip, first} of arrivals) {
          for (const [middle, i] of this.byStation.get(change) || []) {
            if (middle.id === trip.id || !allowed.has(trainType(middle.code))) continue;
            for (const offset of offsets) {
              const middleDepart = middle.stops[i][2] + offset * dayMinutes;
              if (middleDepart - first.arrive < 15 || middleDepart - first.arrive > 360 ||
                  !this.active(middle, runDates.get(offset))) continue;
              for (let j = i + 1; j < middle.stops.length; j++) {
                const [stop, arrival] = middle.stops[j];
                if (stop === from || stop === to || arrival + offset * dayMinutes - first.depart > durationLimit) break;
                if (!this.stations.has(stop) || stop === change || !incoming.has(stop)) continue;
                const middleLeg = this.leg(middle, i, j, offset, day);
                if (!middleLeg) continue;
                for (const next of incoming.get(stop) || []) {
                  const wait = next.departure - middleLeg.arrive;
                  const finalArrival = next.trip.stops[next.destination][1] + next.offset * dayMinutes;
                  if (wait < 15 || wait > 360 || finalArrival - first.depart > durationLimit ||
                      next.trip.id === middle.id || next.trip.id === trip.id) continue;
                  push([first, middleLeg, lastLeg(next)]);
                }
              }
            }
          }
        }
      }
      return results();
    }

    search(from, to, day, allowed = typeFilters.all) {
      if (from === to || !allowed.size) return [];
      return this.collect(from, to, day, allowed);
    }

    searchPairs(pairs, day, allowed = typeFilters.all) {
      if (!allowed.size || !pairs.length) return [];
      if (pairs.length === 1) return this.search(...pairs[0], day, allowed);
      const routes = pairs.flatMap(([from, to]) => this.collect(from, to, day, allowed, false));
      const options = new Set(routes.map(route => route.hubs || route.id));
      return options.size >= 3 ? routes : pairs.flatMap(([from, to]) => this.search(from, to, day, allowed));
    }

    compare(a, b, criterion) {
      const cost = route => route.cost ?? Infinity;
      const cheap = cost(a) === cost(b) ? 0 : cost(a) - cost(b);
      const fastest = a.duration - b.duration || a.transfers - b.transfers || a.depart - b.depart;
      const changes = a.transfers - b.transfers || fastest;
      return criterion === "cheap" ? cheap || changes : criterion === "fast" ? fastest : changes;
    }

    sort(routes, criterion) {
      return [...routes].sort((a, b) => this.compare(a, b, criterion));
    }

    options(routes, criterion, limit = 6) {
      const ordered = this.sort(routes, criterion);
      const direct = ordered.filter(route => !route.transfers);
      const transfers = ordered.filter(route => route.transfers);
      const byHub = new Map();
      // Keep date-verified connections alongside the fastest and cheapest alternatives.
      const kinds = new Set(direct.map(route => route.kind));
      const alternatives = ["mixed", "high", "conventional"]
        .filter(kind => !kinds.has(kind)).map(kind => transfers.find(route => route.kind === kind));
      const candidates = [transfers[0], ...alternatives, ...transfers.filter(route => route.verified), ...transfers];
      for (const route of candidates) {
        if (route && !byHub.has(route.hubs + "|" + route.kind) &&
            ![...byHub.values()].some(other => other.hubs === route.hubs && kinds.has(route.kind))) {
          byHub.set(route.hubs + "|" + route.kind, route);
          kinds.add(route.kind);
        }
        if (byHub.size === limit) break;
      }
      return [...direct, ...this.sort(byHub.values(), criterion)];
    }
  }

  const api = {Planner, findStations, dateAt, clock, minutes, lineTypes, defaultSeat, seatFare, fareTotal,
    mainFare, queryText, trainGroup, typeFilters};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else scope.RailRoutes = api;
})(globalThis);
