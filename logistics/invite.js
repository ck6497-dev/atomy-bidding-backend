// 업체 안내 메일(공지 + 접속 계정). 임시 비밀번호는 서버가 만들어 그 주소에만 보낸다 (화면·기록에 남기지 않는다)
import { syncVendorAccounts, resetVendorPassword, VENDOR_ROLE } from './vendors.js';

const SITE = process.env.SITE_URL || 'https://atomy-bidding-backend.onrender.com';
const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const brokerNotice = name => ({
  subject: '[애터미] 월 수수료 제출 방식 변경 안내 (이메일 → 전용 사이트)',
  html: `<p>${esc(name)} 담당자님, 안녕하세요. 애터미 물류팀입니다.<br>항상 협조해 주셔서 감사합니다.</p>
<p>그동안 이메일로 보내 주시던 <b>월 CO 발행수수료·수출신고 수수료 등의 거래명세서</b>를 2026년 12월분부터 전용 사이트에서 받고자 합니다.<br>
매월 마감 후 <b>가능한 한 빨리</b> 제출 부탁드립니다. 접속 계정은 별도 메일로 보내드립니다.</p>
<p><b>사용 방법</b></p>
<ol>
<li><b>로그인:</b> <a href="${SITE}">${SITE}</a> 에 접속합니다. 처음 로그인하시면 비밀번호를 새로 정해 주세요(6자리 이상).</li>
<li><b>월 확인:</b> 물류비 입력 화면에서 제출할 월을 확인합니다.</li>
<li><b>금액:</b> <b>CO 발행수수료 합계</b>와 <b>수출신고 수수료 합계</b>, 그 밖의 <b>기타 금액</b>(부가세 포함, 원)을 입력합니다. 해당 없는 칸은 비워 두세요.</li>
<li><b>거래명세서:</b> 파일(PDF, 엑셀, JPG, PNG, 20MB 이하)을 올리고 거래명세서 총액을 입력합니다. 세금계산서가 아닌 <b>거래명세서</b>입니다.</li>
<li><b>제출:</b> <b>거래명세서 총액은 입력한 금액을 모두 더한 합계와 반드시 일치해야 합니다.</b> 일치하지 않으면 "제출하기" 버튼이 눌리지 않고, 화면에 차이 금액이 표시됩니다. 작성 중에는 "임시 저장"을 쓰실 수 있습니다.</li>
</ol>
<p><b>진행 절차:</b> 사이트에 입력·제출 → 애터미 해외물류팀 담당자가 확인(컨펌) → 확인이 끝나면 세금계산서 발행 요청 메일을 보내드립니다.<br>앞으로 마감 메일은 따로 보내 주지 않으셔도 됩니다.</p>
<p>제출 후 고칠 내용이 있으면 화면의 "잠금 해제 요청"을 눌러 주세요.<br>입력하신 내용은 귀사와 애터미 담당자만 볼 수 있습니다.</p>
<p>궁금하신 점은 이 메일로 회신해 주세요. 감사합니다.</p>`
});

const warehouseNotice = name => ({
  subject: '[애터미] 월 물류 운영 위탁 수수료 제출 방식 변경 안내 (이메일 → 전용 사이트)',
  html: `<p>${esc(name)} 담당자님, 안녕하세요. 애터미 물류팀입니다.<br>항상 협조해 주셔서 감사합니다.</p>
<p><b>월 보관·입출고 등 물류 운영 위탁 수수료</b>를 2026년 12월분부터 전용 사이트에서 받고자 합니다.<br>
매월 마감 후 <b>가능한 한 빨리</b> 제출 부탁드립니다. 접속 계정은 별도 메일로 보내드립니다.</p>
<p><b>사용 방법</b></p>
<ol>
<li><b>로그인:</b> <a href="${SITE}">${SITE}</a> 에 접속합니다. 처음 로그인하시면 비밀번호를 새로 정해 주세요(6자리 이상).</li>
<li><b>월 확인:</b> 물류비 입력 화면에서 제출할 월을 확인합니다.</li>
<li><b>금액:</b> 보관·입출고 등 물류 운영 위탁 수수료 <b>총 합계금액(부가세 포함, 원)</b>을 입력합니다.</li>
<li><b>거래명세서:</b> 거래명세서 파일(PDF, 엑셀, JPG, PNG, 20MB 이하)을 올리고 거래명세서 총액을 입력합니다.</li>
<li><b>제출:</b> <b>입력한 금액과 거래명세서 총액이 일치해야</b> "제출하기" 버튼이 눌립니다.</li>
</ol>
<p><b>진행 절차:</b> 사이트에 입력·제출 → 애터미 해외물류팀 담당자가 확인(컨펌) → 확인이 끝나면 세금계산서 발행 요청 메일을 보내드립니다.<br>앞으로 마감 메일은 따로 보내 주지 않으셔도 됩니다.</p>
<p>제출 후 고칠 내용이 있으면 화면의 "잠금 해제 요청"을 눌러 주세요.<br>입력하신 내용은 귀사와 애터미 담당자만 볼 수 있습니다.</p>
<p>궁금하신 점은 이 메일로 회신해 주세요. 감사합니다.</p>`
});

export const noticeMail = (name, type) => type === 'broker' ? brokerNotice(name) : type === 'warehouse' ? warehouseNotice(name) : ({
  subject: '[애터미] 월 물류비 제출 방식 변경 안내 (이메일 → 전용 사이트)',
  html: `<p>${esc(name)} 담당자님, 안녕하세요. 애터미 물류팀입니다.<br>항상 협조해 주셔서 감사합니다.</p>
<p>그동안 이메일로 보내 주시던 <b>월 물류비 인보이스와 국가별 금액</b>을 2026년 12월분부터 전용 사이트에서 받고자 합니다.<br>
매월 마감 후 <b>가능한 한 빨리</b> 제출 부탁드립니다. 접속 계정은 별도 메일로 보내드립니다.</p>
<p><b>사용 방법</b></p>
<ol>
<li><b>로그인:</b> <a href="${SITE}">${SITE}</a> 에 접속합니다. 처음 로그인하시면 비밀번호를 새로 정해 주세요(6자리 이상).</li>
<li><b>월 확인:</b> 물류비 입력 화면에서 제출할 월을 확인합니다.</li>
<li><b>국가별 금액:</b> 해상·AIR 비용(부가세 포함, 원)과 B/L 건수를 입력합니다. 해당 없는 국가는 비워 두세요.
<ul>
<li><b>국가:</b> 담당 국가는 미리 표에 나와 있습니다. 없는 국가는 "+ 국가 추가"로 먼저 추가해 주세요. 국가명은 붙여넣을 수 없습니다.</li>
<li><b>직접 입력:</b> 표의 칸에 숫자를 입력합니다.</li>
<li><b>붙여넣기:</b> 국가를 모두 추가한 뒤, 엑셀에서 금액과 B/L 건수 숫자만 복사해 붙여넣습니다. 엑셀의 국가 순서를 화면의 표와 똑같이 맞춰 주세요.</li>
<li><b>엑셀 양식:</b> 양식을 내려받아 작성한 뒤 올립니다. 국가를 새로 적을 때는 "+ 국가 추가" 목록의 이름 그대로 적어 주세요.</li>
</ul></li>
<li><b>인보이스:</b> 파일(PDF, 엑셀, JPG, PNG, 20MB 이하)을 올리고 인보이스 총액을 입력합니다. 세금계산서가 아닌 <b>인보이스</b>입니다.</li>
<li><b>제출:</b> <b>인보이스 총액은 국가별 해상·AIR 금액을 모두 더한 합계와 반드시 일치해야 합니다.</b> 일치하지 않으면 "제출하기" 버튼이 눌리지 않고, 화면에 차이 금액이 표시됩니다. 작성 중에는 "임시 저장"을 쓰실 수 있습니다.</li>
</ol>
<p><b>진행 절차:</b> 사이트에 입력·제출 → 애터미 해외물류팀 담당자가 확인(컨펌) → 확인이 끝나면 세금계산서 발행 요청 메일을 보내드립니다.<br>앞으로 마감 메일은 따로 보내 주지 않으셔도 됩니다.</p>
<p>제출 후 고칠 내용이 있으면 화면의 "잠금 해제 요청"을 눌러 주세요.<br>입력하신 내용은 귀사와 애터미 담당자만 볼 수 있습니다.</p>
<p>궁금하신 점은 이 메일로 회신해 주세요. 감사합니다.</p>`
});

export const accountMail = (name, email, password) => ({
  subject: '[애터미] 월 물류비 사이트 접속 계정 안내',
  html: `<p>${esc(name)} 담당자님, 안녕하세요.</p>
<ul>
<li><b>사이트:</b> <a href="${SITE}">${SITE}</a></li>
<li><b>아이디:</b> ${esc(email)}</li>
<li><b>비밀번호:</b> ${password ? `${esc(password)} (임시)` : '기존에 사용하시던 비밀번호를 그대로 사용해 주세요'}</li>
</ul>
<p>${password ? '처음 로그인하신 뒤 비밀번호를 바꿔 주세요. ' : ''}이 메일은 다른 분께 전달하지 말아 주세요.<br>감사합니다.</p>`
});

// 업체 하나에 공지(notice)·계정 안내(account)를 골라 보낸다. 로그인 계정이 없으면 세금계산서 수신 이메일(직원 계정 제외)로 보낸다.
// 계정은 계정 안내를 보낼 때만 만들거나 바꾼다
export async function inviteVendor({ pool, sendMail, vendorId, notice, account, sender, pause = 1100 }) {
  const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
  if (!notice && !account) fail('보낼 메일을 골라 주세요.');
  const client = await pool.connect();
  let name, type, accounts = [];
  try {
    await client.query('BEGIN');
    const v = (await client.query('SELECT v.name, v.emails, i.type, i.tax_emails, i.active FROM logi_vendors v LEFT JOIN logi_vendor_info i ON i.forwarder_id = v.id WHERE v.id = $1', [vendorId])).rows[0];
    if (!v) fail('업체가 없습니다.');
    if (v.active === false || v.type === 'other') fail('중지했거나 로그인하지 않는 업체입니다.');
    name = v.name;
    type = v.type;
    let logins = v.emails;
    if (!logins.length) {
      const staff = (await client.query('SELECT LOWER(TRIM(email)) AS email FROM users WHERE role NOT IN ($1, $2)', [VENDOR_ROLE, 'forwarder'])).rows.map(r => r.email);
      logins = (v.tax_emails || []).filter(e => !staff.includes(e));
      if (!logins.length) fail('보낼 수 있는 이메일이 없습니다. 로그인 계정에 업체 주소를 넣어 주세요.');
      if (account) await client.query(`INSERT INTO logi_history (month, forwarder_id, action, by_email, note) VALUES ('0000-00',$1,'vendor_email',$2,$3)`,
        [vendorId, sender, `로그인: (없음) → ${logins.join(', ')}`]);
    }
    if (account) await syncVendorAccounts(client, vendorId, logins);
    else accounts = logins.map(email => ({ email }));
    for (const email of account ? logins : []) {
      // 아직 첫 로그인 전인 계정만 임시 비밀번호를 새로 만든다. 이미 쓰는 비밀번호는 건드리지 않는다
      const user = (await client.query('SELECT is_first_login FROM users WHERE LOWER(TRIM(email)) = $1', [email])).rows[0];
      accounts.push({ email, password: user?.is_first_login ? (await resetVendorPassword(client, email)).password : null });
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  const sent = [], failed = [];
  const wait = () => new Promise(r => setTimeout(r, pause)); // 메일 서비스의 초당 발송 제한
  for (const { email, password } of accounts) {
    try {
      for (const mail of [...(notice ? [noticeMail(name, type)] : []), ...(account ? [accountMail(name, email, password)] : [])]) {
        await sendMail(email, mail.subject, mail.html, sender);
        await wait();
      }
      sent.push(email);
    } catch (e) {
      console.error('[물류비 안내 메일]', email, e.text || e.message);
      failed.push(email);
    }
  }
  for (const kind of sent.length ? [notice && 'notice', account && 'invite'].filter(Boolean) : []) {
    await pool.query("INSERT INTO logi_mail_log (month, forwarder_id, receivers, by_email, kind) VALUES ('0000-00',$1,$2,$3,$4)", [vendorId, sent.join(', '), sender, kind]);
  }
  return { sent, failed };
}
