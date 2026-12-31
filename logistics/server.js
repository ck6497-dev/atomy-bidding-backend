// 월 물류비·인보이스 취합 (1단계). 기존 입찰 기능과 분리해 둔다.
import express from 'express';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { COUNTRIES, COUNTRY_NAMES, REGION_OF, EXTRA_ROWS } from './master.js';
import { defaultCountries } from './defaults.js';
import { initExtraDB, registerExtra, buildChecks } from './extra.js';
import { notifyCheckers, notifyNoCase } from './reminder.js';
import { initVendorDB, findVendorByEmail, VENDOR_ROLE } from './vendors.js';
import { HttpError, fail, lastMonth, checkMonth, getAccess, isReference, fixedOrder, BROKER_ROW, WAREHOUSE_ROW } from './common.js';
import iconv from 'iconv-lite';

const TOLERANCE = 100;              // 인보이스 총액과의 허용 차이(원) - 임시 값
const MAX_AMOUNT = 1e13;
const MAX_FILE = 20 * 1024 * 1024;
const FILE_TYPES = ['pdf', 'xlsx', 'xls', 'jpg', 'jpeg', 'png'];
const FIELDS = ['sea_cost', 'air_cost', 'sea_bl', 'air_bl'];
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ALL_ROWS = [...COUNTRY_NAMES, BROKER_ROW, WAREHOUSE_ROW];
const order = (a, b) => ALL_ROWS.indexOf(a) - ALL_ROWS.indexOf(b);
const docName = req => req.fee ? '거래명세서' : '인보이스'; // 관세사와 부산창고는 거래명세서를 올린다

// 업체 유형에 따른 입력 행: 관세사와 물류센터(판토스 부산)는 한 줄, 중지·기타 거래처는 대상 아님
function rowsFor(assigned, info) {
  if (info && (!info.active || info.type === 'other')) return [];
  if (info?.type === 'broker') return [BROKER_ROW];
  if (info?.type === 'warehouse') return [WAREHOUSE_ROW];
  return [...assigned].sort(order);
}

export async function initLogisticsDB(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS logi_vendor_countries (
      forwarder_id VARCHAR(50) NOT NULL,
      country VARCHAR(50) NOT NULL,
      PRIMARY KEY (forwarder_id, country)
    );
    CREATE TABLE IF NOT EXISTS logi_submissions (
      id SERIAL PRIMARY KEY,
      forwarder_id VARCHAR(50) NOT NULL,
      month CHAR(7) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'draft',
      invoice_total BIGINT,
      unlock_requested BOOLEAN NOT NULL DEFAULT FALSE,
      submitted_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (forwarder_id, month)
    );
    ALTER TABLE logi_submissions ADD COLUMN IF NOT EXISTS no_case BOOLEAN NOT NULL DEFAULT FALSE, ADD COLUMN IF NOT EXISTS no_case_by VARCHAR(255);
    CREATE TABLE IF NOT EXISTS logi_rows (
      submission_id INT NOT NULL REFERENCES logi_submissions(id) ON DELETE CASCADE,
      country VARCHAR(50) NOT NULL,
      sea_cost BIGINT, air_cost BIGINT, sea_bl INT, air_bl INT,
      position INT NOT NULL DEFAULT 0,
      PRIMARY KEY (submission_id, country)
    );
    ALTER TABLE logi_rows ADD COLUMN IF NOT EXISTS co_fee BIGINT, ADD COLUMN IF NOT EXISTS decl_fee BIGINT, ADD COLUMN IF NOT EXISTS etc_fee BIGINT;
    CREATE TABLE IF NOT EXISTS logi_files (
      id SERIAL PRIMARY KEY,
      submission_id INT NOT NULL REFERENCES logi_submissions(id) ON DELETE CASCADE,
      filename VARCHAR(255) NOT NULL,
      size INT NOT NULL,
      content BYTEA NOT NULL,
      uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (submission_id, filename)
    );
    CREATE TABLE IF NOT EXISTS logi_export_amounts (
      country VARCHAR(50) NOT NULL,
      month CHAR(7) NOT NULL,
      amount BIGINT NOT NULL,
      PRIMARY KEY (country, month)
    );
    CREATE TABLE IF NOT EXISTS logi_history (
      id SERIAL PRIMARY KEY,
      month CHAR(7) NOT NULL,
      forwarder_id VARCHAR(50),
      action VARCHAR(30) NOT NULL,
      by_email VARCHAR(200) NOT NULL,
      note TEXT,
      at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await initExtraDB(pool);
  // 판토스 부산 물류는 로그인해서 위탁 수수료를 직접 올린다 (처음 한 번만 유형을 바꾼다)
  const moved = await pool.query("INSERT INTO logi_settings VALUES ('warehouse_type', 'true') ON CONFLICT DO NOTHING RETURNING key");
  if (moved.rowCount) await pool.query(`INSERT INTO logi_vendor_info (forwarder_id, type) SELECT id, 'warehouse' FROM logi_vendors WHERE name ~ '판토스.*부산'
    ON CONFLICT (forwarder_id) DO UPDATE SET type = 'warehouse'`);
  await initVendorDB(pool);
  await seedDefaultCountries(pool);
  console.log('✅ 월 물류비 테이블 준비 완료');
}

// 업체마다 한 번만 기본 국가를 채운다. 사람이 지정하거나 비운 업체는 다시 건드리지 않는다.
const markCountries = (db, forwarderId, by) => db.query(
  "INSERT INTO logi_history (month, forwarder_id, action, by_email) VALUES ('0000-00', $1, 'countries_set', $2)", [forwarderId, by]);

async function seedDefaultCountries(db) {
  const vendors = (await db.query(`
    SELECT f.id, f.name FROM logi_vendors f
    WHERE NOT EXISTS (SELECT 1 FROM logi_vendor_countries c WHERE c.forwarder_id = f.id)
      AND NOT EXISTS (SELECT 1 FROM logi_history h WHERE h.forwarder_id = f.id AND h.action = 'countries_set')
  `)).rows;
  for (const v of vendors) {
    const countries = defaultCountries(v.name);
    if (!countries.length) continue;
    for (const c of countries) {
      await db.query('INSERT INTO logi_vendor_countries (forwarder_id, country) VALUES ($1, $2) ON CONFLICT DO NOTHING', [v.id, c]);
    }
    await markCountries(db, v.id, 'auto');
  }
}


// 빈칸은 null, 그 외에는 0 이상의 정수만
function toInt(value, label) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(String(value).replace(/,/g, '').trim());
  if (!Number.isInteger(n) || n < 0 || n > MAX_AMOUNT) fail(400, `${label}: 0 이상의 정수만 입력할 수 있습니다.`);
  return n;
}
const num = v => (v === null || v === undefined ? null : Number(v));

function verdict(sum, invoice) {
  if (invoice === null) return { code: 'wait', label: '대기', diff: null };
  const diff = invoice - sum;
  if (diff === 0) return { code: 'ok', label: '일치', diff };
  if (Math.abs(diff) <= TOLERANCE) return { code: 'ok', label: '일치(반올림 차이)', diff };
  return { code: 'check', label: '확인 필요', diff };
}

function sendFile(res, filename, type, body) {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.send(Buffer.from(body));
}

async function workbookFile(res, filename, header, rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(header);
  rows.forEach(r => ws.addRow(r));
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach(c => { c.width = 18; c.numFmt = '#,##0'; });
  sendFile(res, filename, XLSX, await wb.xlsx.writeBuffer());
}

export function createLogisticsRouter({ pool, authenticateToken, sendMail }) {
  const router = express.Router();
  router.use(authenticateToken);
  // 입찰 계정은 같은 이메일이 물류비 업체로 등록된 경우에만, 업체 입력 화면만 쓸 수 있다
  router.use(async (req, res, next) => {
    if (req.user.role !== 'forwarder') return next();
    if (/^\/(meta$|my\/|files\/)/.test(req.path) && await findVendorByEmail(pool, req.user.email)) return next();
    res.status(403).json({ error: '권한이 없습니다.' });
  });
  const isVendor = user => user.role === VENDOR_ROLE || user.role === 'forwarder';

  const can = (menu, mode = 'v') => async (req, res, next) => {
    const access = await getAccess(pool, req.user);
    if (!access.perms[menu]?.includes(mode)) return res.status(403).json({ error: '이 메뉴의 권한이 없습니다.' });
    next();
  };

  // 업체 계정은 로그인 정보로만 업체를 정한다 (요청값은 믿지 않음)
  async function vendorOnly(req, res, next) {
    if (!isVendor(req.user)) return res.status(400).json({ error: '업체 계정 전용 화면입니다.' });
    req.vendor = await findVendorByEmail(pool, req.user.email);
    if (!req.vendor) return res.status(404).json({ error: '연결된 업체가 없습니다. 담당자에게 문의해 주세요.' });
    const type = (await pool.query('SELECT type FROM logi_vendor_info WHERE forwarder_id = $1', [req.vendor.id])).rows[0]?.type;
    req.fee = ['broker', 'warehouse'].includes(type) ? type : null; // 국가 표 없이 수수료만 입력하는 업체
    next();
  }

  // 우리 팀이 확인했거나 세금계산서 요청이 나간 뒤에는 업체가 스스로 제출을 취소할 수 없다
  const reviewed = async (db, forwarderId, month) => (await db.query(`SELECT 1 FROM logi_checks WHERE forwarder_id = $1 AND month = $2 AND state = 'ok'
    UNION ALL SELECT 1 FROM logi_mail_log WHERE forwarder_id = $1 AND month = $2 AND kind = 'tax'
    UNION ALL SELECT 1 FROM logi_tax_done WHERE forwarder_id = $1 AND month = $2 LIMIT 1`, [forwarderId, month])).rows.length > 0;

  async function loadSubmission(db, forwarderId, month) {
    const s = (await db.query('SELECT * FROM logi_submissions WHERE forwarder_id = $1 AND month = $2', [forwarderId, month])).rows[0];
    const vendor = (await db.query('SELECT name FROM logi_vendors WHERE id = $1', [forwarderId])).rows[0] || { name: '' };
    const info = (await db.query('SELECT * FROM logi_vendor_info WHERE forwarder_id = $1', [forwarderId])).rows[0];
    const assigned = (await db.query('SELECT country FROM logi_vendor_countries WHERE forwarder_id = $1', [forwarderId])).rows.map(r => r.country);
    const countries = rowsFor(assigned, info);
    let rows = [], files = [];
    if (s) {
      rows = (await db.query('SELECT * FROM logi_rows WHERE submission_id = $1 ORDER BY position', [s.id])).rows;
      files = (await db.query('SELECT id, filename, size, uploaded_at FROM logi_files WHERE submission_id = $1 ORDER BY uploaded_at', [s.id])).rows;
    }
    rows = rows.map(r => ({ country: r.country, ...Object.fromEntries(FIELDS.map(f => [f, num(r[f])])) }));
    if (!rows.length) rows = countries.map(country => ({ country, sea_cost: null, air_cost: null, sea_bl: null, air_bl: null }));
    const fee = ['broker', 'warehouse'].includes(info?.type) ? info.type : null;
    if (!fee) rows = rows.filter(r => r.country !== WAREHOUSE_ROW && r.country !== BROKER_ROW);
    if (fee === 'warehouse') {
      rows = [rows.find(r => r.country === WAREHOUSE_ROW) || { country: WAREHOUSE_ROW, sea_cost: null, air_cost: null, sea_bl: null, air_bl: null }];
    }
    if (fee === 'broker') {
      const saved = s ? (await db.query('SELECT co_fee, decl_fee, etc_fee FROM logi_rows WHERE submission_id = $1 AND country = $2', [s.id, BROKER_ROW])).rows[0] : null;
      const found = rows.find(r => r.country === BROKER_ROW) || { country: BROKER_ROW, sea_cost: null, air_cost: null, sea_bl: null, air_bl: null };
      rows = [{ ...found, co_fee: num(saved?.co_fee), decl_fee: num(saved?.decl_fee), etc_fee: num(saved?.etc_fee) }];
    }
    return {
      id: s?.id || null,
      month,
      fee,
      status: s?.status || 'draft',
      saved: !!s,
      invoice_total: num(s?.invoice_total),
      unlock_requested: !!s?.unlock_requested,
      submitted_at: s?.submitted_at || null,
      no_case: !!s?.no_case,
      can_reopen: s?.status === 'submitted' && !s.no_case && !await reviewed(db, forwarderId, month),
      rows, files
    };
  }

  // 해당 월 문서를 만들거나 잠그고 가져온다. 제출된 문서는 수정 불가.
  async function withDraft(forwarderId, month, work) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO logi_submissions (forwarder_id, month) VALUES ($1, $2) ON CONFLICT (forwarder_id, month) DO NOTHING', [forwarderId, month]);
      const s = (await client.query('SELECT * FROM logi_submissions WHERE forwarder_id = $1 AND month = $2 FOR UPDATE', [forwarderId, month])).rows[0];
      if (s.status === 'submitted') fail(409, '이미 제출했습니다. 수정하려면 "제출 취소하고 수정하기"를 누르거나 잠금 해제를 요청해 주세요.');
      const result = await work(client, s);
      await client.query('UPDATE logi_submissions SET updated_at = NOW() WHERE id = $1', [s.id]);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  function parseRows(input, fee) {
    if (!Array.isArray(input) || input.length > ALL_ROWS.length) fail(400, '입력 형식이 올바르지 않습니다.');
    if (fee === 'warehouse') {
      if (input.length > 1 || input.some(r => r?.country !== WAREHOUSE_ROW)) fail(400, '위탁 수수료 금액만 입력할 수 있습니다.');
      return [{ country: WAREHOUSE_ROW, sea_cost: toInt(input[0]?.sea_cost, '위탁 수수료') ?? 0, air_cost: 0, sea_bl: 0, air_bl: 0 }];
    }
    if (fee === 'broker') {
      if (input.length > 1 || input.some(r => r?.country !== BROKER_ROW)) fail(400, '관세사는 수수료 금액만 입력할 수 있습니다.');
      const co_fee = toInt(input[0]?.co_fee, 'CO 발행수수료') ?? 0;
      const decl_fee = toInt(input[0]?.decl_fee, '수출신고 수수료') ?? 0;
      const etc_fee = toInt(input[0]?.etc_fee, '기타 금액') ?? 0;
      return [{ country: BROKER_ROW, sea_cost: co_fee + decl_fee + etc_fee, air_cost: 0, sea_bl: 0, air_bl: 0, co_fee, decl_fee, etc_fee }];
    }
    const seen = new Set();
    return input.map(r => {
      const country = String(r?.country || '');
      if (!COUNTRY_NAMES.includes(country)) fail(400, `국가 목록에 없는 국가입니다: ${country}`);
      if (seen.has(country)) fail(400, `같은 국가가 두 번 입력되었습니다: ${country}`);
      seen.add(country);
      return { country, ...Object.fromEntries(FIELDS.map(f => [f, toInt(r[f], country) ?? 0])) }; // 빈칸은 0
    });
  }

  async function saveRows(db, submissionId, rows, invoiceTotal) {
    await db.query('DELETE FROM logi_rows WHERE submission_id = $1', [submissionId]);
    for (const [i, r] of rows.entries()) {
      await db.query('INSERT INTO logi_rows (submission_id, country, sea_cost, air_cost, sea_bl, air_bl, position, co_fee, decl_fee, etc_fee) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [submissionId, r.country, r.sea_cost, r.air_cost, r.sea_bl, r.air_bl, i, r.co_fee ?? null, r.decl_fee ?? null, r.etc_fee ?? null]);
    }
    await db.query('UPDATE logi_submissions SET invoice_total = $1 WHERE id = $2', [invoiceTotal, submissionId]);
  }

  const log = (db, month, forwarderId, action, email, note = null) =>
    db.query('INSERT INTO logi_history (month, forwarder_id, action, by_email, note) VALUES ($1,$2,$3,$4,$5)', [month, forwarderId, action, email, note]);

  // 진행 건 없음: 금액 없이 그 달을 마감한다. 입력한 금액이나 파일이 있으면 막는다
  async function markNoCase(forwarderId, month, email) {
    await withDraft(forwarderId, month, async (db, s) => {
      const used = (await db.query(`SELECT (SELECT COUNT(*) FROM logi_files WHERE submission_id = $1)
        + (SELECT COUNT(*) FROM logi_rows WHERE submission_id = $1 AND COALESCE(sea_cost,0) + COALESCE(air_cost,0) > 0) AS n`, [s.id])).rows[0];
      if (Number(used.n) || Number(s.invoice_total || 0)) fail(409, '입력한 금액이나 올린 파일이 있습니다. 지운 뒤에 "진행 건 없음"을 눌러 주세요.');
      await db.query('DELETE FROM logi_rows WHERE submission_id = $1', [s.id]);
      await db.query("UPDATE logi_submissions SET status = 'submitted', submitted_at = NOW(), unlock_requested = FALSE, no_case = TRUE, no_case_by = $2, invoice_total = NULL WHERE id = $1", [s.id, email]);
      await db.query('DELETE FROM logi_checks WHERE forwarder_id = $1 AND month = $2', [forwarderId, month]);
      await log(db, month, forwarderId, 'no_case', email);
    });
  }

  async function cancelNoCase(forwarderId, month, email) {
    const r = await pool.query("UPDATE logi_submissions SET status = 'draft', no_case = FALSE, no_case_by = NULL, submitted_at = NULL WHERE forwarder_id = $1 AND month = $2 AND no_case", [forwarderId, month]);
    if (!r.rowCount) fail(409, '"진행 건 없음"으로 표시된 건이 없습니다.');
    await log(pool, month, forwarderId, 'no_case_cancel', email);
  }

  router.get('/meta', (req, res) => {
    res.json({ countries: COUNTRY_NAMES, lastMonth: lastMonth(), tolerance: TOLERANCE });
  });

  // ── 업체 ──────────────────────────────────────────────
  router.get('/my/:month', vendorOnly, async (req, res) => {
    res.json({ vendor: req.vendor.name, ...await loadSubmission(pool, req.vendor.id, checkMonth(req.params.month)) });
  });

  router.put('/my/:month', vendorOnly, async (req, res) => {
    const month = checkMonth(req.params.month);
    const rows = parseRows(req.body.rows, req.fee);
    const invoice = toInt(req.body.invoice_total, `${docName(req)} 총액`);
    await withDraft(req.vendor.id, month, (db, s) => saveRows(db, s.id, rows, invoice));
    res.json({ message: '임시 저장했습니다.' });
  });

  router.post('/my/:month/submit', vendorOnly, async (req, res) => {
    const month = checkMonth(req.params.month);
    const rows = parseRows(req.body.rows, req.fee);
    const invoice = toInt(req.body.invoice_total, `${docName(req)} 총액`);
    await withDraft(req.vendor.id, month, async (db, s) => {
      if (invoice === null) fail(400, `${docName(req)} 총액을 입력해 주세요.`);
      const count = (await db.query('SELECT COUNT(*)::int AS n FROM logi_files WHERE submission_id = $1', [s.id])).rows[0].n;
      if (!count) fail(400, `${docName(req)} 파일을 1개 이상 올려 주세요.`);
      if (!rows.some(r => r.sea_cost + r.air_cost > 0)) fail(400, req.fee ? '수수료 금액을 입력해 주세요.' : '금액을 입력한 국가가 1곳 이상 있어야 합니다.');
      const sum = rows.reduce((t, r) => t + r.sea_cost + r.air_cost, 0);
      if (verdict(sum, invoice).code !== 'ok') fail(400, `입력 합계와 ${docName(req)} 총액이 ${(invoice - sum).toLocaleString('ko-KR')}원 다릅니다.`);
      await saveRows(db, s.id, rows, invoice);
      await db.query("UPDATE logi_submissions SET status = 'submitted', submitted_at = NOW(), unlock_requested = FALSE WHERE id = $1", [s.id]);
      // 다시 제출하면 내부 확인은 처음부터
      await db.query('DELETE FROM logi_checks WHERE forwarder_id = $1 AND month = $2', [req.vendor.id, month]);
      await log(db, month, req.vendor.id, 'submit', req.user.email);
    });
    res.json({ message: '제출했습니다.' });
    // 알림 메일은 제출 응답 뒤에 보낸다. 실패해도 제출은 그대로다
    buildChecks(pool, month)
      .then(data => data.vendors.find(v => v.id === req.vendor.id))
      .then(vendor => vendor && notifyCheckers({ pool, sendMail, vendor, month }))
      .catch(e => console.error('[물류비 확인 요청 메일]', e.text || e.message));
  });

  router.post('/my/:month/no-case', vendorOnly, async (req, res) => {
    const month = checkMonth(req.params.month);
    await markNoCase(req.vendor.id, month, req.user.email);
    res.json({ message: '"진행 건 없음"으로 제출했습니다.' });
    notifyNoCase({ pool, sendMail, vendor: req.vendor, month })
      .catch(e => console.error('[물류비 진행 건 없음 메일]', e.text || e.message));
  });

  router.delete('/my/:month/no-case', vendorOnly, async (req, res) => {
    await cancelNoCase(req.vendor.id, checkMonth(req.params.month), req.user.email);
    res.json({ message: '"진행 건 없음"을 취소했습니다.' });
  });

  // 업체가 메일로만 알려 온 경우 담당자가 대신 표시한다
  router.post('/admin/no-case/:id/:month', can('status', 'e'), async (req, res) => {
    if (!(await pool.query('SELECT 1 FROM logi_vendors WHERE id = $1', [req.params.id])).rows.length) fail(404, '업체가 없습니다.');
    await markNoCase(req.params.id, checkMonth(req.params.month), req.user.email);
    res.json({ message: '"진행 건 없음"으로 표시했습니다.' });
  });

  router.delete('/admin/no-case/:id/:month', can('status', 'e'), async (req, res) => {
    await cancelNoCase(req.params.id, checkMonth(req.params.month), req.user.email);
    res.json({ message: '"진행 건 없음" 표시를 취소했습니다.' });
  });

  router.post('/my/:month/reopen', vendorOnly, async (req, res) => {
    const month = checkMonth(req.params.month);
    if (await reviewed(pool, req.vendor.id, month)) fail(409, '담당자가 이미 확인한 건입니다. "잠금 해제 요청"을 눌러 주세요.');
    const r = await pool.query("UPDATE logi_submissions SET status = 'draft', unlock_requested = FALSE WHERE forwarder_id = $1 AND month = $2 AND status = 'submitted' AND NOT no_case", [req.vendor.id, month]);
    if (!r.rowCount) fail(409, '제출한 건이 없습니다.');
    await log(pool, month, req.vendor.id, 'reopen', req.user.email);
    res.json({ message: '제출을 취소했습니다. 고친 뒤 다시 제출해 주세요.' });
  });

  router.post('/my/:month/unlock-request', vendorOnly, async (req, res) => {
    const month = checkMonth(req.params.month);
    const r = await pool.query("UPDATE logi_submissions SET unlock_requested = TRUE WHERE forwarder_id = $1 AND month = $2 AND status = 'submitted'", [req.vendor.id, month]);
    if (!r.rowCount) fail(409, '제출한 건이 없습니다.');
    await log(pool, month, req.vendor.id, 'unlock_request', req.user.email);
    res.json({ message: '잠금 해제를 요청했습니다.' });
  });

  router.post('/my/:month/files', vendorOnly, express.raw({ type: 'application/octet-stream', limit: MAX_FILE }), async (req, res) => {
    const month = checkMonth(req.params.month);
    // eslint-disable-next-line no-control-regex
    const name = String(req.query.name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(-200);
    if (!name || !FILE_TYPES.includes(name.split('.').pop().toLowerCase())) fail(400, 'PDF, 엑셀, JPG, PNG 파일만 올릴 수 있습니다.');
    if (!Buffer.isBuffer(req.body) || !req.body.length) fail(400, '빈 파일입니다.');
    await withDraft(req.vendor.id, month, (db, s) => db.query(
      `INSERT INTO logi_files (submission_id, filename, size, content) VALUES ($1,$2,$3,$4)
       ON CONFLICT (submission_id, filename) DO UPDATE SET size = $3, content = $4, uploaded_at = NOW()`,
      [s.id, name, req.body.length, req.body]));
    res.json({ message: '업로드 완료' });
  });

  router.delete('/my/:month/files/:id', vendorOnly, async (req, res) => {
    const month = checkMonth(req.params.month);
    await withDraft(req.vendor.id, month, async (db, s) => {
      const r = await db.query('DELETE FROM logi_files WHERE id = $1 AND submission_id = $2', [Number(req.params.id) || 0, s.id]);
      if (!r.rowCount) fail(404, '파일을 찾을 수 없습니다.');
    });
    res.json({ message: '삭제했습니다.' });
  });

  router.get('/files/:id', async (req, res) => {
    const file = (await pool.query(
      'SELECT f.filename, f.content, s.forwarder_id FROM logi_files f JOIN logi_submissions s ON s.id = f.submission_id WHERE f.id = $1',
      [Number(req.params.id) || 0])).rows[0];
    if (file && isVendor(req.user)) {
      const mine = await findVendorByEmail(pool, req.user.email);
      if (mine?.id !== file.forwarder_id) fail(404, '파일을 찾을 수 없습니다.');
    } else if (file) {
      const access = await getAccess(pool, req.user);
      let allowed = !!access.perms.status;
      if (!allowed && access.member && access.perms.checks) {
        const month = (await pool.query('SELECT s.month FROM logi_files f JOIN logi_submissions s ON s.id = f.submission_id WHERE f.id = $1', [Number(req.params.id)])).rows[0].month;
        const v = (await buildChecks(pool, month)).vendors.find(x => x.id === file.forwarder_id);
        allowed = !!v?.items.some(i => i.memberId === access.member.id);
      }
      if (!allowed) fail(404, '파일을 찾을 수 없습니다.');
    }
    if (!file) fail(404, '파일을 찾을 수 없습니다.');
    sendFile(res, file.filename, 'application/octet-stream', file.content);
  });

  // 엑셀 양식 (담당 국가가 미리 채워짐)
  router.get('/my/:month/template', vendorOnly, async (req, res) => {
    const month = checkMonth(req.params.month);
    if (req.fee) fail(400, '금액은 화면에서 직접 입력해 주세요.');
    const data = await loadSubmission(pool, req.vendor.id, month);
    await workbookFile(res, `물류비_${req.vendor.name}_${month}.xlsx`,
      ['국가', '해상 비용', 'AIR 비용', '해상 B/L', 'AIR B/L'],
      data.rows.map(r => [r.country, ...FIELDS.map(f => r[f])]));
  });

  // 올린 양식은 저장하지 않고 읽은 결과만 돌려준다
  router.post('/my/:month/parse', vendorOnly, express.raw({ type: 'application/octet-stream', limit: MAX_FILE }), async (req, res) => {
    if (req.fee) fail(400, '금액은 화면에서 직접 입력해 주세요.');
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(req.body); } catch { fail(400, '엑셀(xlsx) 파일을 읽을 수 없습니다.'); }
    const rows = [], errors = [], seen = new Set();
    wb.worksheets[0]?.eachRow((row, i) => {
      if (i === 1) return;
      const cell = n => { const v = row.getCell(n).value; return v && typeof v === 'object' ? v.result : v; };
      const country = String(cell(1) ?? '').trim();
      if (!country || country === '합계') return;
      try {
        if (!ALL_ROWS.includes(country)) fail(400, `${country}: 국가 목록에 없습니다.`);
        if (seen.has(country)) fail(400, `${country}: 같은 국가가 두 번 있습니다.`);
        const item = { country, ...Object.fromEntries(FIELDS.map((f, k) => [f, toInt(cell(k + 2), country)])) };
        seen.add(country);
        rows.push(item);
      } catch (e) {
        errors.push(`${i}행 - ${e.message}`);
      }
    });
    res.json({ rows, errors });
  });

  // ── 담당자 ────────────────────────────────────────────
  async function monthOverview(month) {
    const names = (await pool.query('SELECT f.filename, s.forwarder_id FROM logi_files f JOIN logi_submissions s ON s.id = f.submission_id WHERE s.month = $1 ORDER BY f.uploaded_at', [month])).rows;
    const [vendors, assigned, subs, rows, files, infos] = await Promise.all([
      pool.query('SELECT id, name, emails FROM logi_vendors ORDER BY name'),
      pool.query('SELECT * FROM logi_vendor_countries'),
      pool.query('SELECT * FROM logi_submissions WHERE month = $1', [month]),
      pool.query('SELECT r.*, s.forwarder_id, s.status FROM logi_rows r JOIN logi_submissions s ON s.id = r.submission_id WHERE s.month = $1', [month]),
      pool.query('SELECT f.submission_id, COUNT(*)::int AS n FROM logi_files f JOIN logi_submissions s ON s.id = f.submission_id WHERE s.month = $1 GROUP BY f.submission_id', [month]),
      pool.query('SELECT * FROM logi_vendor_info')
    ]);
    vendors.rows.sort(fixedOrder);
    const list = vendors.rows.map(v => {
      const countries = rowsFor(assigned.rows.filter(a => a.forwarder_id === v.id).map(a => a.country), infos.rows.find(i => i.forwarder_id === v.id));
      const s = subs.rows.find(x => x.forwarder_id === v.id);
      const mine = rows.rows.filter(r => r.forwarder_id === v.id);
      const sum = mine.reduce((t, r) => t + Number(r.sea_cost || 0) + Number(r.air_cost || 0), 0);
      const invoice = num(s?.invoice_total);
      const noCase = !!s?.no_case;
      return {
        id: v.id, name: v.name, email: v.emails.join(', '), countries,
        status: !s ? 'none' : s.status,
        unlock_requested: !!s?.unlock_requested,
        noCase,
        sum, invoice,
        fileNames: names.filter(n => n.forwarder_id === v.id).map(n => n.filename),
        files: s ? (files.rows.find(f => f.submission_id === s.id)?.n || 0) : 0,
        verdict: noCase ? { code: 'nocase', label: '진행 건 없음', diff: null } : isReference(v.name) ? { code: 'ref', label: '참고', diff: null } : verdict(sum, invoice)
      };
    });
    const targets = list.filter(v => v.countries.length || v.status !== 'none');
    const summary = {
      submitted: targets.filter(v => v.status === 'submitted').length,
      draft: targets.filter(v => v.status === 'draft').length,
      none: targets.filter(v => v.status === 'none').length,
      check: targets.filter(v => v.verdict.code === 'check').length
    };
    summary.ready = targets.length > 0 && !summary.draft && !summary.none && !summary.check;
    return { list, summary, rows: rows.rows };
  }

  async function exportAmounts(month) {
    const manual = (await pool.query('SELECT country, amount FROM logi_export_amounts WHERE month = $1', [month])).rows;
    const sap = (await pool.query("SELECT data->>'국가명' AS country, SUM((data->>'수출금액')::numeric) AS amount FROM logi_sap WHERE month = $1 AND data->>'수출금액' IS NOT NULL GROUP BY 1", [month])).rows;
    const fromSap = sap.filter(a => COUNTRY_NAMES.includes(a.country));
    return {
      amounts: Object.fromEntries([...manual, ...fromSap].map(a => [a.country, Number(a.amount)])),
      sapCount: fromSap.length
    };
  }

  router.get('/admin/status/:month', can('status'), async (req, res) => {
    const month = checkMonth(req.params.month);
    await seedDefaultCountries(pool); // 새로 등록한 업체도 채운다
    const { list, summary } = await monthOverview(month);
    const { amounts, sapCount } = await exportAmounts(month);
    const reminders = (await pool.query("SELECT DISTINCT ON (forwarder_id) forwarder_id, by_email, at FROM logi_mail_log WHERE month = $1 AND kind IN ('remind','auto') ORDER BY forwarder_id, at DESC", [month])).rows;
    res.json({ vendors: list, summary, exportAmounts: amounts, sapCount, reminders });
  });

  router.get('/admin/vendor/:id/:month', can('status'), async (req, res) => {
    res.json(await loadSubmission(pool, req.params.id, checkMonth(req.params.month)));
  });

  router.post('/admin/unlock/:id/:month', can('status', 'e'), async (req, res) => {
    const month = checkMonth(req.params.month);
    const r = await pool.query("UPDATE logi_submissions SET status = 'draft', unlock_requested = FALSE, no_case = FALSE, no_case_by = NULL WHERE forwarder_id = $1 AND month = $2 AND status = 'submitted'", [req.params.id, month]);
    if (!r.rowCount) fail(409, '제출된 건이 없습니다.');
    await log(pool, month, req.params.id, 'unlock', req.user.email);
    res.json({ message: '잠금을 해제했습니다.' });
  });

  router.put('/admin/countries/:id', can('vendors', 'e'), async (req, res) => {
    const countries = [...new Set(req.body.countries || [])];
    if (countries.some(c => !COUNTRY_NAMES.includes(c))) fail(400, '국가 목록에 없는 국가가 있습니다.');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM logi_vendor_countries WHERE forwarder_id = $1', [req.params.id]);
      for (const c of countries) await client.query('INSERT INTO logi_vendor_countries (forwarder_id, country) VALUES ($1, $2)', [req.params.id, c]);
      await markCountries(client, req.params.id, req.user.email);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    res.json({ message: '담당 국가를 저장했습니다.' });
  });

  router.put('/admin/export-amounts/:month', can('status', 'e'), async (req, res) => {
    const month = checkMonth(req.params.month);
    const entries = Object.entries(req.body.amounts || {}).filter(([c]) => COUNTRY_NAMES.includes(c))
      .map(([c, v]) => [c, toInt(v, c)]);
    for (const [country, amount] of entries) {
      if (amount === null) await pool.query('DELETE FROM logi_export_amounts WHERE country = $1 AND month = $2', [country, month]);
      else await pool.query('INSERT INTO logi_export_amounts (country, month, amount) VALUES ($1,$2,$3) ON CONFLICT (country, month) DO UPDATE SET amount = $3', [country, month, amount]);
    }
    res.json({ message: '수출금액을 저장했습니다.' });
  });

  // 제출 완료 건만 국가별로 합산 (과경 제외)
  function byCountry(overview) {
    const reference = new Set(overview.list.filter(v => isReference(v.name)).map(v => v.id));
    const sums = {};
    for (const r of overview.rows) {
      if (r.status !== 'submitted' || reference.has(r.forwarder_id)) continue;
      const t = sums[r.country] ||= { sea_cost: 0, air_cost: 0, sea_bl: 0, air_bl: 0 };
      FIELDS.forEach(f => { t[f] += Number(r[f] || 0); });
    }
    return sums;
  }

  router.get('/admin/export/:month/:type', can('status'), async (req, res) => {
    const month = checkMonth(req.params.month);
    const { type } = req.params;
    if (!['report', 'summary', 'erp', 'zip'].includes(type)) fail(404, '없는 형식입니다.');
    const overview = await monthOverview(month);
    const [year, mm] = month.split('-');

    if (type === 'zip') {
      const files = (await pool.query(
        'SELECT f.filename, f.content, s.forwarder_id FROM logi_files f JOIN logi_submissions s ON s.id = f.submission_id WHERE s.month = $1', [month])).rows;
      if (!files.length) fail(404, '올라온 인보이스가 없습니다.');
      const zip = new JSZip();
      for (const f of files) {
        const vendor = (overview.list.find(v => v.id === f.forwarder_id)?.name || f.forwarder_id).replace(/[\\/:*?"<>|]/g, '_');
        zip.file(`${year}년 ${Number(mm)}월 포워딩/${vendor}/${f.filename}`, f.content);
      }
      return sendFile(res, `인보이스_${month}.zip`, 'application/zip', await zip.generateAsync({ type: 'nodebuffer' }));
    }

    if (!overview.summary.ready) {
      const reason = String(req.query.reason || '').trim();
      if (!reason) fail(409, '미제출 또는 확인 필요 업체가 있습니다. 사유를 적고 내보내 주세요.');
      await log(pool, month, null, `force_export_${type}`, req.user.email, reason);
    }
    const sums = byCountry(overview);
    const all = [...COUNTRIES, ...EXTRA_ROWS];
    const fmt = n => (n ? n.toLocaleString('en-US') : '');

    if (type === 'erp') {
      const lines = [['판매처', '판매처명', '국가코드', '국가명', '해상금액', 'Air 금액']];
      // 판매처 코드가 아직 없는 국가는 금액이 있을 때만 넣는다 (ERP 업로드 형식 유지)
      all.filter(c => c.seller || EXTRA_ROWS.includes(c) || sums[c.country]?.sea_cost || sums[c.country]?.air_cost).forEach(c => lines.push([c.seller, c.sellerName, c.code, c.country, fmt(sums[c.country]?.sea_cost), fmt(sums[c.country]?.air_cost)]));
      // ERP 는 한글 윈도 글자(CP949)의 탭 구분 파일을 읽는다. UTF-8 로 만들면 글자가 깨진다
      return sendFile(res, `ERP_${month}.XLS`, 'application/octet-stream', iconv.encode(lines.map(l => l.join('\t') + '\r\n').join(''), 'cp949'));
    }

    if (type === 'summary') {
      const zero = { sea_cost: 0, air_cost: 0, sea_bl: 0, air_bl: 0 };
      const total = { ...zero };
      const rows = all.map(c => {
        const t = sums[c.country] || zero;
        FIELDS.forEach(f => { total[f] += t[f]; });
        return [c.seller, c.sellerName, c.code, c.country, t.sea_cost, t.air_cost, t.sea_cost + t.air_cost, t.sea_bl, t.air_bl];
      });
      const invoice = overview.list.filter(v => v.status === 'submitted' && v.verdict.code !== 'ref').reduce((s, v) => s + (v.invoice || 0), 0);
      const grand = total.sea_cost + total.air_cost;
      rows.push(['', '', '', '합계', total.sea_cost, total.air_cost, grand, total.sea_bl, total.air_bl]);
      rows.push(['', '', '', '인보이스 총액', '', '', invoice]);
      rows.push(['', '', '', '차이', '', '', invoice - grand]);
      return workbookFile(res, `취합_${month}.xlsx`, ['판매처', '판매처명', '국가코드', '국가명', '해상금액', 'Air 금액', '합계', '해상 BL건수', 'AIR BL건수'], rows);
    }

    const { amounts } = await exportAmounts(month);
    const rows = ALL_ROWS.filter(c => sums[c] || amounts[c] !== undefined).map(c => {
      const t = sums[c] || { sea_cost: 0, air_cost: 0, sea_bl: 0, air_bl: 0 };
      return [c, REGION_OF[c] || '기타', month, amounts[c] ?? null, t.sea_cost, t.air_cost, t.sea_cost + t.air_cost, t.sea_bl, t.air_bl];
    });
    // 물류비율에 포함하는 기타 비용
    const extras = (await pool.query(
      'SELECT i.name, c.amount::float8 AS amount FROM logi_item_costs c JOIN logi_items i ON i.id = c.item_id WHERE c.month = $1 AND i.include_ratio AND c.amount IS NOT NULL', [month])).rows;
    extras.forEach(e => rows.push([e.name, '기타', month, null, e.amount, 0, e.amount, 0, 0]));
    return workbookFile(res, `물류비_대시보드RAW_${month}.xlsx`, ['country', 'region', 'month', 'export', 'sea_cost', 'air_cost', 'cost', 'sea_bl', 'air_bl'], rows);
  });

  registerExtra(router, { pool, authenticateToken, sendMail });

  router.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: '파일은 20MB 이하만 올릴 수 있습니다.' });
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('월 물류비 오류:', err);
    res.status(500).json({ error: '처리 중 오류가 발생했습니다.' });
  });

  return router;
}
