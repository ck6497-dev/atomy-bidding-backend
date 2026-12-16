// 내 확인 목록, 확인 현황과 세금계산서 요청 메일
import { logiGet, logiSend, logiDownload, esc, won, monthLabel } from '../../logiApi.js';
import { sendEmailApi } from '../../store.js';
import { showModal, closeModal } from '../../components/Modal.js';
import { showToast } from '../../components/Toast.js';
import { run } from './index.js';

const KIND = { sea: '해상', air: 'AIR' };
const STATE = { ok: '확인함', wait: '확인 대기', problem: '문제 있음' };
const monthInput = (month, max) => `<input type="month" class="form-input logi-month" value="${month}" max="${max}" aria-label="월 선택">`;

export async function renderChecks(container, me) {
  const meta = await logiGet('/meta');
  let month = meta.lastMonth, data, selected = 0;
  const load = async () => { data = await logiGet(`/checks/${month}`); render(); };

  function render() {
    selected = Math.min(selected, Math.max(data.items.length - 1, 0));
    const item = data.items[selected];
    const waiting = data.items.filter(i => i.state !== 'ok').length;
    const amount = c => (item.kind === 'sea' ? c.sea_cost : c.air_cost);
    const bl = c => (item.kind === 'sea' ? c.sea_bl : c.air_bl);
    container.innerHTML = `
      <div class="page-header"><h2>✅ 내 확인 목록</h2>${monthInput(month, meta.lastMonth)}</div>
      <p class="logi-note">${data.registered ? `내 담당 국가: ${data.countries.map(esc).join(', ') || '없음'} · 확인 대기 ${waiting}건` : '팀원·담당 국가에 내 이메일이 등록되어 있지 않아 확인할 항목이 없습니다.'}</p>
      <div class="logi-split">
        <div class="card logi-card">
          <h3>확인할 항목</h3>
          ${data.items.map((i, n) => `<button class="logi-item ${n === selected ? 'active' : ''}" data-n="${n}">
            <b>${esc(i.vendor)}</b><span class="${i.state === 'ok' ? 'logi-ok' : i.state === 'problem' ? 'logi-error' : ''}">${STATE[i.state]}</span>
            <small>${KIND[i.kind]} · ${i.countries.map(c => esc(c.country)).join(', ')}</small></button>`).join('') || '<p class="logi-note">확인할 항목이 없습니다. 업체가 제출하면 생깁니다.</p>'}
        </div>
        ${item ? `<div class="card logi-card">
          <h3>${esc(item.vendor)} · ${KIND[item.kind]}</h3>
          <p class="logi-note">${monthLabel(month)} · 제출 ${new Date(item.submittedAt).toLocaleString('ko-KR')}</p>
          <table class="data-table logi-table">
            <thead><tr><th>국가</th><th>${KIND[item.kind]} 비용(원)</th><th>${KIND[item.kind]} B/L</th></tr></thead>
            <tbody>${item.countries.map(c => `<tr><td>${esc(c.country)}</td><td class="logi-right">${won(amount(c))}</td><td class="logi-right">${won(bl(c))}</td></tr>`).join('')}</tbody>
          </table>
          <p class="logi-note">이 업체 전체 합계 ${won(item.total)}원 · 인보이스 총액 ${won(item.invoice)}원 ${Math.abs(item.invoice - item.total) <= meta.tolerance ? '<span class="logi-ok">일치</span>' : '<span class="logi-error">차이 있음</span>'}</p>
          <ul class="logi-files">${item.files.map(f => `<li><button class="logi-link" data-open="${f.id}" data-name="${esc(f.filename)}">📎 ${esc(f.filename)}</button></li>`).join('')}</ul>
          ${item.kind === 'air' ? item.reasons.map(a => `<label class="form-label">${esc(a.country)} AIR 사유 (필수)</label><input class="form-input logi-wide" data-reason="${esc(a.country)}" value="${esc(a.reason)}">`).join('') : ''}
          ${item.memo ? `<p class="logi-error">메모: ${esc(item.memo)}</p>` : ''}
          <p class="logi-note">인보이스나 세금계산서 메일을 승인한 뒤, 금액이 맞으면 아래 버튼을 눌러 주세요.</p>
          <div class="logi-actions">
            <button class="btn btn-primary" data-state="ok">확인했습니다</button>
            <button class="btn btn-danger" data-state="problem">문제 있음</button>
            ${item.state !== 'wait' ? '<button class="btn btn-secondary" data-state="wait">확인 취소</button>' : ''}
          </div>
        </div>` : ''}
      </div>`;

    container.querySelector('.logi-month').addEventListener('change', e => { month = e.target.value || meta.lastMonth; run(load); });
    container.querySelectorAll('[data-n]').forEach(b => b.addEventListener('click', () => { selected = Number(b.dataset.n); render(); }));
    container.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => run(() => logiDownload(`/files/${b.dataset.open}`, b.dataset.name))));
    container.querySelectorAll('[data-state]').forEach(b => b.addEventListener('click', async () => {
      const state = b.dataset.state;
      const memo = state === 'problem' ? prompt('어떤 문제인지 적어 주세요.') : '';
      if (state === 'problem' && !memo?.trim()) return;
      const reasons = Object.fromEntries([...container.querySelectorAll('[data-reason]')].map(i => [i.dataset.reason, i.value]));
      if (await run(() => logiSend('POST', `/checks/${month}`, { forwarderId: item.forwarderId, kind: item.kind, state, memo, reasons }), '저장했습니다.')) await run(load);
    }));
  }
  await run(load);
}

export async function renderConfirm(container, me) {
  const meta = await logiGet('/meta');
  let month = meta.lastMonth, data, onlyMine = false;
  const load = async () => { data = await logiGet(`/confirm/${month}`); render(); };

  const fill = (text, v) => text
    .replaceAll('{업체명}', v.name).replaceAll('{월}', monthLabel(month))
    .replaceAll('{해상금액}', won(v.seaTotal)).replaceAll('{항공금액}', won(v.airTotal));

  function render() {
    const list = data.vendors.filter(v => v.submitted && (!onlyMine || v.items.some(i => i.memberId === data.myId && i.state !== 'ok')));
    const submitted = data.vendors.filter(v => v.submitted);
    const air = submitted.flatMap(v => v.air.map(a => ({ vendor: v.name, ...a })));
    const groups = [['forwarder', '포워더'], ['broker', '관세사'], ['other', '기타 거래처']];
    const taxBox = (v, kind, label) => `<label><input type="checkbox" data-tax="${kind}" data-id="${esc(v.id)}" ${v.tax.includes(kind) ? 'checked' : ''} ${data.canEdit ? '' : 'disabled'}> ${label}</label>`;
    container.innerHTML = `
      <div class="page-header"><h2>🔎 확인 현황</h2>
        <div class="logi-actions">${monthInput(month, meta.lastMonth)}
          <button class="btn btn-sm ${onlyMine ? 'btn-primary' : 'btn-secondary'}" id="logi-mine">내 확인 대기만 보기</button>
          ${data.canEdit ? '<button class="btn btn-sm btn-secondary" id="logi-template-edit">메일 문구</button>' : ''}
        </div></div>
      ${data.unassigned.length ? `<div class="card logi-card logi-error">⚠️ 담당자 미지정 국가: ${data.unassigned.map(esc).join(', ')} — 팀원·담당 국가에서 지정해 주세요.</div>` : ''}
      <div class="stats-grid">
        ${[['확인완료 업체', `${submitted.filter(v => v.done).length} / ${submitted.length}`], ['미확인 항목', submitted.reduce((t, v) => t + v.pending, 0)],
           ['AIR 사유 필요', air.filter(a => !a.reason).length], ['메일 발송', submitted.filter(v => v.mails.length).length]]
          .map(([l, v]) => `<div class="stat-card"><div class="label">${l}</div><div class="value">${v}</div></div>`).join('')}
      </div>
      ${groups.map(([type, label]) => {
        const rows = list.filter(v => v.type === type);
        if (!rows.length) return '';
        return `<div class="card logi-card"><h3>${label}</h3><div class="logi-scroll"><table class="data-table logi-table">
          <thead><tr><th>업체</th><th>담당자별 확인</th><th>확인완료</th><th>세금계산서 요청 메일</th><th>계산서 처리</th></tr></thead>
          <tbody>${rows.map(v => `<tr>
            <th scope="row">${esc(v.name)}</th>
            <td>${v.items.map(i => `<span class="logi-chip ${i.state}" title="${esc(i.memo)}">${esc(i.member)} ${KIND[i.kind]} ${STATE[i.state]}</span>`).join('') || '<small>담당자 없음</small>'}</td>
            <td><span class="badge ${v.done ? 'badge-active' : 'badge-preparing'}">${v.done ? '확인완료' : `대기 ${v.pending}`}</span></td>
            <td>${data.canEdit ? `<button class="btn btn-sm ${v.done ? 'btn-primary' : 'btn-secondary'}" data-mail="${esc(v.id)}" ${v.done && v.taxEmails.length ? '' : 'disabled'}>${v.mails.length ? '다시 보내기' : '메일 보내기'}</button>` : ''}
              <small class="logi-sub">${!v.taxEmails.length ? '수신 이메일 없음' : v.mails.length ? `발송 ${new Date(v.mails.at(-1).at).toLocaleString('ko-KR')}` : v.done ? '' : '확인완료 후 가능'}</small></td>
            <td>${taxBox(v, 'sea', type === 'broker' ? '관세' : '해상')} ${v.airTotal > 0 ? taxBox(v, 'air', '항공') : ''}</td>
          </tr>`).join('')}</tbody></table></div></div>`;
      }).join('') || '<div class="card logi-card">제출한 업체가 없습니다.</div>'}
      <div class="card logi-card"><h3>AIR 사유 (결재용)</h3>
        <table class="data-table logi-table"><thead><tr><th>업체</th><th>국가</th><th>금액(원)</th><th>사유</th></tr></thead>
        <tbody>${air.map(a => `<tr><td>${esc(a.vendor)}</td><td>${esc(a.country)}</td><td class="logi-right">${won(a.amount)}</td><td class="${a.reason ? '' : 'logi-error'}">${esc(a.reason) || '사유 입력 전'}</td></tr>`).join('') || '<tr><td colspan="4">AIR 발생이 없습니다.</td></tr>'}</tbody></table>
      </div>`;

    container.querySelector('.logi-month').addEventListener('change', e => { month = e.target.value || meta.lastMonth; run(load); });
    container.querySelector('#logi-mine').addEventListener('click', () => { onlyMine = !onlyMine; render(); });
    container.querySelector('#logi-template-edit')?.addEventListener('click', editTemplate);
    container.querySelectorAll('[data-tax]').forEach(box => box.addEventListener('change', () =>
      run(() => logiSend('PUT', `/confirm/${month}/tax`, { forwarderId: box.dataset.id, kind: box.dataset.tax, done: box.checked }), '저장했습니다.')));
    container.querySelectorAll('[data-mail]').forEach(b => b.addEventListener('click', () => mail(data.vendors.find(v => v.id === b.dataset.mail))));
  }

  function mail(v) {
    const subject = fill(data.template.subject, v), text = fill(data.template.body, v);
    const body = showModal({
      title: '세금계산서 요청 메일 미리보기',
      content: `${v.mails.length ? '<p class="logi-error">이미 발송했습니다. 다시 보내시겠어요?</p>' : ''}
        <p><b>받는 사람</b> ${v.taxEmails.map(esc).join(', ')}</p><p><b>제목</b> ${esc(subject)}</p>
        <div class="logi-preview">${esc(text)}</div>
        <div class="modal-footer"><button class="btn btn-primary" id="logi-send">보내기</button></div>`
    });
    body.querySelector('#logi-send').addEventListener('click', async e => {
      e.target.disabled = true;
      const receivers = v.taxEmails.join(', ');
      const sent = await run(async () => {
        await sendEmailApi(receivers, subject, `<div style="white-space:pre-wrap">${esc(text)}</div>`, true);
        await logiSend('POST', `/confirm/${month}/mail-sent`, { forwarderId: v.id, receivers });
      }, '메일을 보냈습니다.');
      if (sent) { closeModal(); await run(load); } else e.target.disabled = false;
    });
  }

  function editTemplate() {
    const body = showModal({
      title: '세금계산서 요청 메일 문구',
      content: `<p class="logi-note">{업체명} {월} {해상금액} {항공금액} 은 자동으로 채워집니다.</p>
        <label class="form-label">제목</label><input class="form-input logi-wide" id="logi-subject" value="${esc(data.template.subject)}">
        <label class="form-label">본문</label><textarea class="form-input logi-wide" id="logi-body" rows="10">${esc(data.template.body)}</textarea>
        <div class="modal-footer"><button class="btn btn-primary" id="logi-save-template">저장</button></div>`
    });
    body.querySelector('#logi-save-template').addEventListener('click', async () => {
      if (await run(() => logiSend('PUT', '/settings/mail', { subject: body.querySelector('#logi-subject').value, body: body.querySelector('#logi-body').value }))) {
        showToast('저장했습니다.'); closeModal(); await run(load);
      }
    });
  }
  await run(load);
}
