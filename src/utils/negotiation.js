// 협상 성과 계산: 운임 변경 이력(rate_history)과 현재 운임으로 최초가·최종가를 비교한다.
//
// 최초가 규칙
//  - 최종제출한 포워더: 첫 최종제출 때의 가격 (그 전의 임시저장 값은 제외)
//  - 최종제출 전: 처음 저장한 가격
//  - '입력 오류 정정'으로 취하한 뒤 고친 가격: 고친 값이 새 최초가

export const RATE_FIELDS = [
  { key: 'rate_20ft', label: '20FT' },
  { key: 'rate_40ft', label: '40FT' }
];

const toNumber = (value) => (value === null || value === undefined || value === '') ? null : Number(value);

export const rateKey = (forwarderId, routeId) => `${forwarderId}|${routeId}`;

// rows: 한 포워더·한 노선의 이력 (오래된 순)
function initialValue(rows, field) {
  let initial = null;
  let locked = false;
  let previous = null;

  for (const row of rows) {
    const value = toNumber(row[field]);
    if (row.is_correction && value !== previous) {
      initial = value;
      locked = value !== null;
    } else if (!locked) {
      if (row.event === 'submit' && value !== null) {
        initial = value;
        locked = true;
      } else if (initial === null) {
        initial = value;
      }
    }
    previous = value;
  }
  return initial;
}

// → Map("포워더|노선" → { forwarderId, routeId, rate_20ft: {initial, final}, rate_40ft: {...} })
export function buildNegotiation(changes, currentRates) {
  const history = new Map();
  (changes || []).forEach(row => {
    const key = rateKey(row.forwarder_id, row.route_id);
    if (!history.has(key)) history.set(key, []);
    history.get(key).push(row);
  });

  const result = new Map();
  currentRates.forEach(rate => {
    const key = rateKey(rate.forwarder_id, rate.route_id);
    const rows = history.get(key);
    const entry = { forwarderId: rate.forwarder_id, routeId: rate.route_id };
    RATE_FIELDS.forEach(({ key: field }) => {
      const final = toNumber(rate[field]);
      entry[field] = { initial: rows ? initialValue(rows, field) : final, final };
    });
    result.set(key, entry);
  });
  return result;
}

// 최종가 - 최초가. 비교할 수 없거나 그대로면 null (음수 = 인하)
export function priceDiff(pair) {
  if (!pair || pair.initial === null || pair.final === null || pair.initial === pair.final) return null;
  return pair.final - pair.initial;
}

const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);
const average = (numbers) => numbers.length ? sum(numbers) / numbers.length : 0;

// 노선 최저가 변화와 포워더별 인하폭. 지금 등록된 노선·포워더만 집계한다.
export function summarizeNegotiation(negotiation, routes, forwarders) {
  const routeIds = new Set(routes.map(r => r.id));
  const forwarderIds = new Set(forwarders.map(f => f.id));
  const entries = [...negotiation.values()]
    .filter(e => routeIds.has(e.routeId) && forwarderIds.has(e.forwarderId));

  const changed = entries.filter(e => RATE_FIELDS.some(({ key }) => priceDiff(e[key]) !== null));

  // 노선별 최저가: 최초가·최종가가 모두 있는 견적끼리 비교
  const lowest = new Map();   // routeId → { rate_20ft: {initial, final}, rate_40ft }
  entries.forEach(entry => {
    if (!lowest.has(entry.routeId)) lowest.set(entry.routeId, {});
    const route = lowest.get(entry.routeId);
    RATE_FIELDS.forEach(({ key }) => {
      const { initial, final } = entry[key];
      if (initial === null || final === null) return;
      route[key] = route[key]
        ? { initial: Math.min(route[key].initial, initial), final: Math.min(route[key].final, final) }
        : { initial, final };
    });
  });

  const fields = {};
  RATE_FIELDS.forEach(({ key }) => {
    const lowered = [...lowest.values()].map(r => r[key]).filter(p => p && p.final < p.initial);
    fields[key] = {
      loweredRoutes: lowered.length,
      averageCut: average(lowered.map(p => p.initial - p.final)),
      averagePercent: average(lowered.map(p => (p.initial - p.final) / p.initial * 100))
    };
  });

  const byForwarder = forwarders
    .map(forwarder => {
      const mine = changed.filter(e => e.forwarderId === forwarder.id);
      const row = { forwarder, count: mine.length };
      RATE_FIELDS.forEach(({ key }) => {
        const diffs = mine.map(e => ({ pair: e[key], diff: priceDiff(e[key]) })).filter(d => d.diff !== null);
        row[key] = diffs.length
          // 비율은 합계 기준 (인하·인상이 섞여도 금액과 방향이 같도록)
          ? { count: diffs.length, average: average(diffs.map(d => d.diff)), percent: sum(diffs.map(d => d.diff)) / sum(diffs.map(d => d.pair.initial)) * 100 }
          : null;
      });
      return row;
    })
    .filter(row => row.count > 0);

  return { changed, lowest, fields, byForwarder };
}
