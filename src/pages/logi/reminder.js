// 월말 입력 요청 메일: 자동 발송 설정과 발송 기록 (물류비 업체 관리 화면 위쪽)
import { logiGet, logiSend, esc, monthLabel } from '../../logiApi.js';
import { showModal } from '../../components/Modal.js';
import { showToast } from '../../components/Toast.js';
import { run } from './index.js';

const KIND = { check: '담당자 확인 요청', auto: '월말 입력 요청', remind: '미제출 알림', notice: '공지', invite: '계정 안내', tax: '세금계산서 요청' };

// 월 중순 전이면 지난달, 그 뒤면 이번 달
const defaultMonth = () => {
  const t = new Date(Date.now() + 9 * 3600 * 1000);
  if (t.getUTCDate() < 15) t.setUTCMonth(t.getUTCMonth() - 1, 1);
  return t.toISOString().slice(0, 7);
};

export async function mountReminder(box, canEdit) {
  let data;
  if (!await run(async () => { data = await logiGet('/auto-remind'); })) return;
  const off = canEdit ? '' : 'disabled';
  const days = selected => Array.from({ length: 11 }, (_, i) => `<option value="${i}" ${selected === i ? 'selected' : ''}>${i}일</option>`).join('');
  const dayText = date => `${date} (${'일월화수목금토'[new Date(`${date}T00:00:00Z`).getUTCDay()]})`;
  const render = () => {
    box.innerHTML = `<section class="logi-card">
      <div class="logi-card-head"><h3>월말 입력 요청 메일 (자동)</h3><span class="logi-pill ${data.on ? 'green' : ''}">${data.on ? '켜짐' : '꺼짐'}</span></div>
      <div class="logi-actions" style="align-items:center">
        <label><input type="checkbox" id="r-on" ${data.on ? 'checked' : ''} ${off}> 자동 발송</label>
        <label>매월 마지막 영업일의 <select class="form-select logi-auto" id="r-before" ${off}>${days(data.before)}</select> 앞 영업일, 오전 9시 이후</label>
        <span>입력 기한: 월 마감 후 가능한 한 빨리</span>
        ${canEdit ? '<button class="btn btn-primary" id="r-save">저장</button><button class="btn btn-secondary" id="r-test">내 주소로 시험 발송</button>' : ''}
        <button class="btn btn-secondary" id="r-log">발송 기록 보기</button>
      </div>
      ${canEdit ? `<div class="logi-actions" style="align-items:center;margin-top:8px"><label>대상 월 <input type="month" class="form-input logi-auto" id="r-month" value="${defaultMonth()}"></label><button class="btn btn-secondary" id="r-now">이 달 요청 메일 지금 보내기</button></div>` : ''}
      <p class="logi-note">${data.on ? `다음 발송 예정: <b>${dayText(data.next)}</b> (${monthLabel(data.month)}분)` : '자동 발송이 꺼져 있습니다.'} · 그 달을 이미 제출한 업체와 로그인 계정이 없는 업체에는 보내지 않습니다.</p>
      <details><summary>앞으로 보내는 날</summary><div class="logi-sub">${data.upcoming.map(dayText).join('<br>')}</div><div class="logi-sub">주말과 공휴일은 건너뜁니다. 회사 휴무일은 반영되지 않습니다.</div></details>
      <details><summary>받는 업체 ${data.targets.length}곳</summary>${data.targets.map(t => `<div class="logi-sub"><b>${esc(t.name)}</b> ${t.emails.map(esc).join(', ')}</div>`).join('')}</details>
      ${data.excluded.length ? `<details open><summary>받지 않는 업체 ${data.excluded.length}곳</summary>${data.excluded.map(t => `<div class="logi-sub"><b>${esc(t.name)}</b> ${t.reason}</div>`).join('')}</details>` : ''}
      <details><summary>메일 내용 보기</summary>${data.preview.map(m => `<p><b>제목: ${esc(m.subject)}</b></p><div class="logi-preview" style="white-space:normal">${m.html}</div>`).join('')}</details>
    </section>`;
    bind();
  };
  const values = () => ({ on: box.querySelector('#r-on').checked, before: Number(box.querySelector('#r-before').value) });
  const bind = () => {
    box.querySelector('#r-save')?.addEventListener('click', async () => {
      const next = values();
      if (next.on && !confirm(`매월 마지막 영업일의 ${next.before}영업일 앞에 업체에 메일이 자동으로 나갑니다. 오늘이 그날이면 곧바로 나갑니다. 저장할까요?`)) return;
      if (await run(async () => { data = await logiSend('PUT', '/auto-remind', next); }, '저장했습니다.')) render();
    });
    box.querySelector('#r-test')?.addEventListener('click', async e => {
      e.target.disabled = true;
      let result;
      if (await run(async () => { result = await logiSend('POST', '/auto-remind/test', {}); })) showToast(esc(result.message), 'success');
      e.target.disabled = false;
    });
    box.querySelector('#r-now')?.addEventListener('click', async e => {
      const month = box.querySelector('#r-month').value;
      if (!month) return showToast('보낼 월을 골라 주세요.', 'warning');
      if (!confirm(`${monthLabel(month)} 입력 요청 메일을 지금 업체에 보낼까요?\n아직 제출하지 않았고 로그인 계정이 있는 업체에 나갑니다. 보낸 뒤 팀원 전체에게 결과 메일이 갑니다.`)) return;
      e.target.disabled = true;
      showToast('보내는 중입니다. 창을 닫지 마세요.');
      let result;
      if (await run(async () => { result = await logiSend('POST', '/auto-remind/send', { month }); })) showToast(esc(result.message), 'success');
      e.target.disabled = false;
    });
    box.querySelector('#r-log').addEventListener('click', async () => {
      let log;
      if (!await run(async () => { log = await logiGet('/mail-log'); })) return;
      showModal({
        title: '보낸 메일 기록',
        content: `<div style="max-height:60vh;overflow:auto"><table class="logi-table"><thead><tr><th>보낸 때</th><th>종류</th><th>대상 월</th><th>업체</th><th>받는 사람</th><th>보낸 사람</th></tr></thead><tbody>
          ${log.map(l => `<tr><td>${new Date(l.at).toLocaleString('ko-KR')}</td><td>${KIND[l.kind] || esc(l.kind)}</td><td>${l.month === '0000-00' ? '-' : l.month}</td><td>${esc(l.name || '-')}</td><td>${esc(l.receivers)}</td><td>${esc(l.by_email)}</td></tr>`).join('') || '<tr><td colspan="6">보낸 메일이 없습니다.</td></tr>'}</tbody></table></div>`
      });
    });
  };
  render();
}
