// 내 확인 목록, 확인 현황과 세금계산서 요청 메일
import { logiGet, logiSend, logiDownload, esc, won, monthLabel } from '../../logiApi.js';
import { sendEmailApi } from '../../store.js';
import { showModal, closeModal } from '../../components/Modal.js';
import { showToast } from '../../components/Toast.js';
import { run } from './index.js';

const KIND = { sea: '해상', air: 'AIR' };
const STATE = { ok: '확인함', wait: '확인 대기', problem: '문제 있음' };
const monthInput = (month, max) => `<input type="month" class="form-input logi-auto logi-month" value="${month}" max="${max}" aria-label="월 선택">`;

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
      <div class="logi-title"><h1>내 확인 목록</h1>${monthInput(month, meta.lastMonth)}
        <span class="logi-note" style="margin:0">${data.registered ? `담당 국가: ${data.countries.map(esc).join(', ') || '없음'} · 확인 대기 ${waiting}건` : '팀원 관리에 내 이메일이 등록되어 있지 않아 확인할 항목이 없습니다.'}</span></div>
      <div class="logi-steps">${['1 업체가 제출하면 알림', '2 내 확인 목록에서 항목 열기', '3 금액과 인보이스 보기', '4 메일에서 승인 후 "확인했습니다"'].map(s => `<span class="step">${s}</span>`).join('<span>→</span>')}</div>
      <div class="logi-split narrow">
        <section class="logi-card">
          <h3>확인할 항목</h3>
          ${data.items.map((i, n) => `<button class="logi-item ${n === selected ? 'active' : ''}" data-n="${n}">
            <b>${esc(i.vendor)}</b><span class="logi-pill ${{ ok: 'green', wait: 'yellow', problem: 'red' }[i.state]}">${STATE[i.state]}</span>
            <small>${KIND[i.kind]} · ${i.countries.map(c => esc(c.country)).join(', ')}</small></button>`).join('') || '<p class="logi-note">확인할 항목이 없습니다. 업체가 제출하면 생깁니다.</p>'}
          <p class="logi-note" style="margin:8px 0 0">내 담당이 아닌 업체와 국가는 이 목록에 나오지 않습니다. AIR가 없는 달에는 AIR 항목이 만들어지지 않습니다.</p>
        </section>
        ${item ? `<section class="logi-card">
          <div class="logi-card-head"><h3>${esc(item.vendor)} · ${KIND[item.kind]}</h3><span class="logi-note" style="margin:0">${monthLabel(month)} · 제출 ${new Date(item.submittedAt).toLocaleString('ko-KR')}</span></div>
          <div class="logi-box">
            <b>내 담당 국가 내역</b>
            <table class="logi-table"><thead><tr><th>국가</th><th class="logi-right">${KIND[item.kind]} 비용(원)</th><th class="logi-right">${KIND[item.kind]} B/L</th></tr></thead>
              <tbody>${item.countries.map(c => `<tr><td>${esc(c.country)}</td><td class="logi-right">${won(amount(c))}</td><td class="logi-right">${won(bl(c))}</td></tr>`).join('')}</tbody></table>
            <div class="logi-line" style="margin-top:8px"><span>이 업체 전체 합계 ${won(item.total)}원</span>
              ${Math.abs(item.invoice - item.total) <= meta.tolerance ? '<span class="logi-pill green">인보이스 총액과 일치</span>' : `<span class="logi-pill red">인보이스 총액 ${won(item.invoice)}원과 차이</span>`}</div>
          </div>
          ${item.files.map(f => `<div class="logi-box logi-line"><b>${esc(f.filename)}</b><button class="btn btn-sm btn-secondary" data-open="${f.id}" data-name="${esc(f.filename)}">열어 보기</button></div>`).join('')}
          ${item.kind === 'air' ? item.reasons.map(a => `<div class="logi-field"><label>${esc(a.country)} · AIR ${won(a.amount)}원 <span class="logi-pill red">사유 필요</span></label><input class="logi-input" data-reason="${esc(a.country)}" value="${esc(a.reason)}" placeholder="사유를 입력해야 확인했습니다 버튼이 켜집니다"></div>`).join('') : ''}
          ${item.memo ? `<p class="logi-error">메모: ${esc(item.memo)}</p>` : ''}
          <div class="logi-box"><b>확인 방법</b><div>1. 업체가 보낸 인보이스 또는 세금계산서 메일을 연 뒤 승인 버튼을 누릅니다.</div><div>2. 위 금액이 인보이스와 맞는지 봅니다.</div><div>3. 아래 "확인했습니다"를 누릅니다. 누른 사람과 시각이 기록됩니다.</div></div>
          <div class="logi-actions">
            <button class="btn btn-primary" data-state="ok">확인했습니다</button>
            <button class="btn btn-secondary" id="logi-later">나중에 하기</button>
            <button class="btn btn-danger" data-state="problem">문제 있음</button>
            ${item.state !== 'wait' ? '<button class="logi-textbtn" data-state="wait">확인 취소</button>' : ''}
          </div>
          <p class="logi-note" style="margin:8px 0 0">금액이 다르면 "문제 있음"으로 내용을 적어 남겨 주세요.</p>
        </section>` : ''}
      </div>`;

    container.querySelector('.logi-month').addEventListener('change', e => { month = e.target.value || meta.lastMonth; run(load); });
    container.querySelector('#logi-later')?.addEventListener('click', () => { selected = (selected + 1) % data.items.length; render(); });
    const reasonInputs = [...container.querySelectorAll('[data-reason]')];
    const gate = () => { const ok = container.querySelector('[data-state="ok"]'); if (ok) ok.disabled = reasonInputs.some(i => !i.value.trim()); };
    reasonInputs.forEach(i => i.addEventListener('input', gate));
    gate();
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
    const myWaiting = submitted.flatMap(v => v.items).filter(i => i.memberId === data.myId && i.state !== 'ok').length;
    const sent = submitted.filter(v => v.mails.length).length, ready = submitted.filter(v => v.done).length;
    const taxBox = (v, kind, label) => `<label><input type="checkbox" data-tax="${kind}" data-id="${esc(v.id)}" ${v.tax.includes(kind) ? 'checked' : ''} ${data.canEdit ? '' : 'disabled'}> ${label} ${v.tax.includes(kind) ? '처리 완료' : '대기'}</label>`;
    const chip = i => {
      const cls = i.state === 'ok' ? 'ok' : i.state === 'problem' ? 'problem' : i.kind === 'air' ? 'air' : 'wait';
      const text = i.state === 'ok' ? '확인' : i.state === 'problem' ? '문제 있음' : i.kind === 'air' ? '확인 대기' : '대기';
      return `<span class="logi-chip ${cls}" title="${esc(i.memo)}">${esc(i.member)} ${KIND[i.kind]} ${text}</span>`;
    };
    const table = (title, note, rows) => rows.length ? `<section class="logi-card">
      <div class="logi-card-head"><h3>${title}</h3><span class="logi-note" style="margin:0">${note}</span></div>
      <div class="logi-scroll"><table class="logi-table">
        <thead><tr><th>업체</th><th>담당자별 확인</th><th>확인완료</th><th>세금계산서 요청 메일</th><th>계산서 처리</th></tr></thead>
        <tbody>${rows.map(v => `<tr>
          <td><b>${esc(v.name)}</b></td>
          <td>${v.items.map(chip).join('') || '<small>담당자 없음</small>'}</td>
          <td><span class="logi-pill ${v.done ? 'green' : 'yellow'}">${v.done ? '확인완료' : `확인 대기 ${v.pending}`}</span></td>
          <td>${data.canEdit ? `<button class="btn btn-sm ${v.done && !v.mails.length ? 'btn-primary' : 'btn-secondary'}" data-mail="${esc(v.id)}" ${v.done && v.taxEmails.length ? '' : 'disabled'}>${v.mails.length ? '다시 보내기' : '세금계산서 요청 메일 보내기'}</button>` : ''}
            <small class="logi-sub">${!v.taxEmails.length ? '수신 이메일 없음' : v.mails.length ? `발송함 ${new Date(v.mails.at(-1).at).toLocaleString('ko-KR')}` : v.done ? '' : '확인완료 후 가능'}</small></td>
          <td>${taxBox(v, 'sea', v.type === 'broker' ? '관세' : '해상')}${v.airTotal > 0 ? `<br>${taxBox(v, 'air', '항공')}` : ''}</td>
        </tr>`).join('')}</tbody></table></div></section>` : '';
    const forwarders = list.filter(v => v.type === 'forwarder'), rest = list.filter(v => v.type !== 'forwarder');
    container.innerHTML = `
      <div class="logi-title"><h1>내부 확인 현황</h1>${monthInput(month, meta.lastMonth)}
        <button class="btn btn-sm ${onlyMine ? 'btn-primary' : 'btn-secondary'}" id="logi-mine">내 확인 대기만 보기</button>
        ${data.canEdit ? '<button class="btn btn-sm btn-secondary" id="logi-template-edit">메일 문구</button>' : ''}</div>
      ${data.unassigned.length ? `<div class="logi-card logi-error">⚠️ 담당자 미지정 국가: ${data.unassigned.map(esc).join(', ')} — 팀원 관리에서 지정해 주세요.</div>` : ''}
      <div class="logi-stats">
        ${[['확인완료 업체', ready, `/ ${submitted.length}곳`], ['내 확인 대기', myWaiting, '건'], ['AIR 발생(사유 필요)', air.filter(a => !a.reason).length, '건'], ['세금계산서 메일 발송', sent, `/ ${ready}건 가능`]]
          .map(([l, v, u]) => `<div class="logi-card">${l}<b>${v} <small>${u}</small></b></div>`).join('')}
      </div>
      <div class="logi-tags"><span class="logi-chip ok">확인함</span><span class="logi-chip wait">확인 대기</span><span class="logi-chip air">AIR (사유 필요)</span></div>
      ${table('포워더', '칸은 업체가 제출한 내용에 맞춰 자동으로 생깁니다. AIR 칸은 AIR 금액이 있을 때만 나타납니다.', forwarders)}
      ${table('관세사와 기타 항목', '항목별 담당자가 확인합니다', rest)}
      ${list.length ? '' : '<section class="logi-card">제출한 업체가 없습니다.</section>'}
      <section class="logi-card"><h3>AIR 사유 (결재용)</h3>
        ${air.map(a => `<div class="logi-box"><b>${esc(a.vendor)} · ${esc(a.country)} · ${won(a.amount)}원</b><div class="${a.reason ? '' : 'logi-error'}">${esc(a.reason) || '사유를 입력해 주세요 (입력 전에는 확인완료가 되지 않습니다)'}</div></div>`).join('') || '<p class="logi-note" style="margin:0">AIR 발생이 없습니다.</p>'}
      </section>`;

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
