// ─── 사용 현황 (성과 측정) ───────────────────────────────────────────────────
// 접속·메일 발송·최종제출을 기록하고, 기존 입찰 데이터와 합쳐 연간 지표를 만든다.

export async function ensureUsageTable(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS usage_events (
      id SERIAL PRIMARY KEY,
      event VARCHAR(20) NOT NULL,
      user_email VARCHAR(200),
      role VARCHAR(20),
      bidding_id VARCHAR(50),
      forwarder_id VARCHAR(50),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS usage_events_created ON usage_events (created_at);
    -- Supabase 공개 API로는 읽지 못하게 잠금 (서버는 테이블 소유자라 영향 없음)
    ALTER TABLE usage_events ENABLE ROW LEVEL SECURITY;
  `);
}

// event: 'login' 접속 | 'mail' 메일 발송 | 'submit' 최종제출
// 기록에 실패해도 원래 기능(로그인·발송·제출)은 그대로 동작해야 하므로 오류를 삼킨다.
export async function recordUsage(db, event, { email, role, biddingId, forwarderId } = {}) {
  // 입찰 시스템 사용자만 기록 (월 물류비 전용 계정 제외)
  if (role && !['super_admin', 'admin', 'forwarder'].includes(role)) return;
  try {
    await db.query(
      'INSERT INTO usage_events (event, user_email, role, bidding_id, forwarder_id) VALUES ($1, $2, $3, $4, $5)',
      [event, email || null, role || null, biddingId || null, forwarderId || null]
    );
  } catch (error) {
    console.error(`사용 기록 저장 실패 (${event}):`, error.message);
  }
}

// 한국 시간 기준 연·월·일
function toKst(value) {
  const d = new Date(new Date(value).getTime() + 9 * 60 * 60 * 1000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, date: d.toISOString().slice(0, 10) };
}

function asArray(value) {
  if (typeof value === 'string') {
    try { return asArray(JSON.parse(value)); } catch { return []; }
  }
  return Array.isArray(value) ? value : [];
}

const percent = (part, whole) => whole ? Math.round((part / whole) * 1000) / 10 : null;

export function buildUsageReport({ year, biddings, forwarders, rates, events, trackingSince, now = new Date() }) {
  // 노선이 배정된 포워더 = 입찰 대상 (과거 시점의 대상은 저장돼 있지 않아 현재 설정 기준)
  const currentTargets = forwarders.filter(f => asArray(f.assigned_routes).length > 0).map(f => f.id);
  const yearBiddings = biddings.filter(b => Number(b.year) === year);
  const yearIds = new Set(yearBiddings.map(b => b.id));
  // 가격이 하나라도 입력된 행만 운임 건수로 센다
  const priced = rates.filter(r => yearIds.has(r.bidding_id) && (r.rate_20ft !== null || r.rate_40ft !== null));

  const biddingRows = yearBiddings
    .map(b => {
      const own = priced.filter(r => r.bidding_id === b.id);
      const submitted = new Set(asArray(b.submitted_forwarders));
      const responded = new Set(own.map(r => r.forwarder_id));
      const targets = new Set([...currentTargets, ...submitted, ...responded]);
      return {
        id: b.id,
        title: b.title,
        month: Number(b.month),
        status: b.status,
        rateCount: own.length,
        routeCount: new Set(own.map(r => r.route_id)).size,
        targetCount: targets.size,
        submittedCount: submitted.size,
        submitRate: percent(submitted.size, targets.size)
      };
    })
    .sort((a, b) => a.month - b.month);

  const yearEvents = events
    .map(e => ({ ...e, kst: toKst(e.created_at) }))
    .filter(e => e.kst.year === year);

  const loginUsers = (list, isForwarder) => new Set(
    list.filter(e => e.event === 'login' && (e.role === 'forwarder') === isForwarder).map(e => e.user_email)
  ).size;

  const since = trackingSince ? toKst(trackingSince) : null;
  const today = toKst(now);

  const monthly = Array.from({ length: 12 }, (_, i) => {
    const month = i + 1;
    const rows = biddingRows.filter(b => b.month === month);
    const inMonth = yearEvents.filter(e => e.kst.month === month);
    // 기록 시작 전이나 아직 오지 않은 달은 0이 아니라 '기록 없음'
    const tracked = !!since
      && (year > since.year || (year === since.year && month >= since.month))
      && (year < today.year || (year === today.year && month <= today.month));
    return {
      month,
      biddingCount: rows.length,
      rateCount: rows.reduce((sum, b) => sum + b.rateCount, 0),
      teamUsers: tracked ? loginUsers(inMonth, false) : null,
      forwarderUsers: tracked ? loginUsers(inMonth, true) : null,
      mailCount: tracked ? inMonth.filter(e => e.event === 'mail').length : null
    };
  });

  // 마감 며칠 전에 제출했는지 (취하 후 재제출은 첫 제출 기준)
  const deadlines = new Map(yearBiddings.filter(b => b.deadline).map(b => [b.id, b.deadline]));
  const firstSubmits = new Map();
  for (const e of events) {
    if (e.event !== 'submit' || !deadlines.has(e.bidding_id)) continue;
    const key = `${e.bidding_id}|${e.forwarder_id}`;
    const at = new Date(e.created_at);
    if (!firstSubmits.has(key) || at < firstSubmits.get(key).at) firstSubmits.set(key, { at, biddingId: e.bidding_id });
  }
  const leadDays = [...firstSubmits.values()].map(s =>
    (Date.parse(deadlines.get(s.biddingId)) - Date.parse(toKst(s.at).date)) / 86400000
  );

  const totalTargets = biddingRows.reduce((sum, b) => sum + b.targetCount, 0);
  const totalSubmitted = biddingRows.reduce((sum, b) => sum + b.submittedCount, 0);
  const trackedMonths = monthly.filter(m => m.teamUsers !== null);

  const years = new Set([today.year, ...biddings.map(b => Number(b.year)), ...events.map(e => toKst(e.created_at).year)]);

  return {
    year,
    years: [...years].sort((a, b) => b - a),
    trackingSince: since ? since.date : null,
    summary: {
      biddingCount: biddingRows.length,
      rateCount: priced.length,
      routeCount: new Set(priced.map(r => r.route_id)).size,
      forwarderCount: new Set(priced.map(r => r.forwarder_id)).size,
      submitRate: percent(totalSubmitted, totalTargets),
      mailCount: trackedMonths.length ? trackedMonths.reduce((sum, m) => sum + m.mailCount, 0) : null,
      avgActiveUsers: trackedMonths.length
        ? Math.round(trackedMonths.reduce((sum, m) => sum + m.teamUsers + m.forwarderUsers, 0) / trackedMonths.length * 10) / 10
        : null,
      avgLeadDays: leadDays.length
        ? Math.round(leadDays.reduce((sum, d) => sum + d, 0) / leadDays.length * 10) / 10
        : null
    },
    monthly,
    biddings: biddingRows
  };
}

export function registerUsageRoutes(app, db, guards) {
  app.get('/api/usage', ...guards, async (req, res) => {
    const year = Number(req.query.year) || toKst(new Date()).year;
    try {
      const [biddings, forwarders, rates, events, first] = await Promise.all([
        db.query(`SELECT id, title, year, month, status, submitted_forwarders,
                         to_char(deadline, 'YYYY-MM-DD') AS deadline FROM biddings`),
        db.query('SELECT id, assigned_routes FROM forwarders'),
        db.query('SELECT bidding_id, forwarder_id, route_id, rate_20ft, rate_40ft FROM rates'),
        db.query('SELECT event, user_email, role, bidding_id, forwarder_id, created_at FROM usage_events'),
        db.query('SELECT MIN(created_at) AS since FROM usage_events')
      ]);
      res.json(buildUsageReport({
        year,
        biddings: biddings.rows,
        forwarders: forwarders.rows,
        rates: rates.rows,
        events: events.rows,
        trackingSince: first.rows[0]?.since
      }));
    } catch (error) {
      console.error('사용 현황 조회 에러:', error);
      res.status(500).json({ error: '사용 현황을 불러오지 못했습니다.' });
    }
  });
}
