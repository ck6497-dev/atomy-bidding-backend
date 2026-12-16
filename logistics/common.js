// 월 물류비 공통: 오류, 월 계산, 권한
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const fail = (status, message) => { throw new HttpError(status, message); };

export const BROKER_ROW = '관세사';
export const WAREHOUSE_ROW = '부산항 물류센터';
export const isReference = name => String(name).includes('과경'); // 판토스 과경: 참고 항목, 합계 제외
export const hasWarehouseRow = name => /판토스|pantos/i.test(name) && !/과경|부산/.test(name);

// 지난 달 (한국 시간 기준)
export function lastMonth() {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}
export const isMonth = m => /^\d{4}-(0[1-9]|1[0-2])$/.test(m || '');
export function checkMonth(month) {
  if (!isMonth(month)) fail(400, '월 형식이 올바르지 않습니다.');
  if (month > lastMonth()) fail(400, '지난 달까지만 선택할 수 있습니다.');
  return month;
}
export function prevMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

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
  return { member, superAdmin: false, perms };
}
