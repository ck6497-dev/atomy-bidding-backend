// 매월 말 업체에 입력 요청 메일을 자동으로 보낸다. 기본은 꺼져 있고 화면에서 켠다
const SITE = process.env.SITE_URL || 'https://atomy-bidding-backend.onrender.com';
const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const DEFAULTS = { on: false, sendDay: 28, deadlineDay: 5 };

const WHAT = {
  forwarder: { item: '물류비', steps: ['국가별 해상·AIR 금액(부가세 포함)과 B/L 건수를 입력합니다.', '인보이스 파일을 올리고 인보이스 총액을 입력합니다.', '"제출하기"를 누릅니다. 국가별 합계와 인보이스 총액이 일치해야 합니다.'] },
  broker: { item: '관세법인 수수료', steps: ['CO 발행수수료 합계, 수출신고 수수료 합계, 기타 금액(부가세 포함)을 입력합니다.', '거래명세서 파일을 올리고 거래명세서 총액을 입력합니다.', '"제출하기"를 누릅니다. 입력 합계와 거래명세서 총액이 일치해야 합니다.'] },
  warehouse: { item: '물류 운영 위탁 수수료', steps: ['보관·입출고 등 물류 운영 위탁 수수료 총 합계금액(부가세 포함)을 입력합니다.', '거래명세서 파일을 올리고 거래명세서 총액을 입력합니다.', '"제출하기"를 누릅니다. 입력 금액과 거래명세서 총액이 일치해야 합니다.'] }
};

// month: 'YYYY-MM' (입력할 대상 월)
export function reminderMail(name, type, month, deadlineDay) {
  const what = WHAT[type] || WHAT.forwarder;
  const [y, m] = month.split('-').map(Number);
  const due = new Date(Date.UTC(y, m, deadlineDay));
  const dueText = `${due.getUTCFullYear()}년 ${due.getUTCMonth() + 1}월 ${due.getUTCDate()}일(${'일월화수목금토'[due.getUTCDay()]})`;
  return {
    subject: `[애터미] ${y}년 ${m}월 ${what.item} 입력 요청 (기한 ${due.getUTCMonth() + 1}월 ${due.getUTCDate()}일)`,
    html: `<p>${esc(name)} 담당자님, 안녕하세요. 애터미 물류팀입니다.</p>
<p><b>${y}년 ${m}월 ${what.item}</b>를 아래 기한까지 입력해 주세요.</p>
<ul><li><b>입력 기한:</b> ${dueText}까지</li><li><b>대상 월:</b> ${y}년 ${m}월</li><li><b>접속 주소:</b> <a href="${SITE}">${SITE}</a></li></ul>
<p><b>입력 방법</b></p>
<ol><li>받으신 계정으로 로그인하고, 화면의 월이 ${y}년 ${m}월인지 확인합니다.</li>${what.steps.map(s => `<li>${s}</li>`).join('')}</ol>
<p>이미 제출하셨다면 이 메일은 넘기셔도 됩니다. 궁금하신 점은 이 메일로 회신해 주세요. 감사합니다.</p>`
  };
}

const kst = now => new Date(now.getTime() + 9 * 3600 * 1000);
const ymd = d => d.toISOString().slice(0, 10);
const sendDate = (month, day) => `${month}-${String(day).padStart(2, '0')}`;
const addMonth = (month, n) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };

// 지금 보내야 하는 대상 월. 없으면 null
// 보내는 날부터 입력 기한까지가 발송 구간이라, 서버가 그날 쉬고 있었어도 깨어난 뒤에 보낸다
export function dueMonth(setting, now = new Date()) {
  if (!setting?.on) return null;
  const t = kst(now);
  if (t.getUTCHours() < 9) return null; // 아침 9시 이후에만
  const current = ymd(t).slice(0, 7), day = t.getUTCDate();
  const month = day >= setting.sendDay ? current : day <= setting.deadlineDay ? addMonth(current, -1) : null;
  // 켜기 전에 지나간 발송일은 보내지 않는다
  return month && sendDate(month, setting.sendDay) >= setting.since ? month : null;
}

export function nextSendDate(setting, now = new Date()) {
  if (!setting?.on) return null;
  const today = ymd(kst(now));
  const thisMonth = sendDate(today.slice(0, 7), setting.sendDay);
  return thisMonth >= today ? thisMonth : sendDate(addMonth(today.slice(0, 7), 1), setting.sendDay);
}

export const readSetting = async pool => ({ ...DEFAULTS, ...(await pool.query("SELECT value FROM logi_settings WHERE key = 'auto_remind'")).rows[0]?.value });

// 받을 업체: 사용 중이고 로그인 계정이 있으며 그 달을 아직 제출하지 않은 곳
export async function targets(pool, month) {
  return (await pool.query(`SELECT v.id, v.name, v.emails, COALESCE(i.type, 'forwarder') AS type FROM logi_vendors v
    LEFT JOIN logi_vendor_info i ON i.forwarder_id = v.id
    WHERE COALESCE(i.active, TRUE) AND COALESCE(i.type, 'forwarder') <> 'other'
      AND NOT EXISTS (SELECT 1 FROM logi_submissions s WHERE s.forwarder_id = v.id AND s.month = $1 AND s.status = 'submitted')
    ORDER BY v.name`, [month])).rows.filter(v => v.emails?.length);
}

let running = false;
export async function runAutoReminder({ pool, sendMail, now = new Date(), pause = 1100 }) {
  if (running) return [];
  running = true;
  const done = [];
  try {
    const setting = await readSetting(pool);
    const month = dueMonth(setting, now);
    if (!month) return done;
    for (const v of await targets(pool, month)) {
      // 업체마다 그 달에 한 번만. 먼저 자리를 잡아 중복 발송을 막는다
      const claim = await pool.query('INSERT INTO logi_auto_remind (month, forwarder_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING month', [month, v.id]);
      if (!claim.rows.length) continue;
      const mail = reminderMail(v.name, v.type, month, setting.deadlineDay), sent = [];
      for (const email of v.emails) {
        try {
          await sendMail(email, mail.subject, mail.html, setting.by);
          sent.push(email);
        } catch (e) {
          console.error('[물류비 자동 안내]', email, e.text || e.message);
        }
        await new Promise(r => setTimeout(r, pause));
      }
      if (sent.length) {
        await pool.query("INSERT INTO logi_mail_log (month, forwarder_id, receivers, by_email, kind) VALUES ($1,$2,$3,'자동 발송','auto')", [month, v.id, sent.join(', ')]);
        done.push(v.name);
      } else {
        await pool.query('DELETE FROM logi_auto_remind WHERE month = $1 AND forwarder_id = $2', [month, v.id]); // 다음 점검 때 다시
      }
    }
  } finally {
    running = false;
  }
  return done;
}

export function registerReminder(router, { pool, sendMail, need }) {
  const tick = () => runAutoReminder({ pool, sendMail }).catch(e => console.error('[물류비 자동 안내]', e.message));
  setTimeout(tick, 60 * 1000).unref();
  setInterval(tick, 30 * 60 * 1000).unref();

  const view = async () => {
    const setting = await readSetting(pool);
    const next = nextSendDate(setting);
    const month = (next || ymd(kst(new Date()))).slice(0, 7);
    const list = await targets(pool, month);
    return { on: setting.on, sendDay: setting.sendDay, deadlineDay: setting.deadlineDay, by: setting.by || '', next, month, targets: list.map(v => ({ name: v.name, emails: v.emails })), preview: ['forwarder', 'broker', 'warehouse'].map(type => reminderMail('(업체명)', type, month, setting.deadlineDay)) };
  };

  router.get('/auto-remind', need('vendors'), async (req, res) => res.json(await view()));

  router.put('/auto-remind', need('vendors', 'e'), async (req, res) => {
    const day = v => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 28 ? Number(v) : null;
    const sendDay = day(req.body.sendDay), deadlineDay = day(req.body.deadlineDay);
    if (!sendDay || !deadlineDay || deadlineDay >= sendDay) return res.status(400).json({ error: '보내는 날은 1~28일, 입력 기한은 보내는 날보다 앞선 날짜(다음 달)로 정해 주세요.' });
    const before = await readSetting(pool);
    const on = req.body.on === true;
    const value = { on, sendDay, deadlineDay, by: req.user.email, since: on && before.on ? before.since : ymd(kst(new Date())) };
    await pool.query("INSERT INTO logi_settings VALUES ('auto_remind', $1) ON CONFLICT (key) DO UPDATE SET value = $1", [JSON.stringify(value)]);
    res.json(await view());
    setTimeout(tick, 2000).unref(); // 오늘이 보내는 날이면 바로
  });

  router.post('/auto-remind/test', need('vendors', 'e'), async (req, res) => {
    const { preview } = await view();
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

  // 업체에 나간 메일 기록 (최근 300건)
  router.get('/mail-log', need('vendors'), async (req, res) => {
    res.json((await pool.query(`SELECT l.at, l.kind, l.month, l.receivers, l.by_email, v.name FROM logi_mail_log l
      LEFT JOIN logi_vendors v ON v.id = l.forwarder_id ORDER BY l.at DESC LIMIT 300`)).rows);
  });
}
