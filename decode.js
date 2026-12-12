"use strict";

// Shared by the browser and the build's full round-trip test. Preserve missing
// price fields and optional source_duration, including the original row order.
function decodeRailData(data) {
  const {pairs, trains, prices, rows} = data.fares;
  const fares = rows.map(([pair, train, price, depart, arrive, duration, arrival_day, ...extra]) => {
    const [from, to, from_code, to_code, train_date, recorded_at, source] = pairs[pair];
    const [train_code, train_no, train_from_code, train_to_code] = trains[train];
    const fare = {train_code, train_no, train_from_code, train_to_code, from, to, from_code, to_code,
      train_date, recorded_at, depart, arrive, duration, arrival_day, price: {...prices[price]}, source};
    if (extra.length) fare.source_duration = extra[0];
    return fare;
  });
  return {...data, fares};
}

if (typeof module !== "undefined") module.exports = decodeRailData;
