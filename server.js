import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import cors from 'cors';
import emailjs from '@emailjs/nodejs';
import dotenv from 'dotenv';
import pg from 'pg';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { createLogisticsRouter, initLogisticsDB } from './logistics/server.js';
import { findVendorByEmail } from './logistics/vendors.js';
import { ensureUsageTable, recordUsage, registerUsageRoutes } from './usage.js';

dotenv.config();

const { Pool } = pg;
const app = express();
app.set('trust proxy', 1); // Render 뒤에서 접속자별로 로그인 시도 횟수를 센다
const port = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');

if (!process.env.JWT_SECRET) {
  console.warn('⚠️ WARNING: JWT_SECRET가 .env에 설정되지 않아 임시 서명키를 동적으로 생성했습니다.');
}

// ─── 간단한 이메일/IP 로그인 시도 횟수 제한 (Rate Limiter) ──────────────────────
const loginAttempts = new Map();

// C2 수정: 15분마다 만료된 로그인 시도 기록 정리 (메모리 누수 방지)
setInterval(() => {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  for (const [ip, attempts] of loginAttempts.entries()) {
    const valid = attempts.filter(ts => now - ts < windowMs);
    if (valid.length === 0) {
      loginAttempts.delete(ip);
    } else {
      loginAttempts.set(ip, valid);
    }
  }
}, 15 * 60 * 1000);

function rateLimitLogin(req, res, next) {
  const ip = req.ip || req.connection.remoteAddress;
  const now = Date.now();
  const windowMs = 15 * 60 * 1000; // 15분
  const maxAttempts = 30;

  const userAttempts = loginAttempts.get(ip) || [];
  const validAttempts = userAttempts.filter(timestamp => now - timestamp < windowMs);

  if (validAttempts.length >= maxAttempts) {
    return res.status(429).json({ error: '로그인 시도 횟수가 너무 많습니다. 15분 후 다시 시도해 주세요.' });
  }

  req.recordFailedLogin = () => {
    validAttempts.push(now);
    loginAttempts.set(ip, validAttempts);
  };
  next();
}

// ─── CORS 설정 ─────────────────────────────────────────────────────────────
const defaultAllowedOrigins = [
  'http://localhost:3000',
  'http://localhost:4173',
  'https://atomy-bidding-backend.onrender.com'
];
const envOrigins = process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : [];
const allowedOrigins = [...defaultAllowedOrigins, ...envOrigins];

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`CORS 차단: ${origin} 은 허용되지 않은 출처입니다.`));
    }
  }
}));
app.use(express.json());

// ─── Neon DB 연결 풀 ──────────────────────────────────────────────────────────
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 30000,  // Neon DB 슬립 해제 대기 시간 (30초)
});

// ─── DB 초기화: 테이블 자동 생성 ─────────────────────────────────────────────
// ─── 백그라운드 입찰 마감시한 자동 체크 ─────────────────────────────────────────
async function checkAndCloseBiddings() {
  try {
    const result = await pool.query(`
      UPDATE biddings 
      SET status = 'closed', closed_at = NOW() 
      WHERE status = 'active' 
        AND deadline IS NOT NULL 
        AND (deadline + INTERVAL '1 day' - INTERVAL '1 millisecond') < NOW()
      RETURNING id, title;
    `);
    if (result.rows.length > 0) {
      result.rows.forEach(b => {
        console.log(`⏰ [자동 마감] 입찰 '${b.title}'(ID: ${b.id}) 마감 처리되었습니다.`);
      });
    }
  } catch (err) {
    console.error('❌ 자동 마감 체크 실패:', err);
  }
}

async function initDB() {
  const client = await pool.connect();
  try {
    // Users 테이블 (PK: id, Email: Unique)
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email VARCHAR(200) UNIQUE NOT NULL,
        password_hash VARCHAR(200),
        role VARCHAR(20) NOT NULL CHECK (role IN ('super_admin', 'admin', 'forwarder')),
        is_first_login BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // 슈퍼 관리자 계정 비밀번호 초기화 (연습용 PC에서는 SUPER_ADMIN_EMAIL 로 아이디 변경 가능, 운영은 미설정)
    const superAdminEmail = (process.env.SUPER_ADMIN_EMAIL || 'ck6497@atomypark.com').trim().toLowerCase();
    const defaultPassword = (process.env.SUPER_ADMIN_PASSWORD || 'admin123!').trim();
    const hash = await bcrypt.hash(defaultPassword, 10);
    
    const updateRes = await client.query(
      "UPDATE users SET password_hash = $1, is_first_login = false, role = 'super_admin' WHERE LOWER(TRIM(email)) = LOWER($2)",
      [hash, superAdminEmail]
    );
    if (updateRes.rowCount === 0) {
      await client.query(
        "INSERT INTO users (email, password_hash, role, is_first_login) VALUES ($1, $2, 'super_admin', false)",
        [superAdminEmail.toLowerCase().trim(), hash]
      );
    }
    console.log(`✅ 슈퍼 관리자 계정 비밀번호 초기화 완료 (이메일: ${superAdminEmail})`);

    // 포워더 테이블 (users.id를 참조하도록 변경할 수도 있으나 기존 로직 유지를 위해 분리)
    await client.query(`
      CREATE TABLE IF NOT EXISTS forwarders (
        id VARCHAR(50) PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(200),
        assigned_routes JSONB DEFAULT '[]'
      );
    `);

    // ─── 포워더 영업사원 유저 계정 동기화 및 마이그레이션 ─────────────────
    await client.query("DELETE FROM users WHERE role = 'forwarder' AND email LIKE '%,%'");
    const fwRes = await client.query('SELECT * FROM forwarders');
    const fwDefaultPassword = String(process.env.DEFAULT_INITIAL_PASSWORD || '123qwe!@#').trim();
    const fwHash = await bcrypt.hash(fwDefaultPassword, 10);
    for (const f of fwRes.rows) {
      if (!f.email) continue;
      const emails = f.email.split(/[\n,;]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
      for (const em of emails) {
        await client.query(
          "INSERT INTO users (email, password_hash, role, is_first_login) VALUES ($1, $2, 'forwarder', true) ON CONFLICT (email) DO NOTHING",
          [em, fwHash]
        );
      }
    }
    // 최초 로그인 대상 포워더 비밀번호 해시 일괄 갱신
    // 물류비 업체로도 등록된 계정은 계정별 임시 비밀번호를 쓰므로 덮어쓰지 않는다
    const hasVendors = (await client.query("SELECT to_regclass('logi_vendors') AS t")).rows[0].t;
    const keep = hasVendors ? ' AND NOT EXISTS (SELECT 1 FROM logi_vendors v WHERE v.emails ? LOWER(TRIM(users.email)))' : '';
    await client.query("UPDATE users SET password_hash = $1 WHERE role = 'forwarder' AND is_first_login = true" + keep, [fwHash]);

    // 다른 테이블 유지
    await client.query(`
      CREATE TABLE IF NOT EXISTS routes (
        id VARCHAR(50) PRIMARY KEY,
        no VARCHAR(20),
        country VARCHAR(100),
        pod VARCHAR(100),
        manager VARCHAR(100)
      );

      ALTER TABLE routes ADD COLUMN IF NOT EXISTS manager VARCHAR(100);
      ALTER TABLE routes ADD COLUMN IF NOT EXISTS region VARCHAR(100);

      CREATE TABLE IF NOT EXISTS biddings (
        id VARCHAR(50) PRIMARY KEY,
        title VARCHAR(200) NOT NULL,
        year INT NOT NULL,
        month INT NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        deadline DATE,
        closed_at TIMESTAMPTZ,
        submitted_forwarders JSONB DEFAULT '[]'
      );

      ALTER TABLE biddings ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;

      CREATE TABLE IF NOT EXISTS rates (
        id VARCHAR(50) PRIMARY KEY,
        bidding_id VARCHAR(50) REFERENCES biddings(id) ON DELETE CASCADE,
        forwarder_id VARCHAR(50),
        route_id VARCHAR(50) REFERENCES routes(id) ON DELETE CASCADE,
        rate_20ft NUMERIC,
        rate_40ft NUMERIC,
        transit_time INT,
        remark TEXT,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );

      -- 제출취하를 '입력 오류 정정' 사유로 한 포워더
      ALTER TABLE biddings ADD COLUMN IF NOT EXISTS correction_forwarders JSONB DEFAULT '[]';

      -- 운임 변경 이력 (협상 전후 비교용). event: 'save' 저장 / 'submit' 최종제출
      CREATE TABLE IF NOT EXISTS rate_history (
        id SERIAL PRIMARY KEY,
        bidding_id VARCHAR(50) REFERENCES biddings(id) ON DELETE CASCADE,
        forwarder_id VARCHAR(50),
        route_id VARCHAR(50) REFERENCES routes(id) ON DELETE CASCADE,
        rate_20ft NUMERIC,
        rate_40ft NUMERIC,
        event VARCHAR(10) NOT NULL,
        is_correction BOOLEAN NOT NULL DEFAULT FALSE,
        changed_by VARCHAR(200),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS rate_history_lookup ON rate_history (bidding_id, forwarder_id);
      -- Supabase 공개 API로는 읽지 못하게 잠금 (서버는 테이블 소유자라 영향 없음)
      ALTER TABLE rate_history ENABLE ROW LEVEL SECURITY;
    `);
    await ensureUsageTable(client);
    console.log('✅ DB 초기화 완료 - 모든 테이블이 준비되었습니다.');
    await initLogisticsDB(client);
    
    // DB 초기화 후 1회만 마감 체크 (setInterval 제거 → DB 과부하 방지)
    await checkAndCloseBiddings();
  } catch (err) {
    console.error('❌ DB 초기화 실패:', err);
  } finally {
    client.release();
  }
}

// ─── JWT 미들웨어 ────────────────────────────────────────────────────────────
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) return res.status(401).json({ error: '인증 토큰이 없습니다.' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: '유효하지 않은 토큰입니다.' });
    // 내부 담당자(staff)와 물류비 업체는 월 물류비 기능만 사용할 수 있다 (입찰 화면 차단)
    if (['staff', 'logi_vendor'].includes(user.role) && !req.originalUrl.startsWith('/api/logi')) return res.status(403).json({ error: '권한이 없습니다.' });
    req.user = user;
    next();
  });
}

function requireSuperAdmin(req, res, next) {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ error: '슈퍼 관리자 권한이 필요합니다.' });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin' && req.user.role !== 'super_admin') {
    return res.status(403).json({ error: '관리자 권한이 필요합니다.' });
  }
  next();
}

// ─── 이메일 파싱 및 포워더 매칭 헬퍼 함수 ────────────────────────────────────
function parseEmails(emailStr) {
  if (!emailStr) return [];
  return emailStr
    .split(/[\n,;]+/)
    .map(e => e.trim().toLowerCase())
    .filter(e => e.length > 0);
}

async function findForwarderIdByEmail(clientOrPool, email) {
  if (!email) return null;
  const target = String(email).trim().toLowerCase();
  const res = await clientOrPool.query('SELECT id, name, email FROM forwarders');
  for (const row of res.rows) {
    const emails = parseEmails(row.email);
    if (emails.includes(target)) {
      return { id: row.id, name: row.name };
    }
  }
  return null;
}

// 지우려는 입찰 계정이 물류비 업체이기도 하면 물류비 계정으로 남긴다
const keepForLogistics = (client, email) => client.query(
  "UPDATE users SET role = 'logi_vendor' WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) AND role = 'forwarder' AND EXISTS (SELECT 1 FROM logi_vendors v WHERE v.emails ? LOWER(TRIM($1)))", [email]);

// ─── AUTH API ────────────────────────────────────────────────────────────────
// 로그인 (Rate Limiting 적용 및 이메일/비밀번호 trim 처리)
app.post('/api/login', rateLimitLogin, async (req, res) => {
  const { email, password } = req.body;
  console.log(`[LOGIN ATTEMPT] email: "${email}" (raw)`);
  if (!email || !password) return res.status(400).json({ error: '이메일과 비밀번호를 입력해주세요.' });

  const cleanEmail = String(email).trim().toLowerCase();
  const cleanPassword = String(password).trim();

  try {
    const result = await pool.query('SELECT * FROM users WHERE LOWER(TRIM(email)) = $1', [cleanEmail]);
    console.log(`[LOGIN DB LOOKUP] email: "${cleanEmail}", rows found: ${result.rows.length}`);

    if (result.rows.length === 0) {
      if (req.recordFailedLogin) req.recordFailedLogin();
      return res.status(401).json({ error: '계정 또는 비밀번호가 일치하지 않습니다.' });
    }

    const user = result.rows[0];
    if (user.role === 'logi_vendor' && await findForwarderIdByEmail(pool, user.email)) {
      await pool.query("UPDATE users SET role = 'forwarder' WHERE id = $1", [user.id]);
      user.role = 'forwarder';
    }
    console.log(`[LOGIN USER FOUND] id: ${user.id}, role: ${user.role}, is_first_login: ${user.is_first_login}`);
    
    const validPassword = await bcrypt.compare(cleanPassword, user.password_hash);
    console.log(`[LOGIN PASSWORD CHECK] validPassword: ${validPassword}`);

    if (!validPassword) {
      if (req.recordFailedLogin) req.recordFailedLogin();
      return res.status(401).json({ error: '계정 또는 비밀번호가 일치하지 않습니다.' });
    }

    if (user.is_first_login) {
      console.log(`[LOGIN REQUIRE PASSWORD SETUP] user: ${user.email}`);
      return res.status(200).json({ 
        require_password_setup: true, 
        email: user.email, 
        message: '비밀번호 변경이 필요합니다.' 
      });
    }

    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '12h' });
    recordUsage(pool, 'login', { email: user.email, role: user.role });
    const userInfo = { id: user.id, email: user.email, role: user.role };
    if (user.role === 'forwarder') {
      const fw = await findForwarderIdByEmail(pool, user.email);
      if (fw) {
        userInfo.forwarderId = fw.id;
        userInfo.forwarderName = fw.name;
      }
      userInfo.logiVendor = !!await findVendorByEmail(pool, user.email);
    }
    if (user.role === 'logi_vendor') {
      const vendor = await findVendorByEmail(pool, user.email);
      if (!vendor) return res.status(401).json({ error: '사용이 중지된 계정입니다. 담당자에게 문의해 주세요.' });
      userInfo.forwarderName = vendor.name;
    }
    res.json({ token, user: userInfo });
  } catch (error) {
    console.error('로그인 에러:', error);
    res.status(500).json({ error: '로그인 처리 중 오류가 발생했습니다.' });
  }
});

// 최초 비밀번호 설정 (또는 비밀번호 변경)
// M6 수정: is_first_login 상태 확인 후에만 허용 + M5 수정: 서버 측 비밀번호 검증 추가
app.post('/api/set-password', rateLimitLogin, async (req, res) => {
  const { email, currentPassword, newPassword } = req.body;
  if (!email || !currentPassword || !newPassword) {
    return res.status(400).json({ error: '필수 정보가 누락되었습니다. 화면을 새로고침한 뒤 다시 로그인해주세요.' });
  }
  if (String(newPassword).trim() === String(currentPassword).trim()) {
    return res.status(400).json({ error: '초기 비밀번호와 다른 비밀번호를 입력해주세요.' });
  }

  // M5: 서버 측 비밀번호 길이 검증
  if (newPassword.length < 6) {
    return res.status(400).json({ error: '비밀번호는 최소 6자리 이상이어야 합니다.' });
  }

  try {
    // M6: is_first_login 상태 확인 — 최초 로그인 사용자만 이 엔드포인트 사용 가능
    const checkUser = await pool.query('SELECT * FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM($1))', [email]);
    // 초기 비밀번호를 아는 본인만 설정 가능 (이메일만으로는 불가)
    const account = checkUser.rows[0];
    const verified = !!account?.password_hash && await bcrypt.compare(String(currentPassword).trim(), account.password_hash);
    if (!verified) {
      if (req.recordFailedLogin) req.recordFailedLogin();
      return res.status(401).json({ error: '계정 또는 비밀번호가 일치하지 않습니다.' });
    }
    if (!account.is_first_login) {
      return res.status(403).json({ error: '이미 비밀번호가 설정된 계정입니다. 로그인 후 비밀번호를 변경하세요.' });
    }

    const hash = await bcrypt.hash(newPassword, 10);
    await pool.query(
      'UPDATE users SET password_hash = $1, is_first_login = false WHERE LOWER(TRIM(email)) = LOWER(TRIM($2))',
      [hash, email]
    );

    // 변경 후 바로 토큰 발급하여 자동 로그인
    const result = await pool.query('SELECT * FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM($1))', [email]);
    const user = result.rows[0];
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '12h' });
    recordUsage(pool, 'login', { email: user.email, role: user.role });
    const userInfo = { id: user.id, email: user.email, role: user.role };
    if (user.role === 'forwarder') {
      const fw = await findForwarderIdByEmail(pool, user.email);
      if (fw) {
        userInfo.forwarderId = fw.id;
        userInfo.forwarderName = fw.name;
      }
    }
    if (user.role === 'forwarder') {
      if (await findForwarderIdByEmail(pool, user.email)) userInfo.logiVendor = !!await findVendorByEmail(pool, user.email);
      else if (await findVendorByEmail(pool, user.email)) userInfo.logiVendor = true;
    }
    if (user.role === 'logi_vendor') userInfo.forwarderName = (await findVendorByEmail(pool, user.email))?.name;
    res.json({ message: '비밀번호가 성공적으로 설정되었습니다.', token, user: userInfo });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ─── ADMIN API (슈퍼 관리자용) ───────────────────────────────────────────────
// 관리자 계정 목록 조회
app.get('/api/admins', authenticateToken, requireSuperAdmin, async (req, res) => {
  try {
    const result = await pool.query("SELECT id, email, role, is_first_login, created_at FROM users WHERE role = 'admin' OR role = 'super_admin'");
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 관리자 계정 추가
app.post('/api/admins', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: '이메일을 입력해주세요.' });

  const cleanEmail = email.trim().toLowerCase();

  try {
    const defaultPassword = process.env.DEFAULT_INITIAL_PASSWORD || '123qwe!@#';
    const hash = await bcrypt.hash(defaultPassword, 10);
    await pool.query(
      "INSERT INTO users (email, password_hash, role, is_first_login) VALUES ($1, $2, 'admin', true)",
      [cleanEmail, hash]
    );
    res.json({ message: '관리자 계정이 추가되었습니다.' });
  } catch (error) {
    if (error.code === '23505') return res.status(400).json({ error: '이미 존재하는 이메일입니다.' });
    res.status(500).json({ error: error.message });
  }
});

// 관리자 계정 삭제
app.delete('/api/admins/:id', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { id } = req.params;
  const targetId = Number(id);

  if (req.user.id === targetId) {
    return res.status(400).json({ error: '본인 계정은 삭제할 수 없습니다.' });
  }

  try {
    const checkRes = await pool.query('SELECT role FROM users WHERE id = $1', [targetId]);
    if (checkRes.rows.length === 0) {
      return res.status(404).json({ error: '해당 계정을 찾을 수 없습니다.' });
    }

    if (checkRes.rows[0].role === 'super_admin') {
      return res.status(403).json({ error: '최고 관리자 계정은 삭제할 수 없습니다.' });
    }

    await pool.query("DELETE FROM users WHERE id = $1 AND role = 'admin'", [targetId]);
    res.json({ message: '팀원(관리자) 계정이 삭제되었습니다.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ─── 헬스체크 엔드포인트 ───────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── 이메일 발송 엔드포인트 (EmailJS 방식) ────────────────────────────────────
// 월 물류비 메일은 LOGI_EMAILJS_* 값이 있으면 그 발송 계정으로 나간다. 없으면 입찰과 같은 계정
const mailConfig = logi => {
  const value = key => (logi && process.env[`LOGI_EMAILJS_${key}`]) || process.env[`EMAILJS_${key}`];
  return { service: value('SERVICE_ID'), template: value('TEMPLATE_ID'), keys: { publicKey: value('PUBLIC_KEY'), privateKey: value('PRIVATE_KEY') } };
};
app.post('/api/send-email', authenticateToken, requireAdmin, async (req, res) => {
  const { to, subject, html, skipCc, logi } = req.body;
  if (!to || !subject || !html) return res.status(400).json({ error: '필수 필드가 누락되었습니다.' });

  try {
    // 발신자 = 현재 로그인한 관리자 이메일
    const senderEmail = req.user.email;

    // CC: 모든 관리자(admin, super_admin) 이메일 목록 (수신자 본인 제외)
    // skipCc=true 이면 CC 없이 발송 (포워더별 개별 발송 시 팀원에게 메일이 중복 쌓이는 것 방지)
    let ccEmails = '';
    if (!skipCc) {
      const adminResult = await pool.query(
        "SELECT email FROM users WHERE role IN ('admin', 'super_admin')"
      );
      ccEmails = adminResult.rows
        .map(r => r.email)
        .filter(e => e !== to)
        .join(', ');
    }

    const config = mailConfig(logi === true);
    const response = await emailjs.send(
      config.service,
      config.template,
      {
        to_email: to,
        subject: subject,
        html_content: html,
        name: senderEmail,
        reply_to: senderEmail,
        cc_emails: ccEmails,
      },
      config.keys
    );

    // 월 물류비 메일은 입찰 사용 현황에서 제외
    if (logi !== true) recordUsage(pool, 'mail', { email: senderEmail, role: req.user.role });
    console.log(`✅ 이메일 발송 성공: ${to} | status: ${response.status}`);
    res.status(200).json({ message: '이메일 발송 완료' });
  } catch (error) {
    console.error(`❌ 이메일 발송 실패 (to: ${to})`);
    console.error('  에러:', error?.text || error?.message || error);
    res.status(500).json({ error: error?.text || error?.message || '이메일 발송 실패' });
  }
});

// ─── 포워더 API ──────────────────────────────────────────────────────────────
app.get('/api/forwarders', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM forwarders ORDER BY name');
    let visible = result.rows;
    // 포워더는 본인 정보만 (다른 포워더의 이메일·노선 비공개)
    if (req.user.role === 'forwarder') {
      const myFw = await findForwarderIdByEmail(pool, req.user.email);
      visible = visible.filter(row => myFw && row.id === myFw.id);
    }
    const rows = visible.map(row => {
      let routes = row.assigned_routes;
      if (typeof routes === 'string') {
        try { routes = JSON.parse(routes); } catch (e) { routes = []; }
      }
      if (typeof routes === 'string') {
        try { routes = JSON.parse(routes); } catch (e) { routes = []; }
      }
      return { ...row, assigned_routes: Array.isArray(routes) ? routes : [] };
    });
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/forwarders', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { name, email, assigned_routes } = req.body;
  if (!name) return res.status(400).json({ error: '이름을 입력해주세요.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const id = crypto.randomUUID();
    const routesArray = Array.isArray(assigned_routes) ? assigned_routes : [];
    
    await client.query(
      'INSERT INTO forwarders (id, name, email, assigned_routes) VALUES ($1, $2, $3, $4::jsonb)',
      [id, name, email || null, JSON.stringify(routesArray)]
    );

    const emails = parseEmails(email);
    if (emails.length > 0) {
      const defaultPassword = process.env.DEFAULT_INITIAL_PASSWORD || '123qwe!@#';
      const hash = await bcrypt.hash(defaultPassword, 10);
      for (const em of emails) {
        await client.query(
          "INSERT INTO users (email, password_hash, role, is_first_login) VALUES ($1, $2, 'forwarder', true) ON CONFLICT (email) DO NOTHING",
          [em, hash]
        );
      }
    }
    
    await client.query('COMMIT');
    res.json({ message: '포워더가 추가되었습니다.', id });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  } finally {
    client.release();
  }
});

app.put('/api/forwarders/:id', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { id } = req.params;
  const { name, email, assigned_routes } = req.body;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const oldForwarder = await client.query('SELECT * FROM forwarders WHERE id = $1', [id]);
    if (oldForwarder.rows.length === 0) throw new Error('포워더를 찾을 수 없습니다.');
    
    const old = oldForwarder.rows[0];
    const newName = name !== undefined ? name : old.name;
    const newEmail = email !== undefined ? email : old.email;
    
    let newRoutes = old.assigned_routes;
    if (assigned_routes !== undefined) {
      newRoutes = assigned_routes;
    }
    if (typeof newRoutes === 'string') {
      try { newRoutes = JSON.parse(newRoutes); } catch (e) {}
    }
    const routesArray = Array.isArray(newRoutes) ? newRoutes : [];

    await client.query(
      'UPDATE forwarders SET name = $1, email = $2, assigned_routes = $3::jsonb WHERE id = $4',
      [newName, newEmail || null, JSON.stringify(routesArray), id]
    );

    const oldEmails = parseEmails(old.email);
    const newEmails = parseEmails(newEmail);

    // 삭제된 이메일에 대해서만 users 삭제
    const removedEmails = oldEmails.filter(e => !newEmails.includes(e));
    for (const rem of removedEmails) {
      await keepForLogistics(client, rem);
      await client.query('DELETE FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) AND role = $2', [rem, 'forwarder']);
    }

    // 새 이메일에 대해 user 생성
    const defaultPassword = process.env.DEFAULT_INITIAL_PASSWORD || '123qwe!@#';
    const hash = await bcrypt.hash(defaultPassword, 10);
    for (const em of newEmails) {
      await client.query(
        "INSERT INTO users (email, password_hash, role, is_first_login) VALUES ($1, $2, 'forwarder', true) ON CONFLICT (email) DO NOTHING",
        [em.trim().toLowerCase(), hash]
      );
    }
    
    await client.query('COMMIT');
    res.json({ message: '포워더가 수정되었습니다.' });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  } finally {
    client.release();
  }
});

app.delete('/api/forwarders/:id', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { id } = req.params;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const oldForwarder = await client.query('SELECT * FROM forwarders WHERE id = $1', [id]);
    if (oldForwarder.rows.length > 0) {
      const emails = parseEmails(oldForwarder.rows[0].email);
      await client.query('DELETE FROM forwarders WHERE id = $1', [id]);
      for (const em of emails) {
        await keepForLogistics(client, em);
        await client.query('DELETE FROM users WHERE email = $1 AND role = $2', [em, 'forwarder']);
      }
    }
    await client.query('COMMIT');
    res.json({ message: '포워더가 삭제되었습니다.' });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  } finally {
    client.release();
  }
});

// ─── 노선 API ────────────────────────────────────────────────────────────────
app.get('/api/routes', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM routes ORDER BY CASE WHEN no ~ '^[0-9]+$' THEN no::integer ELSE 999999 END, no");
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/routes', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { no, country, pod, manager, region } = req.body;
  try {
    const id = crypto.randomUUID();
    await pool.query(
      'INSERT INTO routes (id, no, country, pod, manager, region) VALUES ($1, $2, $3, $4, $5, $6)',
      [id, no, country, pod, manager, region || null]
    );
    res.json({ message: '노선이 추가되었습니다.', id });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.put('/api/routes/:id', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { id } = req.params;
  const { no, country, pod, manager, region } = req.body;
  try {
    await pool.query(
      'UPDATE routes SET no = $1, country = $2, pod = $3, manager = $4, region = $5 WHERE id = $6',
      [no, country, pod, manager, region || null, id]
    );
    res.json({ message: '노선이 수정되었습니다.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.delete('/api/routes/:id', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    await pool.query('DELETE FROM routes WHERE id = $1', [id]);
    res.json({ message: '노선이 삭제되었습니다.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/routes/bulk', authenticateToken, requireSuperAdmin, async (req, res) => {
  // H1 수정: 프론트엔드가 { routes: [...] } 형태로 보내는 것도 지원
  const routes = Array.isArray(req.body) ? req.body : (Array.isArray(req.body.routes) ? req.body.routes : null);
  if (!Array.isArray(routes)) return res.status(400).json({ error: '배열 형식이 필요합니다.' });
  
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const r of routes) {
      const id = crypto.randomUUID();
      await client.query(
        'INSERT INTO routes (id, no, country, pod, manager, region) VALUES ($1, $2, $3, $4, $5, $6)',
        [id, r.no, r.country, r.pod, r.manager, r.region || null]
      );
    }
    await client.query('COMMIT');
    res.json({ message: `${routes.length}개의 노선이 일괄 추가되었습니다.` });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  } finally {
    client.release();
  }
});

// ─── 입찰 API ────────────────────────────────────────────────────────────────
app.get('/api/biddings', authenticateToken, async (req, res) => {
  try {
    // 조회 시마다 마감 기한 지난 입찰 자동 처리 (setInterval 대체)
    await checkAndCloseBiddings();
    const result = await pool.query('SELECT * FROM biddings ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/biddings', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { title, year, month, deadline } = req.body;
  if (!title || !year || !month) return res.status(400).json({ error: '필수 값이 누락되었습니다.' });
  
  try {
    const check = await pool.query('SELECT id FROM biddings WHERE year = $1 AND month = $2', [year, month]);
    if (check.rows.length > 0) {
      return res.status(400).json({ error: '해당 연월의 입찰이 이미 존재합니다.' });
    }
    
    const id = crypto.randomUUID();
    await pool.query(
      'INSERT INTO biddings (id, title, year, month, deadline) VALUES ($1, $2, $3, $4, $5)',
      [id, title, year, month, deadline || null]
    );
    res.json({ message: '입찰이 생성되었습니다.', id });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.put('/api/biddings/:id', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { id } = req.params;
  const { title, deadline, status, closedAt, closed_at } = req.body;
  try {
    const oldRes = await pool.query('SELECT * FROM biddings WHERE id = $1', [id]);
    if (oldRes.rows.length === 0) return res.status(404).json({ error: '입찰 정보를 찾을 수 없습니다.' });
    
    const old = oldRes.rows[0];
    const newTitle = title !== undefined ? title : old.title;
    const newDeadline = deadline !== undefined ? deadline : old.deadline;
    const newStatus = status !== undefined ? status : old.status;
    
    let newClosedAt = old.closed_at;
    if (closedAt !== undefined) newClosedAt = closedAt;
    if (closed_at !== undefined) newClosedAt = closed_at;
    if (newStatus === 'closed' && !newClosedAt) newClosedAt = new Date().toISOString();
    if (newStatus === 'active') newClosedAt = null;

    await pool.query(
      'UPDATE biddings SET title = $1, deadline = $2, status = $3, closed_at = $4 WHERE id = $5',
      [newTitle, newDeadline, newStatus, newClosedAt, id]
    );
    res.json({ message: '입찰이 수정되었습니다.' });
  } catch (error) {
    console.error('입찰 수정 에러:', error);
    res.status(500).json({ error: '입찰 수정 중 오류가 발생했습니다.' });
  }
});

// ─── 운임 API ────────────────────────────────────────────────────────────────

// 노선별 전체 입찰 운임 이력 조회 (차트용)
app.get('/api/rates/history/:routeId', authenticateToken, requireAdmin, async (req, res) => {
  const { routeId } = req.params;
  try {
    const result = await pool.query(`
      SELECT r.id, r.bidding_id, r.forwarder_id, r.route_id,
             r.rate_20ft, r.rate_40ft, r.transit_time, r.remark,
             b.title, b.year, b.month, b.status
      FROM rates r
      JOIN biddings b ON r.bidding_id = b.id
      WHERE r.route_id = $1
      ORDER BY b.year ASC, b.month ASC
    `, [routeId]);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/rates', authenticateToken, async (req, res) => {
  const { biddingId } = req.query;
  let { forwarderId } = req.query;
  if (!biddingId) return res.status(400).json({ error: 'biddingId가 필요합니다.' });
  
  try {
    // 포워더는 요청 내용과 상관없이 본인 운임만 조회
    if (req.user.role === 'forwarder') {
      const myFw = await findForwarderIdByEmail(pool, req.user.email);
      if (!myFw) return res.json([]);
      forwarderId = myFw.id;
    }

    let query = 'SELECT * FROM rates WHERE bidding_id = $1';
    let params = [biddingId];
    
    if (forwarderId) {
      query += ' AND forwarder_id = $2';
      params.push(forwarderId);
    }
    
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 입찰별 운임 변경 이력 (협상 성과 계산용, 관리자 전용)
app.get('/api/rates/changes', authenticateToken, requireAdmin, async (req, res) => {
  const { biddingId } = req.query;
  if (!biddingId) return res.status(400).json({ error: 'biddingId가 필요합니다.' });

  try {
    const result = await pool.query(
      `SELECT forwarder_id, route_id, rate_20ft, rate_40ft, event, is_correction, changed_by, created_at
       FROM rate_history WHERE bidding_id = $1 ORDER BY id`,
      [biddingId]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ─── 운임 저장/제출 공통 ─────────────────────────────────────────────────────
// 입찰의 현재 상태 (같은 입찰의 저장·제출·취하가 겹치지 않도록 행 잠금)
async function getSubmissionState(client, biddingId) {
  const result = await client.query(
    `SELECT submitted_forwarders, correction_forwarders,
            (status = 'active' AND (deadline IS NULL OR deadline + INTERVAL '1 day' > NOW())) AS is_open
     FROM biddings WHERE id = $1 FOR UPDATE`,
    [biddingId]
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return {
    isOpen: row.is_open === true,
    submitted: Array.isArray(row.submitted_forwarders) ? row.submitted_forwarders : [],
    correcting: Array.isArray(row.correction_forwarders) ? row.correction_forwarders : []
  };
}

const toRate = (value) => (value === '' || value === null || value === undefined) ? null : Number(value);

async function addRateHistory(client, row) {
  await client.query(
    `INSERT INTO rate_history (bidding_id, forwarder_id, route_id, rate_20ft, rate_40ft, event, is_correction, changed_by)
     VALUES ($1, $2, $3, $4, $5, 'save', $6, $7)`,
    [row.bidding_id, row.forwarder_id, row.route_id, row.rate_20ft, row.rate_40ft, row.is_correction, row.changed_by]
  );
}

app.post('/api/rates', authenticateToken, async (req, res) => {
  const { rates } = req.body;
  const rawArray = Array.isArray(rates) ? rates : (rates ? [rates] : (Array.isArray(req.body) ? req.body : []));
  
  const ratesArray = rawArray.filter(Boolean).map(r => ({
    bidding_id: r.bidding_id || r.biddingId,
    forwarder_id: r.forwarder_id || r.forwarderId,
    route_id: r.route_id || r.routeId,
    rate_20ft: r.rate_20ft !== undefined ? r.rate_20ft : r.rate20ft,
    rate_40ft: r.rate_40ft !== undefined ? r.rate_40ft : r.rate40ft,
    transit_time: r.transit_time !== undefined ? r.transit_time : r.transitTime,
    remark: r.remark
  }));

  if (req.user.role === 'forwarder') {
    const myFw = await findForwarderIdByEmail(pool, req.user.email);
    const myFwId = myFw ? myFw.id : null;
    const isUnauthorized = ratesArray.some(r => !r || r.forwarder_id !== myFwId);
    if (isUnauthorized) {
      return res.status(403).json({ error: '본인 포워더 계정의 운임만 입력/수정할 수 있습니다.' });
    }
  }
  
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const contexts = new Map();
    for (const r of ratesArray) {
      const { bidding_id, forwarder_id, route_id, rate_20ft, rate_40ft, transit_time, remark } = r;
      if (!bidding_id || !forwarder_id || !route_id) continue;

      const contextKey = `${bidding_id}|${forwarder_id}`;
      let context = contexts.get(contextKey);
      if (!context) {
        const state = await getSubmissionState(client, bidding_id);
        // 마감·최종제출 후에는 포워더가 수정할 수 없음
        if (req.user.role === 'forwarder' && (!state || !state.isOpen || state.submitted.includes(forwarder_id))) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: '마감되었거나 최종제출한 입찰은 수정할 수 없습니다.' });
        }
        const recorded = await client.query(
          'SELECT DISTINCT route_id FROM rate_history WHERE bidding_id = $1 AND forwarder_id = $2',
          [bidding_id, forwarder_id]
        );
        context = {
          isCorrection: !!state && state.correcting.includes(forwarder_id),
          recordedRoutes: new Set(recorded.rows.map(row => row.route_id))
        };
        contexts.set(contextKey, context);
      }
      
      const check = await client.query(
        'SELECT id, rate_20ft, rate_40ft FROM rates WHERE bidding_id = $1 AND forwarder_id = $2 AND route_id = $3',
        [bidding_id, forwarder_id, route_id]
      );
      const previous = check.rows[0];
      
      if (previous) {
        await client.query(
          'UPDATE rates SET rate_20ft = $1, rate_40ft = $2, transit_time = $3, remark = $4, updated_at = NOW() WHERE id = $5',
          [rate_20ft === '' ? null : rate_20ft, rate_40ft === '' ? null : rate_40ft, transit_time === '' ? null : transit_time, remark || null, previous.id]
        );
      } else {
        const id = crypto.randomUUID();
        await client.query(
          'INSERT INTO rates (id, bidding_id, forwarder_id, route_id, rate_20ft, rate_40ft, transit_time, remark) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
          [id, bidding_id, forwarder_id, route_id, rate_20ft === '' ? null : rate_20ft, rate_40ft === '' ? null : rate_40ft, transit_time === '' ? null : transit_time, remark || null]
        );
      }

      // 가격이 바뀐 경우에만 이력 기록
      const prev20 = previous ? toRate(previous.rate_20ft) : null;
      const prev40 = previous ? toRate(previous.rate_40ft) : null;
      const next20 = toRate(rate_20ft);
      const next40 = toRate(rate_40ft);
      if (prev20 !== next20 || prev40 !== next40) {
        const key = { bidding_id, forwarder_id, route_id };
        // 이력 기능 도입 전에 입력된 값은 덮어쓰기 전에 먼저 남김
        if (previous && !context.recordedRoutes.has(route_id)) {
          await addRateHistory(client, { ...key, rate_20ft: prev20, rate_40ft: prev40, is_correction: false, changed_by: null });
        }
        await addRateHistory(client, { ...key, rate_20ft: next20, rate_40ft: next40, is_correction: context.isCorrection, changed_by: req.user.email });
        context.recordedRoutes.add(route_id);
      }
    }
    await client.query('COMMIT');
    res.json({ message: '운임이 저장되었습니다.' });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('운임 저장 에러:', error);
    res.status(500).json({ error: '운임 저장 중 오류가 발생했습니다.' });
  } finally {
    client.release();
  }
});

app.post('/api/rates/submit', authenticateToken, async (req, res) => {
  const { biddingId, forwarderId } = req.body;
  if (!biddingId || !forwarderId) return res.status(400).json({ error: '필수 값이 누락되었습니다.' });

  if (req.user.role === 'forwarder') {
    const myFw = await findForwarderIdByEmail(pool, req.user.email);
    const myFwId = myFw ? myFw.id : null;
    if (forwarderId !== myFwId) {
      return res.status(403).json({ error: '본인 포워더 계정만 최종 제출할 수 있습니다.' });
    }
  }
  
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const state = await getSubmissionState(client, biddingId);
    if (!state) throw new Error('입찰을 찾을 수 없습니다.');
    if (req.user.role === 'forwarder' && !state.isOpen) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: '마감된 입찰은 제출할 수 없습니다.' });
    }
    
    const isNewSubmit = !state.submitted.includes(forwarderId);
    if (isNewSubmit) {
      await client.query(
        'UPDATE biddings SET submitted_forwarders = $1, correction_forwarders = $2 WHERE id = $3',
        [JSON.stringify([...state.submitted, forwarderId]), JSON.stringify(state.correcting.filter(id => id !== forwarderId)), biddingId]
      );
      // 제출 시점의 가격 기록
      await client.query(
        `INSERT INTO rate_history (bidding_id, forwarder_id, route_id, rate_20ft, rate_40ft, event, changed_by)
         SELECT bidding_id, forwarder_id, route_id, rate_20ft, rate_40ft, 'submit', $3::varchar
         FROM rates WHERE bidding_id = $1 AND forwarder_id = $2`,
        [biddingId, forwarderId, req.user.email]
      );
    }
    await client.query('COMMIT');
    if (isNewSubmit) recordUsage(pool, 'submit', { email: req.user.email, role: req.user.role, biddingId, forwarderId });
    res.json({ message: '제출 완료' });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('최종제출 에러:', error);
    res.status(500).json({ error: '최종제출 중 오류가 발생했습니다.' });
  } finally {
    client.release();
  }
});

app.post('/api/rates/revoke', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { biddingId, forwarderId, reason } = req.body;
  if (!biddingId || !forwarderId) return res.status(400).json({ error: '필수 값이 누락되었습니다.' });
  
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const state = await getSubmissionState(client, biddingId);
    if (!state) throw new Error('입찰을 찾을 수 없습니다.');

    // 이력 기능 도입 전에 제출한 건은 지금 가격이 제출가이므로 남겨둠
    if (state.submitted.includes(forwarderId)) {
      await client.query(
        `INSERT INTO rate_history (bidding_id, forwarder_id, route_id, rate_20ft, rate_40ft, event)
         SELECT r.bidding_id, r.forwarder_id, r.route_id, r.rate_20ft, r.rate_40ft, 'submit'
         FROM rates r
         WHERE r.bidding_id = $1 AND r.forwarder_id = $2
           AND NOT EXISTS (
             SELECT 1 FROM rate_history h
             WHERE h.bidding_id = r.bidding_id AND h.forwarder_id = r.forwarder_id
               AND h.route_id = r.route_id AND h.event = 'submit'
           )`,
        [biddingId, forwarderId]
      );
    }
    
    const correcting = state.correcting.filter(id => id !== forwarderId);
    if (reason === 'correction') correcting.push(forwarderId);

    await client.query(
      'UPDATE biddings SET submitted_forwarders = $1, correction_forwarders = $2 WHERE id = $3',
      [JSON.stringify(state.submitted.filter(id => id !== forwarderId)), JSON.stringify(correcting), biddingId]
    );
    await client.query('COMMIT');
    res.json({ message: '제출 취소 완료' });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: error.message });
  } finally {
    client.release();
  }
});

// ─── 월 물류비 API ───────────────────────────────────────────────────────────
// 업체 안내 메일: 받는 사람 한 명에게만 (참조 없음)
const sendVendorMail = (to, subject, html, sender) => {
  const { service, template, keys } = mailConfig(true);
  return emailjs.send(service, template, { to_email: to, subject, html_content: html, name: sender, reply_to: sender, cc_emails: '' }, keys);
};
app.use('/api/logi', createLogisticsRouter({ pool, authenticateToken, sendMail: sendVendorMail }));

// ─── 사용 현황 API (슈퍼 관리자 전용) ────────────────────────────────────────
registerUsageRoutes(app, pool, [authenticateToken, requireSuperAdmin]);

// ─── 정적 파일 서빙 (Render 배포용) ──────────────────────────────────────────
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use(express.static(path.join(__dirname, 'dist')));

// SPA 폴백: API가 아닌 모든 요청 → index.html
app.get('/{*path}', (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

// ─── 서버 시작 ────────────────────────────────────────────────────────────────
app.listen(port, async () => {
  console.log(`🚀 서버 실행 중: http://localhost:${port}`);
  await initDB();
});
