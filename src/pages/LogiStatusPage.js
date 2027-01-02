// 담당자용 제출 현황 + 내보내기
import '../styles/logistics.css';
import { logiGet, logiSend, logiUpload, logiDownload, esc, won, monthLabel, ym } from '../logiApi.js';
import { sendEmailApi } from '../store.js';
import { showModal, closeModal } from '../components/Modal.js';
import { showToast } from '../components/Toast.js';
import { openTaxMail, sentText } from './logi/taxMail.js';

const STATUS = { submitted: '제출 완료', draft: '작성 중', none: '미제출' };

export async function renderLogiStatusPage(container) {
  const meta = await logiGet('/meta');
  let month = meta.lastMonth;
  let data, conf;

  const run = async (task, done) => {
    try {
      await task();
      if (done) showToast(done);
      return true;
    } catch (e) {
      showToast(esc(e.message), 'error');
      return false;
    }
  };
  // 세금계산서 요청은 확인 현황과 같은 자료(확인완료 여부, 수신자, 발송 기록)를 쓴다
  const load = async () => {
    data = await logiGet(`/admin/status/${month}`);
    conf = await logiGet(`/confirm/${month}`).catch(() => null);
    render();
  };
  const targets = () => data.vendors.filter(v => v.countries.length || v.status !== 'none');

  function render() {
    const s = data.summary;
    const list = targets();
    const others = data.vendors.filter(v => !list.includes(v));
    const countryButton = v => `<button class="btn btn-sm btn-secondary" data-countries="${esc(v.id)}">담당 국가</button>`;
    const pill = { submitted: 'green', draft: 'yellow', none: '' };
    const sum = k => list.filter(v => v.verdict.code !== 'ref').reduce((t, v) => t + (v[k] || 0), 0);
    const notice = v => {
      const c = conf?.vendors.find(x => x.id === v.id);
      const remind = data.reminders.find(r => r.forwarder_id === v.id), tax = c?.mails.at(-1);
      return `<button class="btn btn-sm btn-secondary" data-remind="${esc(v.id)}" ${v.status !== 'submitted' && v.email ? '' : 'disabled'} title="${v.email ? '미제출 또는 작성 중일 때' : '업체 담당 이메일이 없습니다'}">미제출 알림</button>
        <button class="btn btn-sm btn-secondary" data-taxmail="${esc(v.id)}" ${conf?.canEdit && c?.done && c.taxEmails.length ? '' : 'disabled'} title="${c && !c.taxEmails.length ? '세금계산서 수신 이메일이 없습니다' : '내부 확인이 모두 끝나면'}">세금계산서 요청</button>
        ${remind ? `<small class="logi-sub">알림 ${esc(sentText(remind))}</small>` : ''}${tax ? `<small class="logi-sub">계산서 요청 ${esc(sentText(tax))}</small>` : ''}`;
    };
    const uploaded = list.filter(v => v.fileNames.length);
    container.innerHTML = `
      <div class="logi-title">
        <h1>월 물류비 제출 현황</h1>
        <input type="month" id="logi-month" class="form-input logi-auto" value="${month}" max="${meta.lastMonth}" aria-label="월 선택">
      </div>
      <div class="logi-stats">
        ${[['제출 완료', s.submitted, `/ ${list.length}곳`], ['작성 중', s.draft, '곳'], ['미제출', s.none, '곳'], ['확인 필요(합계와 인보이스 차이)', s.check, '곳']]
          .map(([label, value, unit]) => `<div class="logi-card">${label}<b>${value} <small>${unit}</small></b></div>`).join('')}
      </div>
      <section class="logi-card">
        <div class="logi-card-head"><h3>업체별 제출과 검증</h3><span class="logi-note" style="margin:0">국가별 입력 합계와 업로드된 인보이스 총액을 자동으로 맞춰 봅니다</span></div>
        <div class="logi-scroll">
          <table class="logi-table">
            <thead><tr><th>업체</th><th>담당 국가</th><th>상태</th><th class="logi-right">입력 합계(원)</th><th class="logi-right">인보이스 총액(원)</th><th class="logi-right">차이</th><th>인보이스</th><th>검증</th><th>관리</th></tr></thead>
            <tbody>
              ${list.map(v => `<tr>
                <td><button class="logi-link" data-detail="${esc(v.id)}">${esc(v.name)}</button></td>
                <td>${v.countries.length > 3 ? `${v.countries.slice(0, 3).map(esc).join(', ')} 외 ${v.countries.length - 3}` : v.countries.map(esc).join(', ')}</td>
                <td><span class="logi-pill ${pill[v.status]}">${v.noCase ? '진행 건 없음' : STATUS[v.status]}</span>${v.unlock_requested ? '<br><small class="logi-error">잠금 해제 요청</small>' : ''}</td>
                <td class="logi-right">${v.status === 'none' || v.noCase ? '–' : won(v.sum)}</td>
                <td class="logi-right">${won(v.invoice) || '–'}</td>
                <td class="logi-right">${v.verdict.diff === null ? '–' : won(v.verdict.diff)}</td>
                <td class="logi-nowrap">${v.noCase ? '–' : v.files ? '업로드됨' : '미업로드'}</td>
                <td><span class="logi-pill ${{ ok: 'green', check: 'red', ref: 'blue' }[v.verdict.code] || ''}">${v.verdict.label}</span></td>
                <td><span class="logi-actions">
                  ${v.noCase ? `<button class="btn btn-sm btn-secondary" data-nocasecancel="${esc(v.id)}">"진행 건 없음" 취소</button>` : ''}
                  ${v.status !== 'submitted' && !v.sum && !v.invoice && !v.files ? `<button class="btn btn-sm btn-secondary" data-nocase="${esc(v.id)}" title="업체가 메일 등으로 진행 건이 없다고 알려 온 경우">진행 건 없음</button>` : ''}
                  ${v.status === 'submitted' && !v.noCase ? `<button class="btn btn-sm btn-danger" data-unlock="${esc(v.id)}">잠금 해제</button>` : ''}
                  ${v.status !== 'none' && !v.noCase ? `<button class="btn btn-sm btn-secondary" data-rewrite="${esc(v.id)}">재작성 요청</button>` : ''}
                  ${notice(v)}
                  ${countryButton(v)}
                </span></td>
              </tr>`).join('') || '<tr><td colspan="9">담당 국가가 지정된 업체가 없습니다.</td></tr>'}
            </tbody>
            <tfoot><tr><th>합계</th><th></th><th></th><th class="logi-right">${won(sum('sum'))}</th><th class="logi-right">${won(sum('invoice'))}</th><th></th><th></th><th></th><th></th></tr></tfoot>
          </table>
        </div>
      </section>
      <div class="logi-half">
        <section class="logi-card">
          <h3>내보내기</h3>
          <p><button class="btn btn-primary btn-block" data-export="summary">취합 파일 내보내기 (엑셀)</button></p>
          <p><button class="btn btn-secondary btn-block" data-export="erp">ERP 업로드 파일 만들기</button></p>
          <p><button class="logi-textbtn" data-export="report">대시보드용 RAW 내려받기 (수출금액 포함)</button></p>
          <p class="logi-note">모든 업체가 제출되고 검증이 끝나면 사유 없이 내보낼 수 있습니다. 취합 파일은 지금 보고서 시트의 취합 형식과 같습니다.</p>
        </section>
        <section class="logi-card">
          <h3>업로드된 인보이스 (업체별 폴더)</h3>
          <p class="logi-note">${monthLabel(month)} 포워딩 /</p>
          <ul class="logi-files">${uploaded.slice(0, 5).map(v => `<li>${esc(v.name)} / <span class="logi-sub">${v.fileNames.map(esc).join(', ')}</span></li>`).join('') || '<li class="logi-sub">올라온 인보이스가 없습니다.</li>'}
            ${uploaded.length > 5 ? `<li class="logi-sub">외 ${uploaded.length - 5}곳</li>` : ''}</ul>
          <p class="logi-right"><button class="btn btn-sm btn-secondary" data-export="zip">전체 폴더 내려받기 (ZIP)</button></p>
        </section>
      </div>
      <section class="logi-card">
        <h3>국가별 수출금액(원) <small class="logi-note">업체에는 보이지 않습니다</small></h3>
        <p class="logi-note">SAP에서 내려받은 물류비 파일을 그대로 올리면 수출금액이 채워집니다. 올린 자료는 자료 관리의 월별 SAP 물류비에도 저장됩니다.</p>
        <label class="btn btn-sm btn-primary">SAP 파일 올리기<input type="file" id="logi-sap-file" accept=".xlsx,.csv" hidden></label>
        <p class="logi-note">${data.sapCount ? `${monthLabel(month)}은 SAP 파일에서 ${data.sapCount}개 국가를 가져왔습니다. 가져온 국가는 아래에서 고쳐도 SAP 값이 쓰입니다.` : '파일이 없으면 "국가명 / 금액" 두 열을 아래에 붙여넣고 저장할 수도 있습니다.'}</p>
        <textarea id="logi-amounts" class="form-input logi-wide" rows="6" aria-label="국가별 수출금액">${Object.entries(data.exportAmounts).map(([c, a]) => `${c}\t${won(a)}`).join('\n')}</textarea>
        <button class="btn btn-sm btn-primary" id="logi-save-amounts">수출금액 저장</button>
      </section>
      ${others.length ? `<section class="logi-card">
        <h3>담당 국가가 없는 업체 (이번 달 제출 대상 아님)</h3>
        <div class="logi-tags">${others.map(v => `<span class="logi-pill">${esc(v.name)} <button data-countries="${esc(v.id)}">담당 국가</button></span>`).join('')}</div>
      </section>` : ''}`;
    bind();
  }

  async function sendMails(vendors, subject, body) {
    const receivers = vendors.filter(v => v.email);
    if (!receivers.length) return showToast('보낼 이메일 주소가 없습니다.', 'warning');
    const names = receivers.map(v => `- ${v.name}: ${v.email}`).join('\n');
    if (!confirm(`아래 업체에 메일을 보냅니다.\n제목: ${subject}\n\n${names}`)) return;
    await run(async () => {
      for (const v of receivers) {
        for (const to of v.email.split(/[\n,;]+/).map(e => e.trim()).filter(Boolean)) {
          await sendEmailApi(to, subject, `<p>${esc(v.name)} 담당자님,</p><p>${body}</p><p><a href="${location.origin}/#/logi-input">물류비 입력 화면 열기</a></p>`, true, true);
        }
      }
    }, '메일을 보냈습니다.');
  }

  // 업체 담당 이메일 전체에 한 통
  async function remind(v) {
    const subject = `[애터미] ${monthLabel(month)} 물류비 제출 요청`;
    if (!confirm(`미제출 알림을 보낼까요?\n\n받는 사람: ${v.email}\n제목: ${subject}`)) return;
    const last = data.reminders.find(r => r.forwarder_id === v.id);
    if (last && !confirm(`이미 보낸 알림입니다 (${sentText(last)}). 한 번 더 보낼까요?`)) return;
    const sent = await run(async () => {
      await sendEmailApi(v.email, subject, `<p>${esc(v.name)} 담당자님,</p><p>${monthLabel(month)} 물류비와 인보이스를 제출해 주세요.</p><p><a href="${location.origin}/#/logi-input">물류비 입력 화면 열기</a></p>`, true, true);
      await logiSend('POST', `/remind/${month}/sent`, { forwarderId: v.id, receivers: v.email });
    }, '메일을 보냈습니다.');
    if (sent) await load();
  }

  async function exportFile(type) {
    let query = '';
    if (type !== 'zip' && !data.summary.ready) {
      const reason = prompt('미제출 또는 확인 필요 업체가 있습니다. 그래도 내보내려면 사유를 적어 주세요.\n(제출 완료된 업체 금액만 들어갑니다)');
      if (!reason?.trim()) return;
      query = `?reason=${encodeURIComponent(reason.trim())}`;
    }
    const label = { summary: '취합.xlsx', erp: 'ERP업로드.XLS', report: '대시보드RAW.xlsx', zip: '인보이스.zip' }[type];
    await run(() => logiDownload(`/admin/export/${month}/${type}${query}`, `${type}_${month}`, `${ym(month)}_${label}`));
  }

  async function showDetail(vendor) {
    await run(async () => {
      const d = await logiGet(`/admin/vendor/${vendor.id}/${month}`);
      const body = showModal({
        title: `${esc(vendor.name)} · ${monthLabel(month)}`,
        content: `${d.fee === 'warehouse' ? `<table class="data-table logi-table"><thead><tr><th>항목</th><th>금액(원)</th></tr></thead><tbody><tr><td>물류 운영 위탁 수수료</td><td class="logi-right">${won(d.rows[0].sea_cost)}</td></tr></tbody></table>` : d.fee ? `<table class="data-table logi-table"><thead><tr><th>항목</th><th>금액(원)</th></tr></thead><tbody>
            <tr><td>CO 발행수수료</td><td class="logi-right">${won(d.rows[0].co_fee)}</td></tr><tr><td>수출신고 수수료</td><td class="logi-right">${won(d.rows[0].decl_fee)}</td></tr><tr><td>기타 금액</td><td class="logi-right">${won(d.rows[0].etc_fee)}</td></tr></tbody></table>` : `<div class="logi-scroll"><table class="data-table logi-table">
            <thead><tr><th>국가</th><th>해상 비용</th><th>AIR 비용</th><th>해상 B/L</th><th>AIR B/L</th></tr></thead>
            <tbody>${d.saved ? d.rows.map(r => `<tr><td>${esc(r.country)}</td><td class="logi-right">${won(r.sea_cost)}</td><td class="logi-right">${won(r.air_cost)}</td><td class="logi-right">${won(r.sea_bl)}</td><td class="logi-right">${won(r.air_bl)}</td></tr>`).join('') : '<tr><td colspan="5">입력한 내용이 없습니다.</td></tr>'}</tbody>
          </table></div>`}
          <ul class="logi-files">${d.files.map(f => `<li><button class="logi-link" data-open="${f.id}" data-name="${esc(f.filename)}">${esc(f.filename)}</button></li>`).join('')}</ul>`
      });
      body.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () =>
        run(() => logiDownload(`/files/${b.dataset.open}`, b.dataset.name, `${ym(month)}_${vendor.name}_${b.dataset.name}`))));
    });
  }

  function editCountries(vendor) {
    const body = showModal({
      title: `${esc(vendor.name)} 담당 국가`,
      content: `<div class="logi-country-grid">${meta.countries.map(c => `<label><input type="checkbox" value="${c}" ${vendor.countries.includes(c) ? 'checked' : ''}> ${c}</label>`).join('')}</div>
        <div class="modal-footer"><button class="btn btn-primary" id="logi-save-countries">저장</button></div>`
    });
    body.querySelector('#logi-save-countries').addEventListener('click', async () => {
      const countries = [...body.querySelectorAll('input:checked')].map(i => i.value);
      if (await run(() => logiSend('PUT', `/admin/countries/${vendor.id}`, { countries }), '저장했습니다.')) {
        closeModal();
        await load();
      }
    });
  }

  function bind() {
    const find = id => data.vendors.find(v => v.id === id);
    const each = (attr, fn) => container.querySelectorAll(`[data-${attr}]`).forEach(b => b.addEventListener('click', () => fn(b.dataset[attr])));
    container.querySelector('#logi-month').addEventListener('change', e => { month = e.target.value || meta.lastMonth; run(load); });
    each('export', exportFile);
    each('detail', id => showDetail(find(id)));
    each('countries', id => editCountries(find(id)));
    each('unlock', async id => {
      if (!confirm(`${find(id).name}의 제출 잠금을 풀까요?`)) return;
      if (await run(() => logiSend('POST', `/admin/unlock/${id}/${month}`), '잠금을 해제했습니다.')) await load();
    });
    each('nocase', async id => {
      if (!confirm(`${find(id).name}: ${monthLabel(month)} 진행 건 없음으로 표시할까요?`)) return;
      if (await run(() => logiSend('POST', `/admin/no-case/${id}/${month}`), '표시했습니다.')) await load();
    });
    each('nocasecancel', async id => {
      if (!confirm(`${find(id).name}: "진행 건 없음" 표시를 취소할까요?`)) return;
      if (await run(() => logiSend('DELETE', `/admin/no-case/${id}/${month}`), '취소했습니다.')) await load();
    });
    each('rewrite', id => sendMails([find(id)], `[애터미] ${monthLabel(month)} 물류비 재작성 요청`, `${monthLabel(month)} 물류비 입력 내용을 확인하고 다시 작성해 주세요.`));
    each('remind', id => remind(find(id)));
    each('taxmail', id => openTaxMail({ vendor: conf.vendors.find(v => v.id === id), template: conf.template, month, onSent: () => run(load) }));
    container.querySelector('#logi-sap-file').addEventListener('change', async e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const url = extra => `/data/sap/upload?name=${encodeURIComponent(file.name)}${extra}`;
      await run(async () => {
        const p = await logiUpload(url(''), file);
        const months = p.months.map(monthLabel).join(', ');
        const lines = [`파일의 달: ${months || '없음'}`, `새 행 ${p.added} · 바뀌는 행 ${p.changed} · 같은 행 ${p.same} · 오류 ${p.errorCount}`, ...p.errors.slice(0, 5)];
        if (p.oldOverwrite) lines.push('주의: 오래된 달의 값을 덮어씁니다.');
        if (!confirm(`${lines.join('\n')}\n\n반영할까요?`)) return;
        await logiUpload(url(`&apply=1${p.oldOverwrite ? '&old=1' : ''}`), file);
        if (p.months.length && !p.months.includes(month)) month = p.months.at(-1) <= meta.lastMonth ? p.months.at(-1) : month;
        showToast('반영했습니다.', 'success');
        await load();
      });
    });
    container.querySelector('#logi-save-amounts').addEventListener('click', async () => {
      const amounts = Object.fromEntries(meta.countries.map(c => [c, ''])); // 지운 줄은 삭제
      const bad = [];
      container.querySelector('#logi-amounts').value.split('\n').filter(l => l.trim()).forEach(line => {
        const m = /^(.+?)[\t ]+([\d,]+)\s*$/.exec(line.trim());
        if (m && meta.countries.includes(m[1].trim())) amounts[m[1].trim()] = m[2];
        else bad.push(line);
      });
      if (bad.length) return showToast(`읽지 못한 줄: ${esc(bad.join(' / '))}`, 'error');
      if (await run(() => logiSend('PUT', `/admin/export-amounts/${month}`, { amounts }), '저장했습니다.')) await load();
    });
  }

  await run(load);
}
