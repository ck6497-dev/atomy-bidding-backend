// 월 물류비 2단계 이후: 내부 확인, 세금계산서 메일, 팀원, 업체 정보, 기타 비용, 과거 내역, 자료 관리
import express from 'express';
import ExcelJS from 'exceljs';
import crypto from 'crypto';
import { Readable } from 'stream';
import bcrypt from 'bcrypt';
import { COUNTRIES, COUNTRY_NAMES, REGION_OF, EXTRA_ROWS } from './master.js';
import {
  fail, checkMonth, isMonth, prevMonth, lastMonth, isReference, getAccess,
  MENUS, DEFAULT_PERMS, BROKER_ROW, WAREHOUSE_ROW, vendorOrder, fixedOrder
} from './common.js';
import { cleanLoginEmails, syncVendorAccounts, resetPassword, resetVendorPassword, tempPassword, VENDOR_ROLE } from './vendors.js';
import { inviteVendor, noticeMail, accountMail } from './invite.js';
import { registerReminder } from './reminder.js';

const ASSIGNABLE = [...COUNTRY_NAMES, BROKER_ROW, WAREHOUSE_ROW];
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAIL_DEFAULT = {
  subject: '[애터미] {업체명} {월} 세금계산서 발행 요청드립니다',
  body: '{업체명} 담당자님, 안녕하세요. 애터미 물류팀입니다.\n\n{월} 내역 확인이 완료되었습니다. 아래 금액으로 세금계산서 발행을 부탁드립니다.\n\n[요청 금액]\n해상: {해상금액}원\n항공: {항공금액}원\n\n[발행 방식]\n정발행(국세청 자동승인)으로 꼭 부탁드립니다.\n정발행이 아닌 방식으로 발행되면 내부 처리 시간이 크게 늘어나고 절차도 매우 번거로워집니다.\n이미 정발행으로 진행 중이시면 앞으로도 동일하게 발행해 주시면 됩니다.\n\n[세금계산서 받을 이메일]\n{내메일}\n\n감사합니다.'
};
const SAP_COLUMNS = ['판매처', '판매처명', '국가', '국가명', '월', '수출금액', '해상포워딩 비용', '항공운송 비용', '포워딩 비용 합계', '해상BL 건수', 'AIR BL 건수', '물류비 비율'];
const SHIPMENT_COLUMNS = ['선적상태', '판매처', '판매처명', '판매오더', '고객P/ONo.(차수)', '오더생성일', '최종선적일', 'ETD', 'ETA', '발주경과일', '자재코드', '고객자재', '자재명', '오더수량', '출고수량', '수출가', '수출통화', '구매오더단가', '구매통화', '공급업체', '미납수량', '단위', '납품요청일', '운송방법'];

export async function initExtraDB(pool) {
  await pool.query(`
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('super_admin', 'admin', 'forwarder', 'staff', 'logi_vendor'));
    CREATE TABLE IF NOT EXISTS logi_members (
      id SERIAL PRIMARY KEY, name VARCHAR(100) NOT NULL, email VARCHAR(200),
      role VARCHAR(20) NOT NULL DEFAULT 'internal', perms JSONB, active BOOLEAN NOT NULL DEFAULT TRUE
    );
    CREATE TABLE IF NOT EXISTS logi_member_countries (
      member_id INT NOT NULL REFERENCES logi_members(id) ON DELETE CASCADE,
      country VARCHAR(50) NOT NULL, from_month CHAR(7) NOT NULL DEFAULT '0000-00', to_month CHAR(7),
      PRIMARY KEY (member_id, country, from_month)
    );
    CREATE TABLE IF NOT EXISTS logi_checks (
      month CHAR(7) NOT NULL, forwarder_id VARCHAR(50) NOT NULL, member_id INT NOT NULL, kind VARCHAR(3) NOT NULL,
      state VARCHAR(10) NOT NULL, memo TEXT, at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (month, forwarder_id, member_id, kind)
    );
    CREATE TABLE IF NOT EXISTS logi_air_reasons (
      month CHAR(7) NOT NULL, forwarder_id VARCHAR(50) NOT NULL, country VARCHAR(50) NOT NULL, reason TEXT NOT NULL,
      PRIMARY KEY (month, forwarder_id, country)
    );
    CREATE TABLE IF NOT EXISTS logi_mail_log (
      id SERIAL PRIMARY KEY, month CHAR(7) NOT NULL, forwarder_id VARCHAR(50) NOT NULL,
      receivers TEXT NOT NULL, by_email VARCHAR(200) NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS logi_tax_done (
      month CHAR(7) NOT NULL, forwarder_id VARCHAR(50) NOT NULL, kind VARCHAR(3) NOT NULL,
      PRIMARY KEY (month, forwarder_id, kind)
    );
    CREATE TABLE IF NOT EXISTS logi_vendor_info (
      forwarder_id VARCHAR(50) PRIMARY KEY, type VARCHAR(10) NOT NULL DEFAULT 'forwarder',
      tax_emails JSONB NOT NULL DEFAULT '[]', memo TEXT, active BOOLEAN NOT NULL DEFAULT TRUE
    );
    CREATE TABLE IF NOT EXISTS logi_settings (key VARCHAR(30) PRIMARY KEY, value JSONB NOT NULL);
    CREATE TABLE IF NOT EXISTS logi_items (
      id SERIAL PRIMARY KEY, name VARCHAR(100) NOT NULL UNIQUE, vendor VARCHAR(100) NOT NULL DEFAULT '',
      include_ratio BOOLEAN NOT NULL DEFAULT FALSE, active BOOLEAN NOT NULL DEFAULT TRUE
    );
    CREATE TABLE IF NOT EXISTS logi_item_costs (
      month CHAR(7) NOT NULL, item_id INT NOT NULL REFERENCES logi_items(id) ON DELETE CASCADE,
      amount BIGINT, filename VARCHAR(255), content BYTEA, PRIMARY KEY (month, item_id)
    );
    CREATE TABLE IF NOT EXISTS logi_sap (
      key VARCHAR(30) NOT NULL, month CHAR(7) NOT NULL, data JSONB NOT NULL, PRIMARY KEY (key, month)
    );
    ALTER TABLE logi_mail_log ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'tax';
    CREATE TABLE IF NOT EXISTS logi_vendor_cost (
      key VARCHAR(100) NOT NULL, month CHAR(7) NOT NULL, data JSONB NOT NULL, PRIMARY KEY (key, month)
    );
    CREATE TABLE IF NOT EXISTS logi_packing (code VARCHAR(100) PRIMARY KEY, data JSONB NOT NULL);
    CREATE TABLE IF NOT EXISTS logi_shipment (code VARCHAR(100) PRIMARY KEY, data JSONB NOT NULL);
    ALTER TABLE logi_uploads ADD COLUMN IF NOT EXISTS period VARCHAR(30);
    ALTER TABLE logi_members ADD COLUMN IF NOT EXISTS proxy BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE TABLE IF NOT EXISTS logi_auto_remind (
      month VARCHAR(7) NOT NULL, forwarder_id VARCHAR(50) NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (month, forwarder_id)
    );
    CREATE TABLE IF NOT EXISTS logi_vendor_members (
      forwarder_id VARCHAR(50) NOT NULL, member_id INT NOT NULL, PRIMARY KEY (forwarder_id, member_id)
    );
    CREATE TABLE IF NOT EXISTS logi_new_products (code VARCHAR(100) PRIMARY KEY, status VARCHAR(20) NOT NULL DEFAULT '신규');
    CREATE TABLE IF NOT EXISTS logi_uploads (
      id SERIAL PRIMARY KEY, tab VARCHAR(10) NOT NULL, filename VARCHAR(255), by_email VARCHAR(200) NOT NULL,
      added INT, changed INT, same INT, previous JSONB, at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    INSERT INTO logi_items (name, vendor) VALUES
      ('수출용 팔레트', '콜마비앤에이치'), ('DHL 특송비용', 'DHL'), ('구매확인서 발급 수수료', '은행'), ('수출용 라벨', '리더스전산')
      ON CONFLICT (name) DO NOTHING;
  `);
}

// 제출된 내용과 담당자-국가 표로 확인 항목을 만든다
export async function buildChecks(pool, month) {
  const q = (text, params = [month]) => pool.query(text, params).then(r => r.rows);
  const [subs, rows, members, checks, reasons, mails, taxes, info, files] = await Promise.all([
    q(`SELECT s.*, f.name FROM logi_submissions s JOIN logi_vendors f ON f.id = s.forwarder_id WHERE s.month = $1 ORDER BY f.name`),
    q('SELECT r.* FROM logi_rows r JOIN logi_submissions s ON s.id = r.submission_id WHERE s.month = $1 ORDER BY r.position'),
    q(`SELECT m.id, m.name, m.email, c.country FROM logi_members m JOIN logi_member_countries c ON c.member_id = m.id
       WHERE m.active AND c.from_month <= $1 AND (c.to_month IS NULL OR c.to_month >= $1) ORDER BY m.id`),
    q('SELECT * FROM logi_checks WHERE month = $1'),
    q('SELECT * FROM logi_air_reasons WHERE month = $1'),
    q("SELECT * FROM logi_mail_log WHERE month = $1 AND kind = 'tax' ORDER BY at"),
    q('SELECT * FROM logi_tax_done WHERE month = $1'),
    q('SELECT * FROM logi_vendor_info', []),
    q('SELECT f.id, f.filename, f.submission_id FROM logi_files f JOIN logi_submissions s ON s.id = f.submission_id WHERE s.month = $1')
  ]);
  subs.sort(fixedOrder);
  const checkers = await vendorCheckers(pool);
  const proxies = await q('SELECT id, name FROM logi_members WHERE proxy AND active ORDER BY id', []);
  const unassigned = new Set();
  const vendors = subs.map(s => {
    const mine = rows.filter(r => r.submission_id === s.id).map(r => ({
      country: r.country, sea_cost: Number(r.sea_cost || 0), air_cost: Number(r.air_cost || 0),
      sea_bl: Number(r.sea_bl || 0), air_bl: Number(r.air_bl || 0), co_fee: Number(r.co_fee || 0), decl_fee: Number(r.decl_fee || 0), etc_fee: Number(r.etc_fee || 0)
    }));
    const vi = info.find(i => i.forwarder_id === s.forwarder_id);
    const submitted = s.status === 'submitted';
    const items = [];
    const orphans = []; // 담당자가 지정되지 않은 국가 (전체 보기에서만 쓴다)
    if (submitted) {
      for (const r of mine) {
        for (const [kind, on] of [['sea', r.sea_cost > 0], ['air', r.air_cost > 0 || r.air_bl > 0]]) {
          if (!on) continue;
          let owners = checkers.get(s.forwarder_id) || members.filter(m => m.country === r.country);
          if (!owners.length) {
            unassigned.add(r.country);
            let item = orphans.find(i => i.kind === kind);
            if (!item) orphans.push(item = { memberId: null, member: '담당자 없음', kind, countries: [], state: 'wait', memo: '', at: null });
            item.countries.push(r);
            owners = proxies;
          }
          for (const m of owners) {
            let item = items.find(i => i.memberId === m.id && i.kind === kind);
            if (!item) {
              const c = checks.find(x => x.forwarder_id === s.forwarder_id && x.member_id === m.id && x.kind === kind);
              items.push(item = { memberId: m.id, member: m.name, kind, countries: [], state: c?.state || 'wait', memo: c?.memo || '', at: c?.at || null });
            }
            item.countries.push(r);
          }
        }
      }
    }
    const air = mine.filter(r => submitted && (r.air_cost > 0 || r.air_bl > 0)).map(r => ({
      country: r.country, amount: r.air_cost,
      reason: reasons.find(x => x.forwarder_id === s.forwarder_id && x.country === r.country)?.reason || ''
    }));
    const pending = items.filter(i => i.state !== 'ok').length;
    const unowned = !proxies.length && !checkers.has(s.forwarder_id) && mine.some(r => (r.sea_cost > 0 || r.air_cost > 0 || r.air_bl > 0) && !members.some(m => m.country === r.country));
    return {
      id: s.forwarder_id, name: s.name, type: vi?.type || 'forwarder', submitted, submittedAt: s.submitted_at,
      invoice: s.invoice_total === null ? null : Number(s.invoice_total),
      seaTotal: mine.reduce((t, r) => t + r.sea_cost, 0), airTotal: mine.reduce((t, r) => t + r.air_cost, 0),
      items, orphans, air, pending,
      coFee: mine.reduce((t, r) => t + r.co_fee, 0), declFee: mine.reduce((t, r) => t + r.decl_fee, 0), etcFee: mine.reduce((t, r) => t + r.etc_fee, 0),
      noCase: !!s.no_case,
      done: submitted && !s.no_case && !unowned && !pending && air.every(a => a.reason),
      taxEmails: vi?.tax_emails || [],
      mails: mails.filter(m => m.forwarder_id === s.forwarder_id),
      tax: taxes.filter(t => t.forwarder_id === s.forwarder_id).map(t => t.kind),
      files: files.filter(f => f.submission_id === s.id).map(f => ({ id: f.id, filename: f.filename }))
    };
  });
  return { vendors, unassigned: [...unassigned] };
}

// 업체별로 직접 정한 확인 담당자 (없으면 국가 담당)
async function vendorCheckers(pool) {
  const rows = (await pool.query('SELECT v.forwarder_id, m.id, m.name FROM logi_vendor_members v JOIN logi_members m ON m.id = v.member_id WHERE m.active ORDER BY m.id')).rows;
  const map = new Map();
  for (const r of rows) map.set(r.forwarder_id, [...(map.get(r.forwarder_id) || []), { id: r.id, name: r.name }]);
  return map;
}

// 확인 현황: 제출 전 업체까지 모든 업체 행과 전체 담당자 열
async function confirmBoard(pool, month) {
  const q = (text, params = []) => pool.query(text, params).then(r => r.rows);
  const [base, vendors, info, assigned, owned, mails, draftRows] = await Promise.all([
    buildChecks(pool, month),
    q('SELECT id, name FROM logi_vendors'),
    q('SELECT * FROM logi_vendor_info'),
    q('SELECT * FROM logi_vendor_countries'),
    q(`SELECT m.id, m.name, c.country FROM logi_members m JOIN logi_member_countries c ON c.member_id = m.id
       WHERE m.active AND c.from_month <= $1 AND (c.to_month IS NULL OR c.to_month >= $1) ORDER BY m.id`, [month]),
    q("SELECT * FROM logi_mail_log WHERE month = $1 AND kind = 'tax' ORDER BY at", [month]),
    q('SELECT s.forwarder_id, r.country FROM logi_rows r JOIN logi_submissions s ON s.id = r.submission_id WHERE s.month = $1', [month])
  ]);
  const checkers = await vendorCheckers(pool);
  const members = [...new Map([...owned, ...[...checkers.values()].flat()].map(m => [m.id, { id: m.id, name: m.name }])).values()].sort((a, b) => a.id - b.id);
  const list = vendors.map(v => {
    const i = info.find(x => x.forwarder_id === v.id);
    const found = base.vendors.find(x => x.id === v.id);
    const target = (i?.active ?? true) && i?.type !== 'other';
    if (!target && !found?.submitted) return null;
    let countries = i?.type === 'broker' ? [BROKER_ROW] : assigned.filter(a => a.forwarder_id === v.id).map(a => a.country);
    if (i?.type === 'warehouse') countries = [WAREHOUSE_ROW];
    countries = [...countries, ...draftRows.filter(r => r.forwarder_id === v.id).map(r => r.country)];
    const expected = checkers.has(v.id) ? checkers.get(v.id).map(m => m.id) : [...new Set(owned.filter(m => countries.includes(m.country)).map(m => m.id))];
    // 담당자별 담당 국가. 업체별로 담당자를 정한 곳은 이름만 보여 준다
    const owners = expected.map(id => ({
      id, name: members.find(m => m.id === id)?.name,
      countries: checkers.has(v.id) ? [] : [...new Set(owned.filter(m => m.id === id && countries.includes(m.country)).map(m => m.country))]
    }));
    return {
      owners,
      ...(found || {
        id: v.id, name: v.name, type: i?.type || 'forwarder', submitted: false, items: [], air: [], pending: 0, done: false,
        seaTotal: 0, airTotal: 0, tax: [], taxEmails: i?.tax_emails || [], mails: mails.filter(m => m.forwarder_id === v.id)
      }),
      expected
    };
  }).filter(Boolean).sort(fixedOrder);
  return { vendors: list, members, unassigned: base.unassigned };
}

// SAP에서 내려받은 파일의 열 제목 (왼쪽) → 저장하는 이름 (띄어쓰기 없이)
const HEADER_ALIAS = {
  도착국가: '국가', 선적월: '월', Air포워딩비용: '항공운송비용', '해상B/L건수': '해상BL건수', 'AirB/L건수': 'AIRBL건수', '물류비비중(%)': '물류비비율'
};

const plain = v => v && typeof v === 'object' && !(v instanceof Date) ? (v.result ?? v.text ?? v.richText?.map(t => t.text).join('') ?? '') : v;
const BIG_FILE = 1.5 * 1024 * 1024;

async function readBigSheets(buffer) {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from(buffer),
    { sharedStrings: 'cache', styles: 'cache', hyperlinks: 'ignore', worksheets: 'emit', entries: 'emit' });
  const sheets = [];
  for await (const ws of reader) {
    const out = [];
    for await (const row of ws) out.push(Array.from(row.values.slice(1), plain));
    sheets.push(out);
  }
  return sheets;
}

// 업로드 파일 읽기 (xlsx 또는 CSV). 제목 줄을 찾아 열 이름으로 읽는다
async function readTable(buffer, filename, required) {
  const sheets = [];
  if (/\.csv$/i.test(filename)) {
    const text = buffer.toString('utf8').replace(/^﻿/, '');
    sheets.push(text.split(/\r?\n/).map(line => (line.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || [])
      .map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'))));
  } else if (buffer.length > BIG_FILE) {
    try { sheets.push(...await readBigSheets(buffer)); } catch { fail(400, '엑셀(xlsx) 또는 CSV 파일을 읽을 수 없습니다.'); }
  } else {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buffer); } catch { fail(400, '엑셀(xlsx) 또는 CSV 파일을 읽을 수 없습니다.'); }
    wb.worksheets.forEach(ws => {
      const out = [];
      ws.eachRow(row => {
        const cells = [];
        row.eachCell({ includeEmpty: true }, (cell, n) => {
          const v = cell.value;
          cells[n - 1] = plain(v);
        });
        out.push(cells);
      });
      sheets.push(out);
    });
  }
  const records = [];
  const norm = v => { const s = String(v ?? '').replace(/\s/g, ''); return HEADER_ALIAS[s] || s; };
  let found = false, missing = required;
  for (const rows of sheets) {
    const at = rows.findIndex(r => required.every(name => r.some(c => norm(c) === norm(name))));
    if (at < 0) {
      const best = rows.map(r => required.filter(name => !r.some(c => norm(c) === norm(name)))).sort((a, b) => a.length - b.length)[0];
      if (best && best.length < missing.length) missing = best;
      continue;
    }
    found = true;
    const head = rows[at].map(c => String(c ?? '').trim());
    const names = head.map(h => h && norm(h));
    for (let i = at + 1; i < rows.length; i++) {
      const r = rows[i];
      rows[i] = null; // 옮긴 줄은 바로 비워 메모리를 아낀다
      if (!r?.some(c => c !== null && c !== undefined && c !== '')) continue;
      const rec = { _line: i + 1 };
      names.forEach((h, k) => { if (h) rec[h] = r[k] ?? ''; });
      if (!Object.values(rec).some(v => String(v).trim() === '합계')) records.push(rec);
    }
  }
  if (!found) fail(400, `필요한 열이 없습니다: ${missing.join(', ')}`);
  return records;
}

// 백데이터 파일의 "업체별 물류비 2026" 시트: 업체 × 1~12월 금액
async function readVendorCost(buffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { fail(400, '엑셀(xlsx) 파일을 읽을 수 없습니다.'); }
  const sheets = wb.worksheets.filter(ws => /^업체별\s*물류비\s*\d{4}/.test(ws.name));
  if (!sheets.length) fail(400, '"업체별 물류비 2026" 같은 이름의 시트가 없습니다.');
  const value = c => (c && typeof c === 'object' && !(c instanceof Date) ? (c.result ?? null) : c);
  const out = [], errors = [];
  let skipped = 0;
  for (const ws of sheets) {
    const year = ws.name.match(/(\d{4})/)[1];
    let head = null;
    ws.eachRow((row, n) => {
      const cells = row.values.slice(1).map(value);
      if (!head) {
        const cols = cells.map((c, i) => [/^(\d{1,2})월$/.exec(String(c ?? '').trim())?.[1], i]).filter(([m]) => m);
        if (cols.length >= 12 && cells.some(c => String(c).trim() === '구분')) head = cols.map(([m, i]) => [String(m).padStart(2, '0'), i]);
        return;
      }
      if (head.done) return;
      const group = String(cells[0] ?? '').trim(), name = String(cells[1] ?? '').trim();
      if (!group && !name) { head.done = true; return; } // 표가 끝남(아래 설명 줄은 읽지 않음)
      if (!name || ['소계', '총합계'].includes(name) || ['소계', '총합계'].includes(group)) return;
      for (const [mm, i] of head) {
        const v = cells[i];
        if (v === null || v === undefined || v === '') continue;
        const amount = toNumber(v);
        const month = `${year}-${mm}`;
        if (Number.isNaN(amount)) { errors.push(`${ws.name} ${n}행 ${name} ${mm}월: 숫자가 아닙니다`); continue; }
        if (month >= thisMonthKst()) { skipped++; continue; }
        out.push({ key: name, month, data: { 업체: name, 구분: group === '물류비 외' ? '물류비 외' : '물류비', 월: month, 금액: amount } });
      }
    });
    if (!head) errors.push(`${ws.name}: "구분"과 1월~12월 제목 줄을 찾지 못했습니다`);
  }
  return { out, errors, skipped };
}

function toNumber(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(String(v).replace(/[,%원\s]/g, ''));
  return Number.isFinite(n) ? n : NaN;
}
function toMonth(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 7);
  const m = /^(\d{4})\D?(\d{1,2})/.exec(String(v).trim());
  const out = m ? `${m[1]}-${m[2].padStart(2, '0')}` : '';
  return isMonth(out) ? out : null;
}

// 이번 달(한국 시간) 이후 자료는 아직 진행 중이라 SAP 에 수출금액만 있고 비용은 0이므로 읽지 않는다
const thisMonthKst = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);

function parseSap(records) {
  const out = [], errors = [];
  let skipped = 0;
  const byId = new Map();
  for (const r of records) {
    const get = name => r[name.replace(/\s/g, '')];
    const month = toMonth(get('월'));
    const seller = String(get('판매처') ?? '').trim();
    const code = String(get('국가') ?? '').trim();
    if (!seller && !code) continue; // 맨 아래 합계 줄
    const nums = Object.fromEntries(SAP_COLUMNS.slice(5).map(c => [c, toNumber(get(c))]));
    const why = !month ? '월을 읽을 수 없습니다' : Object.values(nums).some(Number.isNaN) ? '숫자가 아닌 값이 있습니다'
      : nums['포워딩 비용 합계'] !== null && Math.abs(nums['포워딩 비용 합계'] - (nums['해상포워딩 비용'] || 0) - (nums['항공운송 비용'] || 0)) > 1 ? '합계가 해상+항공과 다릅니다' : null;
    if (why) { errors.push(`${r._line}행: ${why}`); continue; }
    if (month >= thisMonthKst()) { skipped++; continue; }
    const key = ['98', '99'].includes(code) ? `c:${code}` : seller || `c:${code}`;
    const data = { 판매처: seller, 판매처명: String(get('판매처명') ?? ''), 국가: code, 국가명: String(get('국가명') ?? ''), 월: month, ...nums };
    // 한 판매처가 같은 달에 두 줄이면(SAP 에서 영국처럼) 비용·건수는 더하고, 똑같이 반복된 수출금액은 한 번만 센다
    const first = byId.get(`${key}|${month}`);
    if (first) {
      for (const c of ['해상포워딩 비용', '항공운송 비용', '포워딩 비용 합계', '해상BL 건수', 'AIR BL 건수']) {
        if (data[c] !== null) first[c] = (first[c] || 0) + data[c];
      }
      if (data.수출금액 !== null && data.수출금액 !== first.수출금액) first.수출금액 = (first.수출금액 || 0) + data.수출금액;
      first['물류비 비율'] = first.수출금액 ? Math.round(first['포워딩 비용 합계'] / first.수출금액 * 10000) / 100 : null;
      continue;
    }
    byId.set(`${key}|${month}`, data);
    out.push({ key, month, data });
  }
  return { out, errors, skipped };
}

export function registerExtra(router, { pool, authenticateToken, sendMail }) {
  const need = (menu, mode = 'v') => async (req, res, next) => {
    req.access = await getAccess(pool, req.user);
    if (!req.access.perms[menu]?.includes(mode)) return res.status(403).json({ error: '이 메뉴의 권한이 없습니다.' });
    next();
  };
  const rawBody = express.raw({ type: 'application/octet-stream', limit: 50 * 1024 * 1024 });
  const q = (text, params) => pool.query(text, params).then(r => r.rows);
  const sendXlsx = async (res, filename, sheets) => {
    const wb = new ExcelJS.Workbook();
    for (const s of sheets) {
      const ws = wb.addWorksheet(s.name);
      ws.addRow(s.header);
      s.rows.forEach(r => ws.addRow(r));
      ws.getRow(1).font = { bold: true };
      ws.columns.forEach(c => { c.width = 18; });
    }
    res.setHeader('Content-Type', XLSX);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  };
  const setting = async (key, fallback) => (await q('SELECT value FROM logi_settings WHERE key = $1', [key]))[0]?.value ?? fallback;

  router.get('/me', async (req, res) => {
    const a = await getAccess(pool, req.user);
    res.json({ perms: a.perms, superAdmin: a.superAdmin, name: a.member?.name || null, menus: MENUS, assignable: ASSIGNABLE });
  });

  // ── 내 확인 목록 ──────────────────────────────
  router.get('/checks/:month', need('checks'), async (req, res) => {
    const month = checkMonth(req.params.month);
    const me = req.access.member;
    // 팀원은 모든 업체를 본다. 확인 처리는 자기 담당 항목만 할 수 있다
    const data = await confirmBoard(pool, month);
    const countries = me ? (await q('SELECT country FROM logi_member_countries WHERE member_id = $1 AND from_month <= $2 AND (to_month IS NULL OR to_month >= $2)', [me.id, month])).map(r => r.country) : [];
    const items = data.vendors.flatMap(v => {
      const base = { forwarderId: v.id, vendor: v.name, type: v.type, submittedAt: v.submittedAt, total: v.seaTotal + v.airTotal, invoice: v.invoice, files: v.files || [] };
      if (!v.submitted || v.noCase) return [{ ...base, files: [], kind: 'sea', countries: [], state: v.noCase ? 'nocase' : 'none', memo: '', reasons: [], member: '', mine: false, peers: [], owners: v.owners }];
      const every = [...v.items, ...(v.orphans || [])];
      return ['sea', 'air'].flatMap(kind => {
        const list = every.filter(i => i.kind === kind);
        const peers = list.filter(i => i.memberId).map(i => ({ name: i.member, state: i.state }));
        const make = (i, extra) => ({ ...base, kind, peers, ...i, ...extra, reasons: kind === 'air' ? v.air.filter(a => (extra.countries || i.countries).some(c => c.country === a.country)) : [] });
        const own = list.find(i => me && i.memberId === me.id);
        const out = own ? [make(own, { countries: own.countries, mine: true })] : [];
        // 내 담당이 아닌 국가는 한 줄로 묶어 보기만 한다
        const rest = list.filter(i => i !== own);
        const others = [...new Map(rest.flatMap(i => i.countries).map(c => [c.country, c])).values()].filter(c => !own?.countries.some(o => o.country === c.country));
        if (others.length) {
          const owners = rest.filter(i => i.countries.some(c => others.some(o => o.country === c.country)));
          const state = owners.some(i => i.state === 'problem') ? 'problem' : owners.every(i => i.state === 'ok') ? 'ok' : 'wait';
          const proxied = !!me?.proxy && rest.some(i => String(i.memo).startsWith(`${me.name} 대신 확인`));
          out.push(make(owners[0], { countries: others, mine: false, proxied, state, memo: owners.map(i => i.memo).filter(Boolean).join(' / '), member: [...new Set(owners.map(i => i.member))].join(', ') }));
        }
        return out;
      });
    });
    res.json({ items, countries, all: true, registered: !!me, proxy: !!me?.proxy });
  });

  router.post('/checks/:month', need('checks', 'e'), async (req, res) => {
    const month = checkMonth(req.params.month);
    const { forwarderId, kind, state, memo, reasons, proxy } = req.body;
    const me = req.access.member;
    const vendor = (await buildChecks(pool, month)).vendors.find(v => v.id === forwarderId);
    if (proxy && !me?.proxy) fail(403, '담당자 대신 확인할 권한이 없습니다.');
    // proxy: 다른 담당자의 항목을 대신 처리한다. 이미 확인한 담당자의 기록은 건드리지 않는다
    const by = `${me?.name} 대신 확인`;
    const all = (vendor?.items || []).filter(i => i.kind === kind);
    const targets = !me ? [] : !proxy ? all.filter(i => i.memberId === me.id)
      : all.filter(i => i.memberId !== me.id && (state === 'wait' ? String(i.memo).startsWith(by) : i.state !== 'ok'));
    if (!targets.length) fail(404, proxy ? '대신 처리할 항목이 없습니다.' : '내 확인 항목이 아닙니다.');
    if (!['ok', 'problem', 'wait'].includes(state)) fail(400, '상태가 올바르지 않습니다.');
    if (state === 'problem' && !String(memo || '').trim()) fail(400, '문제 내용을 적어 주세요.');
    if (kind === 'air') {
      for (const c of new Map(targets.flatMap(i => i.countries).map(c => [c.country, c])).values()) {
        const text = String(reasons?.[c.country] || '').trim();
        if (text) await q(`INSERT INTO logi_air_reasons VALUES ($1,$2,$3,$4) ON CONFLICT (month, forwarder_id, country) DO UPDATE SET reason = $4`, [month, forwarderId, c.country, text]);
        else if (state === 'ok' && !vendor.air.find(a => a.country === c.country)?.reason) fail(400, `${c.country} AIR 사유를 입력해 주세요.`);
      }
    }
    const note = [proxy ? by : '', String(memo || '').trim()].filter(Boolean).join(': ').slice(0, 1000) || null;
    for (const t of targets) {
      await q(`INSERT INTO logi_checks (month, forwarder_id, member_id, kind, state, memo) VALUES ($1,$2,$3,$4,$5,$6)
               ON CONFLICT (month, forwarder_id, member_id, kind) DO UPDATE SET state = $5, memo = $6, at = NOW()`,
      [month, forwarderId, t.memberId, kind, state, note]);
    }
    await q('INSERT INTO logi_history (month, forwarder_id, action, by_email, note) VALUES ($1,$2,$3,$4,$5)', [month, forwarderId, `check_${state}`, req.user.email, proxy ? `${kind} (대신: ${targets.map(t => t.member).join(', ')})` : kind]);
    res.json({ message: '저장했습니다.' });
  });

  // ── 확인 현황 / 세금계산서 메일 ────────────────
  router.get('/confirm/:month', need('confirm'), async (req, res) => {
    const month = checkMonth(req.params.month);
    res.json({ ...await confirmBoard(pool, month), template: await setting('mail', MAIL_DEFAULT), canEdit: req.access.perms.confirm.includes('e'), canNoCase: !!req.access.perms.status?.includes('e'), myId: req.access.member?.id || null });
  });

  router.post('/confirm/:month/mail-sent', need('confirm', 'e'), async (req, res) => {
    await q('INSERT INTO logi_mail_log (month, forwarder_id, receivers, by_email) VALUES ($1,$2,$3,$4)',
      [checkMonth(req.params.month), String(req.body.forwarderId), String(req.body.receivers), req.user.email]);
    res.json({ message: '발송 기록을 남겼습니다.' });
  });

  router.post('/remind/:month/sent', need('status'), async (req, res) => {
    await q("INSERT INTO logi_mail_log (month, forwarder_id, receivers, by_email, kind) VALUES ($1,$2,$3,$4,'remind')",
      [checkMonth(req.params.month), String(req.body.forwarderId), String(req.body.receivers), req.user.email]);
    res.json({ message: '발송 기록을 남겼습니다.' });
  });

  router.put('/confirm/:month/tax', need('confirm', 'e'), async (req, res) => {
    const month = checkMonth(req.params.month);
    const { forwarderId, kind, done } = req.body;
    if (!['sea', 'air'].includes(kind)) fail(400, '형식 오류');
    await q('DELETE FROM logi_tax_done WHERE month = $1 AND forwarder_id = $2 AND kind = $3', [month, forwarderId, kind]);
    if (done) await q('INSERT INTO logi_tax_done VALUES ($1,$2,$3)', [month, forwarderId, kind]);
    res.json({ message: '저장했습니다.' });
  });

  router.put('/settings/mail', need('settings', 'e'), async (req, res) => {
    const value = { subject: String(req.body.subject || '').slice(0, 200), body: String(req.body.body || '').slice(0, 4000) };
    if (!value.subject.trim() || !value.body.trim()) fail(400, '제목과 본문을 입력해 주세요.');
    await q(`INSERT INTO logi_settings VALUES ('mail', $1) ON CONFLICT (key) DO UPDATE SET value = $1`, [JSON.stringify(value)]);
    res.json({ message: '메일 문구를 저장했습니다.' });
  });

  // ── 팀원 관리 ─────────────────────────────────
  router.get('/team', need('team'), async (req, res) => {
    const members = await q(`SELECT m.*, u.is_first_login, u.role AS account_role, u.id IS NOT NULL AS has_account FROM logi_members m LEFT JOIN users u ON LOWER(u.email) = LOWER(m.email) ORDER BY m.id`);
    const countries = await q('SELECT * FROM logi_member_countries WHERE to_month IS NULL OR to_month >= $1', [lastMonth()]);
    res.json({
      members: members.map(m => ({ ...m, countries: countries.filter(c => c.member_id === m.id) })),
      defaults: DEFAULT_PERMS, canManage: isManager(req)
    });
  });

  const isManager = req => req.access.superAdmin || (req.user.role === 'admin' && !!req.access.perms.team?.includes('e'));

  async function ensureAccount(email, role, created) {
    const userRole = role === 'team' ? 'admin' : 'staff';
    const found = (await q('SELECT role FROM users WHERE LOWER(email) = $1', [email]))[0];
    if (!found) {
      const password = tempPassword();
      await q('INSERT INTO users (email, password_hash, role, is_first_login) VALUES ($1,$2,$3,true)', [email, await bcrypt.hash(password, 10), userRole]);
      created.push({ email, password });
    } else if (found.role === 'forwarder' || found.role === VENDOR_ROLE) {
      fail(400, `${email} 은 업체 계정입니다. 직원 계정으로 쓸 수 없습니다.`);
    } else if (found.role === 'staff' && userRole === 'admin') {
      await q('UPDATE users SET role = $2 WHERE LOWER(email) = $1', [email, userRole]);
    }
  }

  async function setCountries(memberId, list, from) {
    const open = await q('SELECT * FROM logi_member_countries WHERE member_id = $1 AND to_month IS NULL', [memberId]);
    for (const o of open.filter(o => !list.includes(o.country))) {
      if (o.from_month >= from) await q('DELETE FROM logi_member_countries WHERE member_id = $1 AND country = $2 AND from_month = $3', [memberId, o.country, o.from_month]);
      else await q('UPDATE logi_member_countries SET to_month = $4 WHERE member_id = $1 AND country = $2 AND from_month = $3', [memberId, o.country, o.from_month, prevMonth(from)]);
    }
    for (const c of list.filter(c => !open.some(o => o.country === c))) {
      await q('INSERT INTO logi_member_countries (member_id, country, from_month) VALUES ($1,$2,$3) ON CONFLICT (member_id, country, from_month) DO UPDATE SET to_month = NULL', [memberId, c, from]);
    }
  }

  // 추가·수정. 최고관리자와 물류팀 담당자는 전부, 그 외 수정 권한자는 담당 국가만
  router.put('/team', need('team'), async (req, res) => {
    const { id, name, role, perms, active, countries, from } = req.body;
    const email = String(req.body.email || '').trim().toLowerCase();
    const sa = isManager(req);
    let memberId = Number(id) || null;
    const created = [];
    if (countries && (!Array.isArray(countries) || countries.some(c => !ASSIGNABLE.includes(c)) || !isMonth(from))) fail(400, '담당 국가와 적용 월을 확인해 주세요.');
    if (sa) {
      if (!String(name || '').trim()) fail(400, '이름을 입력해 주세요.');
      if (email && !EMAIL.test(email)) fail(400, '이메일 형식을 확인해 주세요.');
      if (!['internal', 'team'].includes(role)) fail(400, '역할을 선택해 주세요.');
      const dup = email && (await q('SELECT id FROM logi_members WHERE LOWER(email) = $1', [email]))[0];
      if (dup && dup.id !== memberId) fail(400, '이미 등록된 이메일입니다.');
      const clean = perms ? Object.fromEntries(Object.entries(perms).filter(([k, v]) => MENUS[k] && ['v', 've'].includes(v))) : null;
      const values = [name.trim(), email || null, role, clean && JSON.stringify(clean), active !== false];
      if (memberId) await q('UPDATE logi_members SET name=$1, email=$2, role=$3, perms=$4, active=$5 WHERE id=$6', [...values, memberId]);
      else memberId = (await q('INSERT INTO logi_members (name, email, role, perms, active) VALUES ($1,$2,$3,$4,$5) RETURNING id', values))[0].id;
      if (typeof req.body.proxy === 'boolean') await q('UPDATE logi_members SET proxy = $2 WHERE id = $1', [memberId, req.body.proxy]);
      if (email && active !== false) await ensureAccount(email, role, created);
      // 중지하면 내부 담당자 계정의 로그인을 막는다
      if (email && active === false) await q(`DELETE FROM users WHERE LOWER(email) = $1 AND role = 'staff'`, [email]);
    } else if (!memberId || !countries) {
      fail(403, '팀원 추가와 권한 변경은 물류팀 담당자만 할 수 있습니다.');
    }
    if (countries) await setCountries(memberId, countries, from);
    await q('INSERT INTO logi_history (month, action, by_email, note) VALUES ($1,$2,$3,$4)', ['0000-00', 'team_change', req.user.email, `member ${memberId}`]);
    res.json({ message: '저장했습니다.', id: memberId, created });
  });

  router.post('/team/:id/reset-password', need('team', 'e'), async (req, res) => {
    if (!isManager(req)) fail(403, '물류팀 담당자만 할 수 있습니다.');
    const m = (await q('SELECT email, role FROM logi_members WHERE id = $1', [Number(req.params.id) || 0]))[0];
    if (!m?.email) fail(404, '계정이 없습니다.');
    // 관리자 계정은 입찰 화면도 쓰므로 여기서는 내부 담당자만
    res.json(await resetPassword(pool, m.email.toLowerCase(), 'staff'));
  });

  // 초기값 붙여넣기: 이름 [탭] 이메일 [탭] 역할(내부/물류팀) [탭] 국가들(쉼표). 국가@2026-12 = 그 달부터, 국가~2026-11 = 그 달까지
  router.post('/team/import', need('team', 'e'), async (req, res) => {
    if (!isManager(req)) fail(403, '물류팀 담당자만 할 수 있습니다.');
    const errors = [], created = [];
    let count = 0;
    for (const line of String(req.body.text || '').split('\n').filter(l => l.trim())) {
      const [name, rawEmail = '', roleText = '', list = ''] = line.split('\t').map(s => s.trim());
      const email = rawEmail.toLowerCase();
      if (!name || (email && !EMAIL.test(email))) { errors.push(line); continue; }
      const role = roleText.includes('물류') ? 'team' : 'internal';
      let member = (await q('SELECT id FROM logi_members WHERE name = $1', [name]))[0];
      if (!member) member = (await q('INSERT INTO logi_members (name, email, role) VALUES ($1,$2,$3) RETURNING id', [name, email || null, role]))[0];
      else await q('UPDATE logi_members SET email=$2, role=$3 WHERE id=$1', [member.id, email || null, role]);
      await q('DELETE FROM logi_member_countries WHERE member_id = $1', [member.id]);
      for (const token of list.split(',').map(s => s.trim()).filter(Boolean)) {
        const m = /^(.+?)(?:@(\d{4}-\d{2}))?(?:~(\d{4}-\d{2}))?$/.exec(token);
        if (!ASSIGNABLE.includes(m[1])) { errors.push(`${name}: ${token}`); continue; }
        await q('INSERT INTO logi_member_countries VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [member.id, m[1], m[2] || '0000-00', m[3] || null]);
      }
      if (email) await ensureAccount(email, role, created).catch(e => errors.push(`${name}: ${e.message}`));
      count++;
    }
    res.json({ message: `${count}명을 반영했습니다.`, errors, created });
  });

  // ── 업체 정보 ─────────────────────────────────
  router.get('/vendor-members', need('vendors'), async (req, res) => res.json(await q('SELECT id, name FROM logi_members WHERE active ORDER BY id')));

  router.get('/vendors', need('vendors'), async (req, res) => {
    const [vendors, info, countries, users] = await Promise.all([
      q('SELECT id, name, emails FROM logi_vendors ORDER BY name'), q('SELECT * FROM logi_vendor_info'), q('SELECT * FROM logi_vendor_countries'),
      q('SELECT email, role, is_first_login FROM users WHERE role IN ($1, $2)', [VENDOR_ROLE, 'forwarder'])
    ]);
    const checkers = await vendorCheckers(pool);
    const [invites, changes] = await Promise.all([
      q("SELECT forwarder_id, by_email, at, kind FROM logi_mail_log WHERE kind IN ('notice', 'invite') ORDER BY at DESC"),
      q("SELECT forwarder_id, by_email, note, at FROM logi_history WHERE action = 'vendor_email' ORDER BY id DESC")
    ]);
    const order = await vendorOrder(pool);
    const rank = v => ['forwarder', 'broker', 'warehouse', 'other'].indexOf(info.find(x => x.forwarder_id === v.id)?.type || 'forwarder');
    vendors.sort((a, b) => rank(a) - rank(b) || order(a, b));
    res.json(vendors.map(v => {
      const i = info.find(x => x.forwarder_id === v.id);
      return {
        id: v.id, name: v.name, type: i?.type || 'forwarder', taxEmails: i?.tax_emails || [], memo: i?.memo || '', active: i?.active ?? true,
        logins: v.emails.map(email => {
          const u = users.find(x => x.email.toLowerCase() === email);
          return { email, pending: !!u?.is_first_login, shared: u?.role === 'forwarder' };
        }),
        countries: countries.filter(c => c.forwarder_id === v.id).map(c => c.country).sort((a, b) => COUNTRY_NAMES.indexOf(a) - COUNTRY_NAMES.indexOf(b)),
        checkers: (checkers.get(v.id) || []).map(m => m.id),
        noticed: invites.find(x => x.forwarder_id === v.id && x.kind === 'notice') || null,
        invited: invites.find(x => x.forwarder_id === v.id && x.kind === 'invite') || null,
        changes: changes.filter(x => x.forwarder_id === v.id).slice(0, 5)
      };
    }));
  });

  async function saveVendor(req, vendorId, isNew) {
    const { type, memo, active } = req.body;
    const name = String(req.body.name || '').trim().slice(0, 100);
    const logins = cleanLoginEmails(req.body.loginEmails);
    const emails = (req.body.taxEmails || []).map(e => String(e).trim().toLowerCase()).filter(Boolean);
    const countries = [...new Set(req.body.countries || [])];
    if (!name) fail(400, '업체 이름을 입력해 주세요.');
    if (!['forwarder', 'broker', 'warehouse', 'other'].includes(type)) fail(400, '업체 유형을 선택해 주세요.');
    if (emails.length > 3 || emails.some(e => !EMAIL.test(e)) || new Set(emails).size !== emails.length) fail(400, '세금계산서 이메일은 형식에 맞게, 중복 없이 3개까지 입력해 주세요.');
    if (countries.some(c => !COUNTRY_NAMES.includes(c))) fail(400, '국가 목록에 없는 국가가 있습니다.');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if ((await client.query('SELECT 1 FROM logi_vendors WHERE name = $1 AND id <> $2', [name, vendorId])).rowCount) fail(400, '같은 이름의 업체가 있습니다.');
      if (isNew) await client.query('INSERT INTO logi_vendors (id, name) VALUES ($1, $2)', [vendorId, name]);
      else if (!(await client.query('UPDATE logi_vendors SET name = $2 WHERE id = $1', [vendorId, name])).rowCount) fail(404, '업체가 없습니다.');
      const before = (await client.query('SELECT v.emails, i.tax_emails FROM logi_vendors v LEFT JOIN logi_vendor_info i ON i.forwarder_id = v.id WHERE v.id = $1', [vendorId])).rows[0];
      const list = a => a?.length ? a.join(', ') : '(없음)';
      const diff = [['로그인', before?.emails, type === 'other' ? [] : logins], ['세금계산서', before?.tax_emails, emails]]
        .filter(([, a, b]) => list(a) !== list(b)).map(([label, a, b]) => `${label}: ${list(a)} → ${list(b)}`);
      if (diff.length) await client.query(`INSERT INTO logi_history (month, forwarder_id, action, by_email, note) VALUES ('0000-00',$1,'vendor_email',$2,$3)`, [vendorId, req.user.email, diff.join(' / ')]);
      const created = await syncVendorAccounts(client, vendorId, type === 'other' ? [] : logins);
      await client.query(`INSERT INTO logi_vendor_info (forwarder_id, type, tax_emails, memo, active) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (forwarder_id) DO UPDATE SET type=$2, tax_emails=$3, memo=$4, active=$5`,
      [vendorId, type, JSON.stringify(emails), String(memo || '').slice(0, 1000), active !== false]);
      if (Array.isArray(req.body.checkers)) {
        await client.query('DELETE FROM logi_vendor_members WHERE forwarder_id = $1', [vendorId]);
        await client.query('INSERT INTO logi_vendor_members SELECT $1, id FROM logi_members WHERE id = ANY($2::int[])', [vendorId, req.body.checkers.map(Number).filter(Number.isInteger)]);
      }
      await client.query('DELETE FROM logi_vendor_countries WHERE forwarder_id = $1', [vendorId]);
      for (const c of countries) await client.query('INSERT INTO logi_vendor_countries VALUES ($1,$2)', [vendorId, c]);
      await client.query(`INSERT INTO logi_history (month, forwarder_id, action, by_email, note) VALUES ('0000-00',$1,'countries_set',$2,$3)`,
        [vendorId, req.user.email, `login: ${logins.join(', ')} / tax: ${emails.join(', ')}`]);
      await client.query('COMMIT');
      return created;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  router.post('/vendors', need('vendors', 'e'), async (req, res) => {
    res.json({ message: '업체를 추가했습니다.', created: await saveVendor(req, crypto.randomUUID(), true) });
  });
  router.put('/vendors/:id', need('vendors', 'e'), async (req, res) => {
    res.json({ message: '저장했습니다.', created: await saveVendor(req, req.params.id, false) });
  });
  // 안내 메일: 내용 미리보기, 내 주소로 시험, 업체에 발송
  const sample = () => {
    const tagged = (type, tag) => { const mail = noticeMail('(업체명)', type); return { ...mail, subject: `${mail.subject} (${tag})` }; };
    return [noticeMail('(업체명)'), tagged('broker', '관세사용'), tagged('warehouse', '판토스 부산용'), accountMail('(업체명)', '담당자@업체주소', '(임시 비밀번호)')];
  };
  registerReminder(router, { pool, sendMail, need });

  router.get('/invite-preview', need('vendors'), async (req, res) => res.json(sample()));
  router.post('/invite-test', need('vendors', 'e'), async (req, res) => {
    const [notice, brokerNotice, warehouseNotice, account] = sample();
    try {
      for (const mail of [...(req.body.notice !== false ? [notice, brokerNotice, warehouseNotice] : []), ...(req.body.account !== false ? [account] : [])]) {
        await sendMail(req.user.email, `[시험] ${mail.subject}`, mail.html, req.user.email);
        await new Promise(r => setTimeout(r, 1100));
      }
    } catch (e) {
      fail(502, `메일을 보내지 못했습니다. ${e.text || e.message}`);
    }
    res.json({ message: `${req.user.email} 로 시험 메일을 보냈습니다.` });
  });
  router.post('/vendors/:id/invite', need('vendors', 'e'), async (req, res) => {
    res.json(await inviteVendor({ pool, sendMail, vendorId: req.params.id, notice: !!req.body.notice, account: !!req.body.account, sender: req.user.email }));
  });

  router.post('/vendors/:id/reset-password', need('vendors', 'e'), async (req, res) => {
    const email = String(req.body.email || '').toLowerCase();
    if (!(await q('SELECT 1 FROM logi_vendors WHERE id = $1 AND emails ? $2', [req.params.id, email])).length) fail(404, '업체 계정이 아닙니다.');
    res.json(await resetVendorPassword(pool, email));
  });

  // ── 기타 비용 ─────────────────────────────────
  router.get('/extra/:month', need('extra'), async (req, res) => {
    res.json(await q(`SELECT i.id, i.name, i.vendor, i.include_ratio, c.amount::float8 AS amount, c.filename
      FROM logi_items i LEFT JOIN logi_item_costs c ON c.item_id = i.id AND c.month = $1 WHERE i.active ORDER BY i.id`, [checkMonth(req.params.month)]));
  });

  router.put('/extra/:month', need('extra', 'e'), async (req, res) => {
    const month = checkMonth(req.params.month);
    for (const item of req.body.items || []) {
      const amount = item.amount === null || item.amount === '' ? null : Number(item.amount);
      if (amount !== null && (!Number.isInteger(amount) || amount < 0)) fail(400, '금액은 0 이상의 정수입니다.');
      await q('UPDATE logi_items SET vendor = $2, include_ratio = $3 WHERE id = $1', [item.id, String(item.vendor || '').slice(0, 100), !!item.include_ratio]);
      await q('INSERT INTO logi_item_costs (month, item_id, amount) VALUES ($1,$2,$3) ON CONFLICT (month, item_id) DO UPDATE SET amount = $3', [month, item.id, amount]);
    }
    res.json({ message: '저장했습니다.' });
  });

  router.post('/extra-items', need('extra', 'e'), async (req, res) => {
    const name = String(req.body.name || '').trim().slice(0, 100);
    if (!name) fail(400, '항목 이름을 입력해 주세요.');
    await q('INSERT INTO logi_items (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET active = TRUE', [name]);
    res.json({ message: '항목을 추가했습니다.' });
  });
  router.delete('/extra-items/:id', need('extra', 'e'), async (req, res) => {
    await q('UPDATE logi_items SET active = FALSE WHERE id = $1', [Number(req.params.id) || 0]);
    res.json({ message: '항목을 숨겼습니다. 지난 기록은 남습니다.' });
  });

  router.post('/extra/:month/file/:id', need('extra', 'e'), rawBody, async (req, res) => {
    const name = String(req.query.name || '').replace(/[\\/:*?"<>|]/g, '_').slice(-200);
    if (!/\.(pdf|xlsx|xls|jpe?g|png)$/i.test(name) || !req.body?.length || req.body.length > 20 * 1024 * 1024) fail(400, 'PDF, 엑셀, JPG, PNG (20MB 이하)만 올릴 수 있습니다.');
    await q('INSERT INTO logi_item_costs (month, item_id, filename, content) VALUES ($1,$2,$3,$4) ON CONFLICT (month, item_id) DO UPDATE SET filename = $3, content = $4',
      [checkMonth(req.params.month), Number(req.params.id), name, req.body]);
    res.json({ message: '업로드 완료' });
  });
  router.get('/extra/:month/file/:id', need('extra'), async (req, res) => {
    const f = (await q('SELECT filename, content FROM logi_item_costs WHERE month = $1 AND item_id = $2', [checkMonth(req.params.month), Number(req.params.id) || 0]))[0];
    if (!f?.content) fail(404, '파일이 없습니다.');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.filename)}`);
    res.send(f.content);
  });

  // ── 과거 내역 ─────────────────────────────────
  async function history(from, to) {
    if (!isMonth(from) || !isMonth(to) || from > to) fail(400, '기간을 확인해 주세요.');
    const [sap, subs, amounts, vendorCost] = await Promise.all([
      q('SELECT month, data FROM logi_sap WHERE month BETWEEN $1 AND $2', [from, to]),
      q(`SELECT s.month, f.name AS vendor, r.country, r.sea_cost::float8 AS sea, r.air_cost::float8 AS air, r.sea_bl, r.air_bl
         FROM logi_rows r JOIN logi_submissions s ON s.id = r.submission_id JOIN logi_vendors f ON f.id = s.forwarder_id
         WHERE s.status = 'submitted' AND s.month BETWEEN $1 AND $2`, [from, to]),
      q('SELECT country, month, amount::float8 AS amount FROM logi_export_amounts WHERE month BETWEEN $1 AND $2', [from, to]),
      q('SELECT month, data FROM logi_vendor_cost WHERE month BETWEEN $1 AND $2', [from, to])
    ]);
    const master = [...COUNTRIES, ...EXTRA_ROWS];
    const sapMonths = new Set(sap.map(s => s.month));
    const raw = sap.map(s => ({ ...s.data, region: REGION_OF[s.data.국가명] || '기타', source: 'SAP' }));
    const grouped = {};
    for (const r of subs) {
      if (sapMonths.has(r.month) || isReference(r.vendor)) continue;
      const c = master.find(x => x.country === r.country) || {};
      const g = grouped[`${r.month}|${r.country}`] ||= {
        판매처: c.seller || '', 판매처명: c.sellerName || '', 국가: c.code || '', 국가명: r.country, 월: r.month,
        수출금액: amounts.find(a => a.month === r.month && a.country === r.country)?.amount ?? null,
        '해상포워딩 비용': 0, '항공운송 비용': 0, '포워딩 비용 합계': 0, '해상BL 건수': 0, 'AIR BL 건수': 0, '물류비 비율': null,
        region: REGION_OF[r.country] || '기타', source: 'SAP 미업로드'
      };
      g['해상포워딩 비용'] += r.sea || 0; g['항공운송 비용'] += r.air || 0; g['포워딩 비용 합계'] += (r.sea || 0) + (r.air || 0);
      g['해상BL 건수'] += r.sea_bl || 0; g['AIR BL 건수'] += r.air_bl || 0;
    }
    raw.push(...Object.values(grouped));
    raw.sort((a, b) => a.월.localeCompare(b.월) || master.findIndex(c => c.country === a.국가명) - master.findIndex(c => c.country === b.국가명));
    // 업체별 자료 파일이 있는 달은 그 값을, 없는 달은 업체가 제출한 값을 쓴다
    const costMonths = new Set(vendorCost.map(v => v.month.trim()));
    const byVendor = {};
    for (const v of vendorCost) {
      byVendor[`${v.month}|${v.data.업체}`] = { 월: v.data.월, 업체: v.data.업체, 구분: v.data.구분, 해상: null, AIR: null, 합계: v.data.금액, '해상 B/L': null, 'AIR B/L': null };
    }
    for (const r of subs) {
      if (costMonths.has(r.month)) continue;
      const g = byVendor[`${r.month}|${r.vendor}`] ||= { 월: r.month, 업체: r.vendor, 구분: '물류비', 해상: 0, AIR: 0, 합계: 0, '해상 B/L': 0, 'AIR B/L': 0 };
      g.해상 += r.sea || 0; g.AIR += r.air || 0; g.합계 += (r.sea || 0) + (r.air || 0); g['해상 B/L'] += r.sea_bl || 0; g['AIR B/L'] += r.air_bl || 0;
    }
    return { raw, vendors: Object.values(byVendor).sort((a, b) => a.월.localeCompare(b.월) || b.합계 - a.합계 || a.업체.localeCompare(b.업체, 'ko')) };
  }
  router.get('/history', need('history'), async (req, res) => res.json(await history(req.query.from, req.query.to)));
  router.get('/history/export', need('history'), async (req, res) => {
    const { from, to, format } = req.query;
    const { raw } = await history(from, to);
    if (format === 'raw') {
      return sendXlsx(res, `RAW_${from}_${to}.xlsx`, [{
        name: 'Sheet1', header: ['country', 'region', 'month', 'export', 'sea_cost', 'air_cost', 'cost', 'sea_bl', 'air_bl'],
        rows: raw.map(r => [r.국가명, r.region, r.월, r.수출금액, r['해상포워딩 비용'], r['항공운송 비용'], r['포워딩 비용 합계'], r['해상BL 건수'], r['AIR BL 건수']])
      }]);
    }
    await sendXlsx(res, `SAP형식_${from}_${to}.xlsx`, [{ name: 'Sheet1', header: SAP_COLUMNS, rows: raw.map(r => SAP_COLUMNS.map(c => r[c])) }]);
  });

  // ── 신규 제품 (패킹정보 필요) ─────────────────
  const STATUSES = ['신규', '요청함', '해당 없음'];
  const needProducts = mode => async (req, res, next) => {
    const access = await getAccess(pool, req.user);
    if (!['shipment', 'packing'].some(k => access.perms[k]?.includes(mode))) return res.status(403).json({ error: '이 메뉴의 권한이 없습니다.' });
    req.access = access;
    next();
  };
  async function newProducts() {
    const [ships, packed, saved] = await Promise.all([
      q(`SELECT jsonb_build_object('자재코드', data->'자재코드', '자재명', data->'자재명', 'ETD', data->'ETD', '최종선적일', data->'최종선적일', '오더생성일', data->'오더생성일', '출고수량', data->'출고수량', '오더수량', data->'오더수량', '판매처', data->'판매처', '판매처명', data->'판매처명') AS data FROM logi_shipment`), q('SELECT code FROM logi_packing'), q('SELECT code, status FROM logi_new_products')
    ]);
    const packing = new Set(packed.map(p => p.code));
    const status = new Map(saved.map(s => [s.code, s.status]));
    const items = new Map();
    for (const { data: d } of ships) {
      const code = String(d.자재코드 || '').trim();
      if (!code) continue;
      const month = String(d.ETD || d.최종선적일 || d.오더생성일 || '').slice(0, 7).replace(/[./]/g, '-');
      const item = items.get(code) || { code, name: '', first: '', last: '', count: 0, qty: 0, countries: new Set() };
      items.set(code, item);
      item.name ||= String(d.자재명 || '');
      if (/^\d{4}-\d{2}$/.test(month)) {
        if (!item.first || month < item.first) item.first = month;
        if (month > item.last) item.last = month;
      }
      item.count++;
      item.qty += Number(String(d.출고수량 || d.오더수량 || 0).replace(/,/g, '')) || 0;
      const country = COUNTRIES.find(c => c.seller && c.seller === String(d.판매처 || '').trim())?.country || String(d.판매처명 || '').trim();
      if (country) item.countries.add(country);
    }
    // 처음 보는 코드는 기록해 두어, 나중에 패킹정보가 올라오면 "등록 완료"가 되게 한다
    const fresh = [...items.keys()].filter(c => !packing.has(c) && !status.has(c));
    if (fresh.length) await q('INSERT INTO logi_new_products (code) SELECT UNNEST($1::text[]) ON CONFLICT DO NOTHING', [fresh]);
    const list = [...items.values()]
      .filter(i => !packing.has(i.code) || status.has(i.code))
      .map(i => ({ ...i, countries: [...i.countries], status: packing.has(i.code) ? '등록 완료' : status.get(i.code) || '신규' }))
      .sort((a, b) => b.last.localeCompare(a.last) || a.code.localeCompare(b.code));
    return { list, hasPacking: packing.size > 0 };
  }
  router.get('/new-products', needProducts('v'), async (req, res) =>
    res.json({ ...await newProducts(), canEdit: ['shipment', 'packing'].some(k => req.access.perms[k]?.includes('e')) }));
  router.put('/new-products/status', needProducts('e'), async (req, res) => {
    const { codes, status } = req.body;
    if (!Array.isArray(codes) || !codes.length || !STATUSES.includes(status)) fail(400, '제품과 상태를 선택해 주세요.');
    await q('INSERT INTO logi_new_products (code, status) SELECT UNNEST($1::text[]), $2 ON CONFLICT (code) DO UPDATE SET status = $2', [codes.map(String), status]);
    res.json({ message: '상태를 바꿨습니다.' });
  });
  router.get('/new-products/export', needProducts('v'), async (req, res) => {
    const { list } = await newProducts();
    await sendXlsx(res, '신규제품.xlsx', [{ name: 'Sheet1', header: ['물류코드', '제품명', '처음 선적', '최근 선적', '선적 건수', '총 수량', '관련 국가', '상태', '팔레트당 수량'],
      rows: list.map(i => [i.code, i.name, i.first, i.last, i.count, i.qty, i.countries.join(', '), i.status, '']) }]);
  });

  // ── 자료 관리: SAP 물류비, 패킹정보 ─────────────
  const TABS = { sap: 'logi_sap', vendor: 'logi_vendor_cost', shipment: 'logi_shipment', packing: 'logi_packing' };
  const PERM = { vendor: 'sap' }; // 업체별 물류비는 SAP 물류비와 같은 권한
  const keyed = tab => tab === 'sap' || tab === 'vendor';
  const tabNeed = mode => (req, res, next) => {
    if (!TABS[req.params.tab]) return res.status(404).json({ error: '없는 탭입니다.' });
    return need(PERM[req.params.tab] || req.params.tab, mode)(req, res, next);
  };

  router.get('/data/:tab', tabNeed('v'), async (req, res) => {
    const table = TABS[req.params.tab];
    const rows = (await q(`SELECT data FROM ${table} ORDER BY ${keyed(req.params.tab) ? 'month DESC, key' : 'code'} LIMIT 500`)).map(r => r.data);
    const count = (await q(`SELECT COUNT(*)::int AS n FROM ${table}`))[0].n;
    const uploads = await q('SELECT filename, by_email, at, added, changed, same, period FROM logi_uploads WHERE tab = $1 ORDER BY id DESC LIMIT 12', [req.params.tab]);
    const last = uploads[0] || null;
    const range = keyed(req.params.tab) ? (await q(`SELECT MIN(month) AS first, MAX(month) AS last FROM ${table}`))[0]
      : req.params.tab === 'shipment' ? (await q(`SELECT MIN(LEFT(data->>'ETD', 7)) AS first, MAX(LEFT(data->>'ETD', 7)) AS last FROM ${table} WHERE data->>'ETD' ~ '^[0-9]{4}-[0-9]{2}'`))[0] : null;
    res.json({ rows, count, last, uploads, range, canEdit: req.access.perms[PERM[req.params.tab] || req.params.tab].includes('e') });
  });

  router.post('/data/:tab/upload', tabNeed('e'), rawBody, async (req, res) => {
    const { tab } = req.params;
    const filename = String(req.query.name || '');
    if (!req.body?.length) fail(400, '빈 파일입니다.');
    let incoming, errors = [], skipped = 0;
    if (tab === 'sap') {
      const parsed = parseSap(await readTable(req.body, filename, SAP_COLUMNS));
      errors = parsed.errors;
      skipped = parsed.skipped;
      incoming = parsed.out.map(r => ({ id: [r.key, r.month], data: r.data }));
    } else if (tab === 'vendor') {
      const parsed = await readVendorCost(req.body);
      errors = parsed.errors;
      skipped = parsed.skipped;
      incoming = parsed.out.map(r => ({ id: [r.key, r.month], data: r.data }));
    } else if (tab === 'shipment') {
      const records = await readTable(req.body, filename, ['판매오더', '자재코드']);
      incoming = [];
      const lines = new Map(); // 오더|자재 → 이미 담은 줄의 지문
      for (let n = 0; n < records.length; n++) {
        const { _line, ...data } = records[n];
        records[n] = null;
        const order = String(data.판매오더 || '').trim(), item = String(data.자재코드 || '').trim();
        if (!order && !item) continue; // 맨 아래 합계 줄
        if (!order || !item) { errors.push(`${_line}행: 판매오더 또는 자재코드가 비어 있습니다`); continue; }
        for (const [k, v] of Object.entries(data)) if (v instanceof Date) data[k] = v.toISOString().slice(0, 10);
        const base = `${order}|${item}`, print = crypto.createHash('md5').update(JSON.stringify(data)).digest('base64');
        const seen = lines.get(base) || [];
        if (seen.includes(print)) continue; // 똑같은 줄은 한 번만
        seen.push(print);
        lines.set(base, seen);
        incoming.push({ id: [seen.length === 1 ? base : `${base}|${seen.length}`], data });
      }
    } else {
      const records = await readTable(req.body, filename, ['물류코드', '팔레트당 수량']);
      incoming = [];
      for (const r of records) {
        const { _line, ...data } = r;
        const code = String(data.물류코드 || '').trim();
        if (!code || toNumber(data.팔레트당수량) === null || Number.isNaN(toNumber(data.팔레트당수량))) errors.push(`${_line}행: 물류코드 또는 팔레트당 수량을 확인해 주세요`);
        else incoming.push({ id: [code], data });
      }
    }
    const where = keyed(tab) ? 'key = $1 AND month = $2' : 'code = $1';
    const unique = [...new Map(incoming.map(r => [r.id.join('|'), r])).values()];
    const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
    const added = [], changed = [], before = new Map();
    let stored = null;
    if (keyed(tab)) stored = new Map((await q(`SELECT * FROM ${TABS[tab]}`)).map(r => [`${r.key}|${r.month.trim()}`, r.data]));
    for (let at = 0; at < unique.length; at += 5000) {
      const part = unique.slice(at, at + 5000);
      const found = stored || new Map((await q(`SELECT code, data FROM ${TABS[tab]} WHERE code = ANY($1)`, [part.map(r => r.id[0])])).map(r => [r.code, r.data]));
      for (const r of part) {
        const key = r.id.join('|');
        if (!found.has(key)) added.push(r);
        else if (!same(found.get(key), r.data)) { changed.push(r); before.set(key, found.get(key)); }
      }
    }
    const summary = { added: added.length, changed: changed.length, same: unique.length - added.length - changed.length, errors: errors.slice(0, 50), errorCount: errors.length, skipped };
    const cutoff = prevMonth(prevMonth(lastMonth()));
    summary.oldOverwrite = keyed(tab) && changed.some(r => r.id[1] < cutoff);
    if (keyed(tab)) summary.months = [...new Set(unique.map(r => r.id[1]))].sort();
    const ids = new Set(unique.map(r => r.id.join('|')));
    const months = new Set(unique.map(r => r.id[1]));
    if (keyed(tab)) summary.missing = [...stored.keys()].filter(k => !ids.has(k) && months.has(k.split('|')[1])).length;
    else summary.missing = (await q(`SELECT COUNT(*)::int AS n FROM ${TABS[tab]}`))[0].n - (unique.length - added.length);
    const dates = keyed(tab) ? [...months] : tab === 'shipment'
      ? unique.map(r => String(r.data.ETD || r.data.최종선적일 || r.data.오더생성일 || '').slice(0, 7)).filter(m => /^\d{4}-\d{2}$/.test(m)) : [];
    dates.sort();
    const period = dates.length ? (dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} ~ ${dates.at(-1)}`) : null;
    summary.period = period;
    summary.sample = changed.slice(0, 20).map(r => ({ key: r.id.join(' / '), before: before.get(r.id.join('|')), after: r.data }));
    if (req.query.apply !== '1') return res.json(summary);
    if (summary.oldOverwrite && req.query.old !== '1') fail(409, '오래된 달을 덮어씁니다. 확인 칸에 체크해 주세요.');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const fresh = [...added, ...changed];
      for (let at = 0; at < fresh.length; at += 5000) {
        const batch = JSON.stringify(fresh.slice(at, at + 5000).map(r => ({ key: r.id[0], month: r.id[1], code: r.id[0], data: r.data })));
        if (keyed(tab)) await client.query(`INSERT INTO ${TABS[tab]} SELECT key, month, data FROM jsonb_to_recordset($1::jsonb) AS x(key text, month text, data jsonb) ON CONFLICT (key, month) DO UPDATE SET data = EXCLUDED.data`, [batch]);
        else await client.query(`INSERT INTO ${TABS[tab]} SELECT code, data FROM jsonb_to_recordset($1::jsonb) AS x(code text, data jsonb) ON CONFLICT (code) DO UPDATE SET data = EXCLUDED.data`, [batch]);
      }
      const previous = [...added.map(r => ({ id: r.id, data: null })), ...changed.map(r => ({ id: r.id, data: before.get(r.id.join('|')) }))];
      await client.query('INSERT INTO logi_uploads (tab, filename, by_email, added, changed, same, previous, period) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [tab, filename.slice(-200), req.user.email, added.length, changed.length, summary.same, JSON.stringify({ where, rows: previous }), period]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    res.json({ ...summary, applied: true });
  });

  router.post('/data/:tab/undo', tabNeed('e'), async (req, res) => {
    const { tab } = req.params;
    const last = (await q('SELECT * FROM logi_uploads WHERE tab = $1 ORDER BY id DESC LIMIT 1', [tab]))[0];
    if (!last) fail(404, '되돌릴 업로드가 없습니다.');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const fresh = keyed(tab) ? [] : last.previous.rows.filter(r => r.data === null).map(r => r.id[0]);
      if (fresh.length) await client.query(`DELETE FROM ${TABS[tab]} WHERE code = ANY($1)`, [fresh]);
      for (const r of last.previous.rows.filter(r => keyed(tab) || r.data !== null)) {
        const where = keyed(tab) ? 'key = $1 AND month = $2' : 'code = $1';
        if (r.data === null) await client.query(`DELETE FROM ${TABS[tab]} WHERE ${where}`, r.id);
        else await client.query(`UPDATE ${TABS[tab]} SET data = $${r.id.length + 1} WHERE ${where}`, [...r.id, r.data]);
      }
      await client.query('DELETE FROM logi_uploads WHERE id = $1', [last.id]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    res.json({ message: '마지막 업로드를 되돌렸습니다.' });
  });

  router.get('/data/:tab/export', tabNeed('v'), async (req, res) => {
    const table = TABS[req.params.tab];
    const keys = (await q(`SELECT DISTINCT jsonb_object_keys(data) AS k FROM ${table}`)).map(r => r.k);
    const first = table === 'logi_shipment' ? SHIPMENT_COLUMNS : table === 'logi_packing' ? ['물류코드', '팔레트당수량'] : [];
    const header = table === 'logi_sap' ? SAP_COLUMNS : table === 'logi_vendor_cost' ? ['업체', '구분', '월', '금액']
      : [...first.filter(c => keys.includes(c)), ...keys.filter(c => !first.includes(c))];
    res.setHeader('Content-Type', XLSX);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${req.params.tab}.xlsx`)}`);
    const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true });
    const ws = wb.addWorksheet('Sheet1');
    ws.columns = header.map(() => ({ width: 18 }));
    const title = ws.addRow(header);
    title.font = { bold: true };
    title.commit();
    const order = keyed(req.params.tab) ? 'month, key' : 'code';
    for (let at = 0; ; at += 5000) {
      const part = await q(`SELECT data FROM ${table} ORDER BY ${order} LIMIT 5000 OFFSET $1`, [at]);
      part.forEach(({ data }) => ws.addRow(header.map(h => data[h])).commit());
      if (part.length < 5000) break;
    }
    ws.commit();
    await wb.commit();
  });
}
