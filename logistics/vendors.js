// 물류비 업체: 입찰 포워더(forwarders)와 완전히 분리한 업체 목록과 로그인 계정
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { fail } from './common.js';

export const VENDOR_ROLE = 'logi_vendor';
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

// 요청서의 업체 이름 (이메일은 화면에서 직접 입력한다)
const INITIAL = [
  ['forwarder', ['고려해운', '도성', '로릭코리아', '서중물류', '에스제이 글로벌 로지스틱스', '씨제이 대한통운', '(주)디맥스코 스피디박스', '아이온', '유니코 로지스', '판토스 해상운송', 'MNC', 'New world Shipping(NWS)', 'Lodestar', '예일', '제이월드로지스틱스코리아']],
  ['broker', ['뮤추얼 스탠다드', '세인']],
  ['other', ['판토스 부산 물류', '콜마(팔레트)', '리더스 전산']]
];

export async function initVendorDB(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS logi_vendors (
      id VARCHAR(50) PRIMARY KEY, name VARCHAR(100) NOT NULL UNIQUE, emails JSONB NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS logi_vendor_accounts (
      email VARCHAR(200) PRIMARY KEY, password_hash VARCHAR(200) NOT NULL, is_first_login BOOLEAN NOT NULL DEFAULT TRUE
    );
    CREATE TABLE IF NOT EXISTS logi_settings (key VARCHAR(30) PRIMARY KEY, value JSONB NOT NULL);
  `);
  const seeded = await db.query("INSERT INTO logi_settings VALUES ('vendors_seeded', 'true') ON CONFLICT DO NOTHING RETURNING key");
  if (!seeded.rowCount) return;
  for (const [type, names] of INITIAL) {
    for (const name of names) {
      const id = crypto.randomUUID();
      await db.query('INSERT INTO logi_vendors (id, name) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [id, name]);
      if (type !== 'forwarder') await db.query('INSERT INTO logi_vendor_info (forwarder_id, type) SELECT id, $2 FROM logi_vendors WHERE name = $1 ON CONFLICT DO NOTHING', [name, type]);
    }
  }
}

// 로그인한 이메일이 속한 업체. 중지한 업체는 없는 것으로 본다
export async function findVendorByEmail(db, email) {
  const r = await db.query(`
    SELECT v.id, v.name FROM logi_vendors v LEFT JOIN logi_vendor_info i ON i.forwarder_id = v.id
    WHERE v.emails ? $1 AND COALESCE(i.active, TRUE)`, [String(email || '').trim().toLowerCase()]);
  return r.rows[0] || null;
}

// 계정마다 다른 임시 비밀번호. 담당자 화면에 한 번만 보여 준다
export const tempPassword = () => crypto.randomBytes(9).toString('base64url');

export function cleanLoginEmails(list) {
  const emails = [...new Set((list || []).map(e => String(e).trim().toLowerCase()).filter(Boolean))];
  if (emails.length > 3 || emails.some(e => !EMAIL.test(e))) fail(400, '로그인 이메일은 형식에 맞게 3개까지 입력해 주세요.');
  return emails;
}

// 업체의 로그인 계정을 이메일 목록에 맞춘다. 새 계정의 임시 비밀번호를 돌려준다
export async function syncVendorAccounts(db, vendorId, emails) {
  const before = (await db.query('SELECT emails FROM logi_vendors WHERE id = $1', [vendorId])).rows[0].emails;
  const created = [];
  for (const email of emails) {
    const used = (await db.query('SELECT 1 FROM logi_vendors WHERE id <> $1 AND emails ? $2', [vendorId, email])).rowCount;
    if (used) fail(400, `${email} 은 다른 업체에 등록되어 있습니다.`);
    if ((await db.query('SELECT 1 FROM logi_vendor_accounts WHERE email = $1', [email])).rowCount) continue;
    const password = tempPassword();
    await db.query('INSERT INTO logi_vendor_accounts (email, password_hash) VALUES ($1,$2)', [email, await bcrypt.hash(password, 10)]);
    created.push({ email, password });
  }
  for (const email of before.filter(e => !emails.includes(e))) {
    await db.query('DELETE FROM logi_vendor_accounts WHERE email = $1', [email]);
  }
  await db.query('UPDATE logi_vendors SET emails = $2 WHERE id = $1', [vendorId, JSON.stringify(emails)]);
  return created;
}

export async function resetVendorPassword(db, email) {
  const password = tempPassword();
  const r = await db.query('UPDATE logi_vendor_accounts SET password_hash = $1, is_first_login = true WHERE email = $2', [await bcrypt.hash(password, 10), email]);
  if (!r.rowCount) fail(404, '계정을 찾을 수 없습니다.');
  return { email, password };
}

export async function resetPassword(db, email, role) {
  const password = tempPassword();
  const r = await db.query('UPDATE users SET password_hash = $1, is_first_login = true WHERE LOWER(TRIM(email)) = $2 AND role = $3',
    [await bcrypt.hash(password, 10), email, role]);
  if (!r.rowCount) fail(404, '계정을 찾을 수 없습니다.');
  return { email, password };
}
