// 내 확인 목록, 확인 현황과 세금계산서 요청 메일
import { logiGet, logiSend, logiDownload, esc, won, monthLabel, ym } from '../../logiApi.js';
import { openTaxMail, sentText } from './taxMail.js';

const sentDay = log => new Date(log.at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }).replace(/\.$/, '').replace('. ', '/');
import { showModal, closeModal } from '../../components/Modal.js';
import { showToast } from '../../components/Toast.js';
import { run } from './index.js';

const KIND = { sea: '해상', air: 'AIR' };
const isBroker = i => i.countries.some(c => c.country === '관세사');
const isWarehouse = i => i.countries.some(c => c.country === '부산항 물류센터');
const kindName = i => isBroker(i) ? '관세' : isWarehouse(i) ? '수수료' : KIND[i.kind];
const STATE = { ok: '확인함', wait: '확인 대기', problem: '문제 있음', none: '미제출', nocase: '진행 건 없음' };
// 국가가 많으면 앞의 두 곳만 쓰고 나머지는 마우스를 올리면 보인다
const shortList = names => names.length > 3 ? `${names.slice(0, 2).join(', ')} 외 ${names.length - 2}` : names.join(', ');
const countryNote = names => {
  const list = names.filter(c => c !== '관세사' && c !== '부산항 물류센터');
  return list.length ? `<small class="logi-sub logi-tiny" title="${esc(list.join(', '))}">${esc(shortList(list))}</small>` : '';
};
const monthInput = (month, max) => `<input type="month" class="form-input logi-auto logi-month" value="${month}" max="${max}" aria-label="월 선택">`;

export async function renderChecks(container, me) {
  const meta = await logiGet('/meta');
  let month = meta.lastMonth, data, selected = 0;
  const load = async () => { data = await logiGet(`/checks/${month}`); render(); };

  function render() {
    selected = Math.min(selected, Math.max(data.items.length - 1, 0));
    const item = data.items[selected];
    const waiting = data.items.filter(i => i.mine && i.state !== 'ok').length;
    const amount = c => (item.kind === 'sea' ? c.sea_cost : c.air_cost);
    const bl = c => (item.kind === 'sea' ? c.sea_bl : c.air_bl);
    container.innerHTML = `
      <div class="logi-title"><h1>내 확인 목록</h1>${monthInput(month, meta.lastMonth)}
        <span class="logi-note" style="margin:0">${data.all ? `모든 업체 보기 · 내 담당 국가: ${data.countries.map(esc).join(', ') || '없음'} · 내 확인 대기 ${waiting}건` : data.registered ? `담당 국가: ${data.countries.map(esc).join(', ') || '없음'} · 확인 대기 ${waiting}건` : '팀원 관리에 내 이메일이 등록되어 있지 않아 확인할 항목이 없습니다.'}</span></div>
      <div class="logi-steps">${['1 업체가 제출하면 알림', '2 내 확인 목록에서 항목 열기', '3 금액과 인보이스 보기', '4 메일에서 승인 후 "확인했습니다"'].map(s => `<span class="step">${s}</span>`).join('<span>→</span>')}</div>
      <div class="logi-split narrow">
        <section class="logi-card">
          <h3>확인할 항목</h3>
          ${data.items.map((i, n) => `<button class="logi-item ${n === selected ? 'active' : ''}" data-n="${n}">
            <b>${esc(i.vendor)}</b><span class="logi-pill ${{ ok: 'green', wait: 'yellow', problem: 'red', none: '', nocase: 'blue' }[i.state]}">${STATE[i.state]}</span>
            <small>${i.state === 'none' ? `아직 제출 전${i.owners?.length ? ` · 담당 ${i.owners.map(o => esc(o.name)).join(', ')}` : ''}` : i.state === 'nocase' ? '확인할 것 없음' : `${kindName(i)} · ${i.countries.map(c => esc(c.country)).join(', ')}${data.all ? ` · 담당 ${esc(i.member)}` : ''}`}</small></button>`).join('') || '<p class="logi-note">확인할 항목이 없습니다. 업체가 제출하면 생깁니다.</p>'}
          <p class="logi-note" style="margin:8px 0 0">${data.proxy ? '모든 업체가 보입니다. 다른 담당자의 항목은 말이나 메일로 확인받은 뒤 대신 처리할 수 있습니다.' : data.all ? '모든 업체가 보입니다. 다른 담당자의 항목은 보기만 할 수 있습니다.' : '내 담당이 아닌 업체와 국가는 이 목록에 나오지 않습니다.'} AIR가 없는 달에는 AIR 항목이 만들어지지 않습니다.</p>
        </section>
        ${item?.state === 'nocase' ? `<section class="logi-card"><h3>${esc(item.vendor)}</h3><p class="logi-note">${monthLabel(month)}은 진행 건이 없습니다. 확인하실 것은 없습니다.</p></section>` : item?.state === 'none' ? `<section class="logi-card"><h3>${esc(item.vendor)}</h3><p class="logi-note">${monthLabel(month)} 자료를 아직 제출하지 않았습니다. 업체가 제출하면 금액과 파일이 여기에 나옵니다.</p>${item.owners?.length ? `<table class="logi-table"><thead><tr><th>담당자</th><th>담당 국가</th></tr></thead><tbody>${item.owners.map(o => `<tr><td>${esc(o.name)}</td><td>${o.countries.filter(c => c !== '관세사' && c !== '부산항 물류센터').map(esc).join(', ') || '-'}</td></tr>`).join('')}</tbody></table>` : ''}</section>` : item ? `<section class="logi-card">
          <div class="logi-card-head"><h3>${esc(item.vendor)} · ${kindName(item)}</h3><span class="logi-note" style="margin:0">${monthLabel(month)} · 제출 ${new Date(item.submittedAt).toLocaleString('ko-KR')}</span></div>
          <div class="logi-box">
            <b>${isBroker(item) || isWarehouse(item) ? '수수료 내역' : '내 담당 국가 내역'}</b>
            ${isWarehouse(item) ? `<table class="logi-table"><thead><tr><th>항목</th><th class="logi-right">금액(원)</th></tr></thead><tbody><tr><td>물류 운영 위탁 수수료</td><td class="logi-right">${won(item.countries[0].sea_cost)}</td></tr></tbody></table>` : isBroker(item) ? `<table class="logi-table"><thead><tr><th>항목</th><th class="logi-right">금액(원)</th></tr></thead><tbody>
              <tr><td>CO 발행수수료</td><td class="logi-right">${won(item.countries[0].co_fee)}</td></tr><tr><td>수출신고 수수료</td><td class="logi-right">${won(item.countries[0].decl_fee)}</td></tr><tr><td>기타 금액</td><td class="logi-right">${won(item.countries[0].etc_fee)}</td></tr></tbody></table>` : `<table class="logi-table"><thead><tr><th>국가</th><th class="logi-right">${KIND[item.kind]} 비용(원)</th><th class="logi-right">${KIND[item.kind]} B/L</th></tr></thead>
              <tbody>${item.countries.map(c => `<tr><td>${esc(c.country)}</td><td class="logi-right">${won(amount(c))}</td><td class="logi-right">${won(bl(c))}</td></tr>`).join('')}</tbody></table>`}
            <div class="logi-line" style="margin-top:8px"><span>이 업체 전체 합계 ${won(item.total)}원</span>
              ${Math.abs(item.invoice - item.total) <= meta.tolerance ? `<span class="logi-pill green">${isBroker(item) || isWarehouse(item) ? '거래명세서' : '인보이스'} 총액과 일치</span>` : `<span class="logi-pill red">${isBroker(item) || isWarehouse(item) ? '거래명세서' : '인보이스'} 총액 ${won(item.invoice)}원과 차이</span>`}</div>
          </div>
          ${item.files.map(f => `<div class="logi-box logi-line"><b>${esc(f.filename)}</b><button class="btn btn-sm btn-secondary" data-open="${f.id}" data-name="${esc(f.filename)}">열어 보기</button></div>`).join('')}
          ${item.kind === 'air' ? item.reasons.map(a => `<div class="logi-field"><label>${esc(a.country)} · AIR ${won(a.amount)}원 <span class="logi-pill red">사유 필요</span></label><input class="logi-input" data-reason="${esc(a.country)}" ${item.mine || data.proxy ? '' : 'readonly'} value="${esc(a.reason)}" placeholder="사유를 입력해야 확인했습니다 버튼이 켜집니다"></div>`).join('') : ''}
          ${item.memo ? `<p class="logi-error">메모: ${esc(item.memo)}</p>` : ''}
          <div class="logi-box"><b>확인 방법</b><div>1. 업체가 보낸 ${isBroker(item) || isWarehouse(item) ? '거래명세서' : '인보이스'} 또는 세금계산서 메일을 연 뒤 승인 버튼을 누릅니다.</div><div>2. 위 금액이 ${isBroker(item) || isWarehouse(item) ? '거래명세서' : '인보이스'}와 맞는지 봅니다.</div><div>3. 아래 "확인했습니다"를 누릅니다. 누른 사람과 시각이 기록됩니다.</div></div>
          ${item.mine ? `<div class="logi-actions">
            <button class="btn btn-primary" data-state="ok">확인했습니다</button>
            <button class="btn btn-secondary" id="logi-later">나중에 하기</button>
            <button class="btn btn-danger" data-state="problem">문제 있음</button>
            ${item.state !== 'wait' ? '<button class="logi-textbtn" data-state="wait">확인 취소</button>' : ''}
          </div>` : data.proxy ? `<p class="logi-note"><b>${esc(item.member)}</b> 담당 항목입니다. 말이나 메일로 확인받았으면 대신 눌러 주세요.</p>
          <div class="logi-actions">
            ${item.state !== 'ok' ? '<button class="btn btn-primary" data-state="ok">담당자 대신 확인했습니다</button>' : ''}
            ${item.proxied ? '<button class="logi-textbtn" data-state="wait">대신 확인 취소</button>' : ''}
          </div>` : `<p class="logi-note"><b>${esc(item.member)}</b> 담당 항목이라 보기만 할 수 있습니다.</p>`}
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
    container.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => run(() => logiDownload(`/files/${b.dataset.open}`, b.dataset.name, `${ym(month)}_${item.vendor}_${b.dataset.name}`))));
    container.querySelectorAll('[data-state]').forEach(b => b.addEventListener('click', async () => {
      const state = b.dataset.state;
      const memo = state === 'problem' ? prompt('어떤 문제인지 적어 주세요.') : '';
      if (state === 'problem' && !memo?.trim()) return;
      if (!item.mine && !confirm(state === 'ok' ? `${item.vendor}: ${item.member} 담당 항목을 대신 확인 처리할까요?` : `${item.vendor}: 대신 확인한 것을 취소할까요?`)) return;
      const reasons = Object.fromEntries([...container.querySelectorAll('[data-reason]')].map(i => [i.dataset.reason, i.value]));
      if (await run(() => logiSend('POST', `/checks/${month}`, { forwarderId: item.forwarderId, kind: item.kind, state, memo, reasons, proxy: !item.mine }), '저장했습니다.')) await run(load);
    }));
  }
  await run(load);
}

export async function renderConfirm(container, me) {
  const canCheck = !!me.perms.checks?.includes('e');
  const meta = await logiGet('/meta');
  let month = meta.lastMonth, data, onlyMine = false;
  const load = async () => { data = await logiGet(`/confirm/${month}`); render(); };

  function render() {
    const list = data.vendors.filter(v => !onlyMine || v.items.some(i => i.memberId === data.myId && i.state !== 'ok'));
    const submitted = data.vendors.filter(v => v.submitted && !v.noCase);
    const air = submitted.flatMap(v => v.air.map(a => ({ vendor: v.name, ...a })));
    const myWaiting = submitted.flatMap(v => v.items).filter(i => i.memberId === data.myId && i.state !== 'ok').length;
    const sent = submitted.filter(v => v.mails.length).length, ready = submitted.filter(v => v.done).length;
    const taxBox = (v, kind, label) => `<label><input type="checkbox" data-tax="${kind}" data-id="${esc(v.id)}" ${v.tax.includes(kind) ? 'checked' : ''} ${data.canEdit ? '' : 'disabled'}> ${label} ${v.tax.includes(kind) ? '처리 완료' : '대기'}</label>`;
    const chip = i => {
      const cls = i.state === 'ok' ? 'ok' : i.state === 'problem' ? 'problem' : i.kind === 'air' ? 'air' : 'wait';
      const text = i.state === 'ok' ? '확인' : i.state === 'problem' ? '문제 있음' : i.kind === 'air' ? '확인 대기' : '대기';
      return `<span class="logi-chip ${cls}" title="${esc(i.memo)}">${kindName(i)} ${text}</span>`;
    };
    // 본인 칸에만 "확인했습니다". AIR 사유가 아직 없으면 내 확인 목록에서 적는다
    const mine = (v, i) => {
      if (!canCheck || i.memberId !== data.myId || i.state === 'ok') return '';
      const needReason = i.kind === 'air' && i.countries.some(c => !v.air.find(a => a.country === c.country)?.reason);
      return needReason ? '<a class="logi-sub" href="#/logi-checks">AIR 사유 입력하러 가기</a>'
        : `<button class="btn btn-sm btn-primary" data-ok="${esc(v.id)}" data-kind="${i.kind}">확인했습니다</button>`;
    };
    const cell = (v, m) => {
      if (v.noCase) return '-';
      if (!v.submitted) return v.expected.includes(m.id) ? `<small class="logi-nowrap">제출 대기</small>${countryNote(v.owners.find(o => o.id === m.id)?.countries || [])}` : '-';
      return v.items.filter(i => i.memberId === m.id).map(i => `<div>${chip(i)}${mine(v, i)}${countryNote(i.countries.map(c => c.country))}</div>`).join('') || '-';
    };
    const table = rows => `<section class="logi-card">
      <div class="logi-card-head"><h3>업체별 확인</h3><span class="logi-note" style="margin:0">"-"는 해당 없음입니다. AIR 칸은 AIR 금액이 있을 때만 생기고, "확인했습니다"는 본인 칸에서만 누를 수 있습니다.</span></div>
      <div class="logi-scroll"><table class="logi-table logi-board">
        <thead><tr><th>업체</th>${data.members.map(m => `<th class="${m.id === data.myId ? 'logi-mine-col' : ''}">${esc(m.name)}</th>`).join('')}<th>확인완료</th><th>요청 메일</th><th>계산서 처리</th></tr></thead>
        <tbody>${rows.map(v => `<tr>
          <td><b>${esc(v.name)}</b></td>
          ${data.members.map(m => `<td class="${m.id === data.myId ? 'logi-mine-col' : ''}">${cell(v, m)}</td>`).join('')}
          <td><span class="logi-pill ${v.noCase ? 'blue' : v.done ? 'green' : v.submitted ? 'yellow' : ''}">${v.noCase ? '진행 건 없음' : v.done ? '확인완료' : v.submitted ? `확인 대기 ${v.pending}` : '제출 대기'}</span>${!data.canNoCase ? '' : v.noCase ? `<br><button class="logi-textbtn" data-nocasecancel="${esc(v.id)}">표시 취소</button>` : !v.submitted ? `<br><button class="btn btn-sm btn-secondary" data-nocase="${esc(v.id)}" title="업체가 메일 등으로 진행 건이 없다고 알려 온 경우">진행 건 없음</button>` : ''}</td>
          <td>${v.noCase ? '-' : `${data.canEdit ? `<button class="btn btn-sm ${v.done && !v.mails.length ? 'btn-primary' : 'btn-secondary'}" data-mail="${esc(v.id)}" ${v.done && v.taxEmails.length ? '' : 'disabled'}>${v.mails.length ? '다시 보내기' : '요청 메일'}</button>` : ''}
            <small class="logi-sub logi-tiny" title="${v.mails.length ? esc(sentText(v.mails.at(-1))) : ''}">${!v.taxEmails.length ? '수신 이메일 없음' : v.mails.length ? `${sentDay(v.mails.at(-1))} 발송` : v.done ? '' : '확인완료 후 가능'}</small>`}</td>
          <td>${v.submitted && !v.noCase ? `${taxBox(v, 'sea', v.type === 'broker' ? '관세' : v.type === 'warehouse' ? '수수료' : '해상')}${v.airTotal > 0 ? `<br>${taxBox(v, 'air', '항공')}` : ''}` : '-'}</td>
        </tr>`).join('')}</tbody></table></div></section>`;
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
      ${list.length ? table(list) : '<section class="logi-card">표시할 업체가 없습니다.</section>'}
      <section class="logi-card"><h3>AIR 사유 (결재용)</h3>
        ${air.map(a => `<div class="logi-box"><b>${esc(a.vendor)} · ${esc(a.country)} · ${won(a.amount)}원</b><div class="${a.reason ? '' : 'logi-error'}">${esc(a.reason) || '사유를 입력해 주세요 (입력 전에는 확인완료가 되지 않습니다)'}</div></div>`).join('') || '<p class="logi-note" style="margin:0">AIR 발생이 없습니다.</p>'}
      </section>`;

    container.querySelector('.logi-month').addEventListener('change', e => { month = e.target.value || meta.lastMonth; run(load); });
    container.querySelector('#logi-mine').addEventListener('click', () => { onlyMine = !onlyMine; render(); });
    container.querySelector('#logi-template-edit')?.addEventListener('click', editTemplate);
    container.querySelectorAll('[data-tax]').forEach(box => box.addEventListener('change', () =>
      run(() => logiSend('PUT', `/confirm/${month}/tax`, { forwarderId: box.dataset.id, kind: box.dataset.tax, done: box.checked }), '저장했습니다.')));
    container.querySelectorAll('[data-mail]').forEach(b => b.addEventListener('click', () =>
      openTaxMail({ vendor: data.vendors.find(v => v.id === b.dataset.mail), template: data.template, month, onSent: () => run(load) })));
    const noCase = (attr, method, ask) => container.querySelectorAll(`[data-${attr}]`).forEach(b => b.addEventListener('click', async () => {
      const v = data.vendors.find(x => x.id === b.dataset[attr]);
      if (!confirm(`${v.name}: ${monthLabel(month)} ${ask}`)) return;
      if (await run(() => logiSend(method, `/admin/no-case/${v.id}/${month}`), '저장했습니다.')) await run(load);
    }));
    noCase('nocase', 'POST', '진행 건 없음으로 표시할까요?');
    noCase('nocasecancel', 'DELETE', '"진행 건 없음" 표시를 취소할까요?');
    container.querySelectorAll('[data-ok]').forEach(b => b.addEventListener('click', async () => {
      b.disabled = true;
      await run(() => logiSend('POST', `/checks/${month}`, { forwarderId: b.dataset.ok, kind: b.dataset.kind, state: 'ok' }), '확인했습니다.');
      await run(load);
    }));
  }

  function editTemplate() {
    const body = showModal({
      title: '세금계산서 요청 메일 문구',
      content: `<p class="logi-note">{업체명} {월} {해상금액} {항공금액} 은 자동으로 채워집니다. {내메일} 은 메일을 보내는 사람의 이메일입니다.</p>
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
