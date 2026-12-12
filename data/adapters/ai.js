(function (scope) {
  "use strict";

  const localLabel = "本地规则分析";
  const routeName = route => route?.trains?.join(" → ") || "未提供";
  const durationText = n => Number.isFinite(n) ? `${Math.floor(n / 60)} 小时 ${n % 60} 分` : "未提供";

  function analyzeRouteLocal(data) {
    const route = data.selected;
    const fastest = data.fastest;
    const cheapest = data.cheapest;
    const fewest = data.fewest;
    const recommendations = [
      `最快方案 ${routeName(fastest)}，用时 ${durationText(fastest?.duration)}。`,
      cheapest ? `${routeName(cheapest)} 的${data.student ? "学生票" : "公布价"}合计较低，为 ¥${cheapest.cost.toFixed(1)}。` :
        "部分票价未查询到，无法比较最低价。",
      fewest ? `最少换乘方案 ${routeName(fewest)}，换乘 ${fewest.transfers} 次。` : "换乘比较未提供。"
    ];
    const wait = route?.connections.map(c => {
      const status = c.minutes < 20 ? "衔接紧张" : c.minutes <= 60 ? "时间合适" :
        c.minutes > 120 ? "等待较长" : "预留时间较充足";
      return `${c.station}同站换乘，等候 ${c.minutes} 分钟，${status}。`;
    }) || [];
    return {
      source: localLabel,
      summary: fastest ? `推荐 ${routeName(fastest)}，用时 ${durationText(fastest.duration)}。` : "车次建议未提供。",
      text: [recommendations.join(""), (wait.join("") || "本方案直达。") +
        (route?.overnight ? "行程跨日，请核对夜间换乘及候车安排。" : "无需跨日。"),
        "实际票价以 12306 为准，余票另查。"].join("\n\n")
    };
  }

  function fromCache(cache, key, signature) {
    const item = cache[key];
    if (!item || item.signature !== signature) return null;
    return {...item, source: item.provider === "DeepSeek" ? "DeepSeek 分析 · 缓存于 " + item.cached_at : localLabel};
  }

  scope.RailAI = {analyzeRouteLocal, fromCache};
})(globalThis);
