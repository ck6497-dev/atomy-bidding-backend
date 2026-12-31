import { isWorkday } from './holidays.js';
import { esc, wrap, p, section, table, steps, link, footer, flow } from './mailStyle.js';

// 매월 말 업체에 입력 요청 메일을 자동으로 보낸다. 기본은 꺼져 있고 화면에서 켠다
const SITE = process.env.SITE_URL || 'https://atomy-bidding-backend.onrender.com';
// before: 그 달의 마지막 영업일에서 몇 영업일 앞에 보낼지
export const DEFAULTS = { on: false, before: 5 };

const WHAT = {
  forwarder: { item: '물류비', steps: ['국가별 해상·AIR 금액(부가세 포함)과 B/L 건수를 입력합니다.', '인보이스 파일을 올리고 인보이스 총액을 입력합니다.', '"제출하기"를 누릅니다. 국가별 합계와 인보이스 총액이 일치해야 합니다.'] },
  broker: { item: '관세법인 수수료', steps: ['CO 발행수수료 합계, 수출신고 수수료 합계, 기타 금액(부가세 포함)을 입력합니다.', '거래명세서 파일을 올리고 거래명세서 총액을 입력합니다.', '"제출하기"를 누릅니다. 입력 합계와 거래명세서 총액이 일치해야 합니다.'] },
  warehouse: { item: '물류 운영 위탁 수수료', steps: ['보관·입출고 등 물류 운영 위탁 수수료 총 합계금액(부가세 포함)을 입력합니다.', '거래명세서 파일을 올리고 거래명세서 총액을 입력합니다.', '"제출하기"를 누릅니다. 입력 금액과 거래명세서 총액이 일치해야 합니다.'] }
};

// month: 'YYYY-MM' (입력할 대상 월)
// 두 명 이상이 나눠 입력하거나 해상·AIR를 차례로 입력하는 업체를 위한 안내
function shared(type) {
  const doc = type === 'broker' || type === 'warehouse' ? '거래명세서' : '인보이스';
  return section('2명 이상이 입력하거나, 해상·AIR를 순차적으로 입력하는 경우', [
    p('회사당 <b>한 화면을 함께</b> 사용합니다.'),
    steps([
      '<b>먼저 입력하시는 분:</b> 담당 금액 입력 후 <b>"임시 저장"</b>만 눌러 주세요. 총액은 비워 두시고 "제출하기"는 누르지 마세요.',
      `<b>마지막에 입력하시는 분:</b> 화면을 새로 열어 담당 금액 입력 → <b>전체 합계</b>를 ${doc} 총액에 입력 → <b>"제출하기"</b>`
    ]),
    p(`<b>${doc} 업로드</b><br>· 1개인 경우: 한 분만 올려 주세요.<br>· 각자 있는 경우: 각자 본인 것을 올리고, 파일 이름은 서로 다르게 해 주세요.<br>· 다른 분이 올린 파일은 "삭제"나 "교체"를 누르지 마세요.`),
    p('동시에 작업하면 내용이 덮어써질 수 있으니 순서대로 부탁드립니다. 번거로우시면 한 분이 모아서 입력하셔도 됩니다.')
  ].join(''));
}

export function reminderMail(name, type, month, invoiceEmail) {
  const what = WHAT[type] || WHAT.forwarder;
  const [y, m] = month.split('-').map(Number);
  return {
    subject: `[애터미] ${y}년 ${m}월 ${what.item} 입력 요청`,
    html: wrap(
      p(`${esc(name)} 담당자님, 안녕하세요. 애터미 물류팀입니다.`),
      p(`<b>${y}년 ${m}월 ${what.item}</b> 입력을 부탁드립니다.`),
      section('입력 안내', table([['대상 월', `${y}년 ${m}월`], ['입력 기한', '<b>월 마감 후 가능한 한 빨리</b>'], ['접속 주소', link(SITE)]])),
      section('입력 방법', steps([`받으신 계정으로 로그인하고, 화면의 월이 ${y}년 ${m}월인지 확인합니다.`, ...what.steps])),
      p(`${m}월에 <b>진행 건이 없으면</b> 금액은 입력하지 않으셔도 됩니다. 로그인해서 <b>"이번 달 진행 건 없음"</b> 버튼을 누르시거나, 이 메일${invoiceEmail ? ` (${esc(invoiceEmail)})` : ''}로 알려 주세요.`),
      shared(type),
      section('제출 후 수정하실 때', p('화면의 <b>"제출 취소하고 수정하기"</b>를 눌러 직접 고친 뒤 <b>다시 "제출하기"</b>를 눌러 주세요. 별도 요청은 필요 없습니다.<br>버튼이 보이지 않을 때(저희가 이미 확인한 경우)에만 "잠금 해제 요청"을 눌러 주세요.')),
      flow(),
      section('세금계산서 발행 시 부탁드립니다 (확인 완료 후)', table([['발행 방식', '<b>정발행(국세청 자동승인)</b><br>다른 방식은 내부 처리가 많이 늦어집니다.'], ['받을 이메일', `<b>${esc(invoiceEmail || '')}</b>`]])),
      footer('이미 제출하셨다면 이 메일은 넘기셔도 됩니다.<br>궁금하신 점은 이 메일로 회신해 주세요. 감사합니다.')
    )
  };
}

const kst = now => new Date(now.getTime() + 9 * 3600 * 1000);
const ymd = d => d.toISOString().slice(0, 10);
const addMonth = (month, n) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };

export function sendDateOf(month, before) {
  const [y, m] = month.split('-').map(Number);
  const days = [];
  for (let d = new Date(Date.UTC(y, m, 0)).getUTCDate(); d >= 1 && days.length <= before; d--) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    if (isWorkday(date)) days.push(date);
  }
  return days.at(-1);
}

// 지금 보내야 하는 대상 월. 없으면 null
// 다음 보내는 날 전까지가 발송 구간이라, 서버가 그날 쉬고 있었어도 다음 영업일에 보낸다
export function dueMonth(setting, now = new Date()) {
  if (!setting?.on) return null;
  const t = kst(now), today = ymd(t);
  if (t.getUTCHours() < 9 || !isWorkday(today)) return null; // 영업일 아침 9시 이후에만
  const current = today.slice(0, 7);
  const month = today >= sendDateOf(current, setting.before) ? current : addMonth(current, -1);
  // 켜기 전에 지나간 발송일은 보내지 않는다
  return sendDateOf(month, setting.before) >= setting.since ? month : null;
}

export function nextSendDate(setting, now = new Date()) {
  if (!setting?.on) return null;
  const today = ymd(kst(now));
  const thisMonth = sendDateOf(today.slice(0, 7), setting.before);
  return thisMonth >= today ? thisMonth : sendDateOf(addMonth(today.slice(0, 7), 1), setting.before);
}

export const readSetting = async pool => ({ ...DEFAULTS, ...(await pool.query("SELECT value FROM logi_settings WHERE key = 'auto_remind'")).rows[0]?.value });

// 받을 업체: 사용 중이고 로그인 계정이 있으며 그 달을 아직 제출하지 않은 곳
export const targets = async (pool, month) => (await candidates(pool, month)).filter(v => !v.submitted && v.emails?.length);

async function candidates(pool, month) {
  return (await pool.query(`SELECT v.id, v.name, v.emails, COALESCE(i.type, 'forwarder') AS type,
      EXISTS (SELECT 1 FROM logi_submissions s WHERE s.forwarder_id = v.id AND s.month = $1 AND s.status = 'submitted') AS submitted,
      EXISTS (SELECT 1 FROM logi_submissions s WHERE s.forwarder_id = v.id AND s.month = $1 AND s.no_case) AS no_case
    FROM logi_vendors v LEFT JOIN logi_vendor_info i ON i.forwarder_id = v.id
    WHERE COALESCE(i.active, TRUE) AND COALESCE(i.type, 'forwarder') <> 'other'
    ORDER BY v.name`, [month])).rows;
}

// 업체 한 곳의 담당자들에게 보내고 기록한다. 보낸 주소 목록을 돌려준다
async function sendOne({ pool, sendMail, vendor, month, sender, loggedBy, pause }) {
  const mail = reminderMail(vendor.name, vendor.type, month, sender), sent = [];
  for (const email of vendor.emails) {
    try {
      await sendMail(email, mail.subject, mail.html, sender);
      sent.push(email);
    } catch (e) {
      console.error('[물류비 입력 요청]', email, e.text || e.message);
    }
    await new Promise(r => setTimeout(r, pause));
  }
  if (sent.length) await pool.query("INSERT INTO logi_mail_log (month, forwarder_id, receivers, by_email, kind) VALUES ($1,$2,$3,$4,'auto')", [month, vendor.id, sent.join(', '), loggedBy]);
  return sent;
}

// 업체에 보낸 뒤 팀원 전체에게 결과를 한 통으로 알린다
export async function notifyTeam({ pool, sendMail, month, sent, failed = [], sender }) {
  if (!sent.length && !failed.length) return [];
  const emails = (await pool.query("SELECT LOWER(email) AS email FROM logi_members WHERE active AND email IS NOT NULL AND email <> '' ORDER BY id")).rows.map(r => r.email);
  if (!emails.length) return [];
  const [y, m] = month.split('-').map(Number);
  const skipped = (await candidates(pool, month)).filter(v => v.submitted || !v.emails?.length);
  const html = wrap(
    p(`<b>${y}년 ${m}월</b> 물류비 입력 요청 메일 발송 결과입니다.`),
    section(`발송한 업체 ${sent.length}곳`, table(sent.map(v => [esc(v.name), esc(v.emails.join(', '))]))),
    failed.length ? section(`발송 실패 ${failed.length}곳`, table(failed.map(n => [esc(n), '다시 보내 주세요']))) : '',
    skipped.length ? section(`보내지 않은 업체 ${skipped.length}곳`, table(skipped.map(v => [esc(v.name), v.no_case ? '진행 건 없음' : v.submitted ? '이미 제출함' : '로그인 계정 없음']))) : '',
    footer(link(SITE))
  );
  try {
    await sendMail(emails.join(', '), `[Atomy] 물류비 입력 요청 메일 발송 완료: ${y}년 ${m}월`, html, sender);
  } catch (e) {
    console.error('[물류비 발송 결과 메일]', e.text || e.message);
    return [];
  }
  return emails;
}

let running = false;
export async function runAutoReminder({ pool, sendMail, now = new Date(), pause = 1100 }) {
  if (running) return [];
  running = true;
  const done = [], results = [], failed = [];
  try {
    const setting = await readSetting(pool);
    const month = dueMonth(setting, now);
    if (!month) return done;
    for (const v of await targets(pool, month)) {
      // 업체마다 그 달에 한 번만. 먼저 자리를 잡아 중복 발송을 막는다
      const claim = await pool.query('INSERT INTO logi_auto_remind (month, forwarder_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING month', [month, v.id]);
      if (!claim.rows.length) continue;
      const sent = await sendOne({ pool, sendMail, vendor: v, month, sender: setting.by, loggedBy: '자동 발송', pause });
      if (sent.length) { done.push(v.name); results.push({ name: v.name, emails: sent }); }
      else {
        failed.push(v.name);
        await pool.query('DELETE FROM logi_auto_remind WHERE month = $1 AND forwarder_id = $2', [month, v.id]); // 다음 점검 때 다시
      }
    }
    // 실패만 있는 재시도 때는 팀에 거듭 알리지 않는다
    if (results.length) await notifyTeam({ pool, sendMail, month, sent: results, failed, sender: setting.by });
  } finally {
    running = false;
  }
  return done;
}

// 업체가 제출하면 그 업체를 확인할 담당자들에게 한 통으로 알린다 (금액·파일은 메일에 넣지 않는다)
export async function notifyCheckers({ pool, sendMail, vendor, month }) {
  const ids = [...new Set([...vendor.items, ...(vendor.orphans?.length ? await proxies(pool) : [])].map(i => i.memberId ?? i.id).filter(Boolean))];
  if (!ids.length) return [];
  const emails = (await pool.query("SELECT LOWER(email) AS email FROM logi_members WHERE id = ANY($1::int[]) AND active AND email IS NOT NULL ORDER BY proxy DESC, id", [ids])).rows.map(r => r.email);
  if (!emails.length) return [];
  const [y, m] = month.split('-').map(Number), link_ = `${SITE}/#/logi-checks`;
  await sendMail(emails.join(', '), `[물류비 확인 요청] ${vendor.name} ${y}년 ${m}월분 제출`, wrap(
    p('안녕하세요.'),
    section('확인 요청', table([['업체', `<b>${esc(vendor.name)}</b>`], ['대상 월', `${y}년 ${m}월`], ['확인하기', link(link_)]])),
    footer('내 확인 목록에서 금액과 첨부 파일을 보고 "확인했습니다"를 눌러 주세요.')
  ), emails[0]);
  await pool.query("INSERT INTO logi_mail_log (month, forwarder_id, receivers, by_email, kind) VALUES ($1,$2,$3,'자동 발송','check')", [month, vendor.id, emails.join(', ')]);
  return emails;
}

// 업체가 "진행 건 없음"을 누르면 확인 담당자(없으면 국가 담당, 그것도 없으면 대리 확인자)에게 알린다
export async function notifyNoCase({ pool, sendMail, vendor, month }) {
  const q = (text, params) => pool.query(text, params).then(r => r.rows);
  let found = await q('SELECT m.id, m.email FROM logi_vendor_members v JOIN logi_members m ON m.id = v.member_id WHERE v.forwarder_id = $1 AND m.active ORDER BY m.id', [vendor.id]);
  if (!found.length) found = await q(`SELECT DISTINCT m.id, m.email FROM logi_members m JOIN logi_member_countries c ON c.member_id = m.id
    WHERE c.country IN (SELECT country FROM logi_vendor_countries WHERE forwarder_id = $1
      UNION SELECT CASE type WHEN 'broker' THEN '관세사' WHEN 'warehouse' THEN '부산항 물류센터' END FROM logi_vendor_info WHERE forwarder_id = $1) AND m.active AND c.from_month <= $2 AND (c.to_month IS NULL OR c.to_month >= $2) ORDER BY m.id`, [vendor.id, month]);
  if (!found.length) found = await q('SELECT id, email FROM logi_members WHERE proxy AND active ORDER BY id', []);
  const emails = found.map(r => String(r.email || '').toLowerCase()).filter(Boolean);
  if (!emails.length) return [];
  const [y, m] = month.split('-').map(Number);
  await sendMail(emails.join(', '), `[물류비] ${vendor.name} ${y}년 ${m}월 진행 건 없음`, wrap(
    p('안녕하세요.'),
    section('진행 건 없음', table([['업체', `<b>${esc(vendor.name)}</b>`], ['대상 월', `${y}년 ${m}월`]])),
    footer('따로 확인하실 것은 없습니다.')
  ), emails[0]);
  await q("INSERT INTO logi_mail_log (month, forwarder_id, receivers, by_email, kind) VALUES ($1,$2,$3,'자동 발송','check')", [month, vendor.id, emails.join(', ')]);
  return emails;
}

const proxies = async pool => (await pool.query('SELECT id FROM logi_members WHERE proxy AND active')).rows;

export function registerReminder(router, { pool, sendMail, need }) {
  const tick = () => runAutoReminder({ pool, sendMail }).catch(e => console.error('[물류비 자동 안내]', e.message));
  setTimeout(tick, 60 * 1000).unref();
  setInterval(tick, 30 * 60 * 1000).unref();

  const view = async viewer => {
    const setting = await readSetting(pool);
    const next = nextSendDate(setting);
    const month = (next || ymd(kst(new Date()))).slice(0, 7);
    const all = await candidates(pool, month);
    const list = all.filter(v => !v.submitted && v.emails?.length);
    const excluded = all.filter(v => !list.includes(v)).map(v => ({ name: v.name, reason: v.no_case ? '진행 건 없음' : v.submitted ? '이미 제출함' : '로그인 계정 없음' }));
    const thisMonth = ymd(kst(new Date())).slice(0, 7);
    const upcoming = [0, 1, 2, 3, 4, 5, 6].map(n => sendDateOf(addMonth(thisMonth, n), setting.before)).filter(d => d >= ymd(kst(new Date()))).slice(0, 6);
    return { upcoming, excluded, on: setting.on, before: setting.before, by: setting.by || '', next, month, targets: list.map(v => ({ name: v.name, emails: v.emails })), preview: ['forwarder', 'broker', 'warehouse'].map(type => reminderMail('(업체명)', type, month, setting.by || viewer)) };
  };

  router.get('/auto-remind', need('vendors'), async (req, res) => res.json(await view(req.user.email)));

  router.put('/auto-remind', need('vendors', 'e'), async (req, res) => {
    const count = Number(req.body.before);
    if (!Number.isInteger(count) || count < 0 || count > 10) return res.status(400).json({ error: '영업일 수는 0~10으로 정해 주세요.' });
    const previous = await readSetting(pool);
    const on = req.body.on === true;
    const value = { on, before: count, by: req.user.email, since: on && previous.on ? previous.since : ymd(kst(new Date())) };
    await pool.query("INSERT INTO logi_settings VALUES ('auto_remind', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [JSON.stringify(value)]);
    res.json(await view(req.user.email));
    setTimeout(tick, 2000).unref(); // 오늘이 보내는 날이면 바로
  });

  router.post('/auto-remind/test', need('vendors', 'e'), async (req, res) => {
    const { preview } = await view(req.user.email);
    try {
      for (const mail of preview) {
        await sendMail(req.user.email, `[시험] ${mail.subject}`, mail.html, req.user.email);
        await new Promise(r => setTimeout(r, 1100));
      }
    } catch (e) {
      return res.status(502).json({ error: `메일을 보내지 못했습니다. ${e.text || e.message}` });
    }
    res.json({ message: `${req.user.email} 로 시험 메일 3통을 보냈습니다.` });
  });

  // 고른 달의 입력 요청을 지금 보낸다. 그 달을 제출한 업체와 계정 없는 업체는 뺀다
  router.post('/auto-remind/send', need('vendors', 'e'), async (req, res) => {
    const month = String(req.body.month || '');
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: '보낼 월을 골라 주세요.' });
    const done = [], failed = [];
    for (const v of await targets(pool, month)) {
      await pool.query('INSERT INTO logi_auto_remind (month, forwarder_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [month, v.id]);
      const sent = await sendOne({ pool, sendMail, vendor: v, month, sender: req.user.email, loggedBy: req.user.email, pause: 1100 });
      if (sent.length) done.push({ name: v.name, emails: sent });
      else failed.push(v.name);
    }
    const team = await notifyTeam({ pool, sendMail, month, sent: done, failed, sender: req.user.email });
    res.json({ message: `${done.length}곳에 보냈습니다.${failed.length ? ` 실패: ${failed.join(', ')}` : ''}${team.length ? ` 팀원 ${team.length}명에게 결과 메일을 보냈습니다.` : ''}` });
  });

  // 업체에 나간 메일 기록 (최근 300건)
  router.get('/mail-log', need('vendors'), async (req, res) => {
    res.json((await pool.query(`SELECT l.at, l.kind, l.month, l.receivers, l.by_email, v.name FROM logi_mail_log l
      LEFT JOIN logi_vendors v ON v.id = l.forwarder_id ORDER BY l.at DESC LIMIT 300`)).rows);
  });
}
