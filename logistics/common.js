// 월 물류비 공통: 오류, 월 계산, 권한
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const fail = (status, message) => { throw new HttpError(status, message); };

export const BROKER_ROW = '관세사';
export const WAREHOUSE_ROW = '부산항 물류센터';
export const isReference = name => String(name).includes('과경'); // 판토스 과경: 참고 항목, 합계 제외
export const hasWarehouseRow = name => /판토스|pantos/i.test(name) && !/과경|부산/.test(name);

// 지금 작업하는 달 (한국 시간 기준). 지난달 자료의 제출 마감(10일)까지는 지난달, 11일부터는 이번 달
export function lastMonth() {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const back = now.getUTCDate() > 10 ? 0 : 1;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
}
export const isMonth = m => /^\d{4}-(0[1-9]|1[0-2])$/.test(m || '');
export function checkMonth(month) {
  if (!isMonth(month)) fail(400, '월 형식이 올바르지 않습니다.');
  if (month > lastMonth()) fail(400, '아직 선택할 수 없는 달입니다. 이번 달은 11일부터 선택할 수 있습니다.');
  return month;
}
export function prevMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

// 업체 정렬용 금액: 제출한 금액 합계와, 과거 SAP 물류비를 담당 국가 업체 수로 나눈 추정치 중 큰 값.
// 큰 업체가 앞에 오고, 금액이 같으면 이름순
export async function vendorOrder(db) {
  const rows = async text => (await db.query(text)).rows;
  const [vendors, assigned, sap, sent] = await Promise.all([
    rows('SELECT v.id, v.name, i.type, i.active FROM logi_vendors v LEFT JOIN logi_vendor_info i ON i.forwarder_id = v.id'),
    rows('SELECT forwarder_id, country FROM logi_vendor_countries'),
    rows(`SELECT data->>'국가명' AS country, SUM((data->>'포워딩 비용 합계')::numeric)::float8 AS cost FROM logi_sap GROUP BY 1`),
    rows(`SELECT s.forwarder_id, SUM(COALESCE(r.sea_cost, 0) + COALESCE(r.air_cost, 0))::float8 AS cost
      FROM logi_rows r JOIN logi_submissions s ON s.id = r.submission_id WHERE s.status = 'submitted' GROUP BY 1`)
  ]);
  const countriesOf = v => {
    if (v.active === false || v.type === 'other' || isReference(v.name)) return [];
    if (v.type === 'broker') return [BROKER_ROW];
    const list = assigned.filter(a => a.forwarder_id === v.id).map(a => a.country);
    return list.length && hasWarehouseRow(v.name) ? [...list, WAREHOUSE_ROW] : list;
  };
  const mine = new Map(vendors.map(v => [v.id, countriesOf(v)]));
  const shared = {};
  for (const list of mine.values()) for (const c of list) shared[c] = (shared[c] || 0) + 1;
  const score = new Map(vendors.map(v => {
    const estimate = mine.get(v.id).reduce((t, c) => t + (sap.find(s => s.country === c)?.cost || 0) / shared[c], 0);
    return [v.id, Math.max(estimate, sent.find(s => s.forwarder_id === v.id)?.cost || 0)];
  }));
  return (a, b) => (score.get(b.id) || 0) - (score.get(a.id) || 0) || a.name.localeCompare(b.name, 'ko');
}

// 제출 현황·확인 현황의 업체 행 순서(고정). 목록에 없는 업체는 뒤에 이름순
const FIXED_ORDER = [/고려해운/, /로릭/, /서중/, /씨제이|^CJ/i, /도성/, /판토스(?!.*(과경|부산))/, /판토스.*과경/, /유니코/,
  /디맥스|dimax/i, /아이온/, /제이월드/, /로드스타|lodestar/i, /예일/, /에스제이/, /^MNC$/i, /new\s*world|NWS/i, /뮤추얼/, /^세인$/];
const rankOf = name => { const i = FIXED_ORDER.findIndex(re => re.test(String(name).trim())); return i < 0 ? FIXED_ORDER.length : i; };
export const fixedOrder = (a, b) => rankOf(a.name) - rankOf(b.name) || a.name.localeCompare(b.name, 'ko');

// 메뉴별 권한: v = 보기, e = 수정
export const MENUS = {
  checks: '내 확인 목록', confirm: '확인 현황(전체)', status: '제출 현황', history: '과거 내역 조회',
  extra: '기타 비용 입력', settings: '설정(메일 문구)', sap: '자료: 월별 SAP 물류비',
  shipment: '자료: 선적진행현황', packing: '자료: 팔레트 패킹정보', vendors: '물류비 업체 관리', team: '팀원 관리'
};
const TEAM = { checks: 've', confirm: 've', status: 've', history: 've', extra: 've', settings: 've', sap: 've', shipment: 've', packing: 've', vendors: 've', team: 've' };
const INTERNAL = { checks: 've', confirm: 'v', history: 'v' };
export const DEFAULT_PERMS = { team: TEAM, internal: INTERNAL };

export async function getAccess(pool, user) {
  const email = String(user.email).toLowerCase();
  const member = (await pool.query('SELECT * FROM logi_members WHERE LOWER(email) = $1', [email])).rows[0] || null;
  if (user.role === 'super_admin') {
    return { member, superAdmin: true, perms: Object.fromEntries(Object.keys(MENUS).map(k => [k, 've'])) };
  }
  let perms = user.role === 'admin' ? TEAM : user.role === 'staff' ? INTERNAL : {};
  if (member && !member.active) perms = {};
  else if (member?.perms) perms = member.perms;
  if (['admin', 'staff'].includes(user.role) && (!member || member.active) && !perms.confirm) perms = { ...perms, confirm: 'v' };
  return { member, superAdmin: false, perms };
}
