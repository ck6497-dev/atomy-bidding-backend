// 담당자용 제출 현황 + 내보내기
import '../styles/logistics.css';
import { logiGet, logiSend, logiUpload, logiDownload, esc, won, monthLabel } from '../logiApi.js';
import { sendEmailApi } from '../store.js';
import { showModal, closeModal } from '../components/Modal.js';
import { showToast } from '../components/Toast.js';

const STATUS = { submitted: ['badge-active', '제출 완료'], draft: ['badge-preparing', '작성 중'], none: ['badge-closed', '미제출'] };

export async function renderLogiStatusPage(container) {
  const meta = await logiGet('/meta');
  let month = meta.lastMonth;
  let data;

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
  const load = async () => { data = await logiGet(`/admin/status/${month}`); render(); };
  const targets = () => data.vendors.filter(v => v.countries.length || v.status !== 'none');

  function render() {
    const s = data.summary;
    const list = targets();
    const others = data.vendors.filter(v => !list.includes(v));
    const countryButton = v => `<button class="btn btn-sm btn-secondary" data-countries="${esc(v.id)}">담당 국가</button>`;
    container.innerHTML = `
      <div class="page-header">
        <h2>📦 ${monthLabel(month)} 물류비 제출 현황</h2>
        <input type="month" id="logi-month" class="form-input logi-month" value="${month}" max="${meta.lastMonth}" aria-label="월 선택">
      </div>
      <div class="stats-grid">
        ${[['제출 완료', s.submitted], ['작성 중', s.draft], ['미제출', s.none], ['확인 필요', s.check]]
          .map(([label, value]) => `<div class="stat-card"><div class="label">${label}</div><div class="value">${value}</div></div>`).join('')}
      </div>
      <div class="card logi-card">
        <div class="logi-card-head">
          <h3>업체별 현황</h3>
          <div class="logi-actions">
            <button class="btn btn-sm btn-primary" data-export="report">보고서용 엑셀</button>
            <button class="btn btn-sm btn-secondary" data-export="summary">취합 엑셀</button>
            <button class="btn btn-sm btn-secondary" data-export="erp">ERP 업로드 파일</button>
            <button class="btn btn-sm btn-secondary" data-export="zip">인보이스 ZIP</button>
            <button class="btn btn-sm btn-secondary" id="logi-remind">미제출 업체에 알림 메일</button>
          </div>
        </div>
        <div class="logi-scroll">
          <table class="data-table logi-table">
            <thead><tr><th>업체</th><th>담당 국가</th><th>상태</th><th>입력 합계</th><th>인보이스 총액</th><th>차이</th><th>인보이스</th><th>검증</th><th>관리</th></tr></thead>
            <tbody>
              ${list.map(v => `<tr>
                <th scope="row"><button class="logi-link" data-detail="${esc(v.id)}">${esc(v.name)}</button></th>
                <td class="logi-wrap">${v.countries.map(esc).join(', ')}</td>
                <td><span class="badge ${STATUS[v.status][0]}">${STATUS[v.status][1]}</span>${v.unlock_requested ? '<br><small class="logi-error">잠금 해제 요청</small>' : ''}</td>
                <td class="logi-right">${v.status === 'none' ? '-' : won(v.sum)}</td>
                <td class="logi-right">${won(v.invoice) || '-'}</td>
                <td class="logi-right">${v.verdict.diff === null ? '-' : won(v.verdict.diff)}</td>
                <td>${v.files ? `${v.files}개` : '없음'}</td>
                <td class="${v.verdict.code === 'check' ? 'logi-error' : v.verdict.code === 'ok' ? 'logi-ok' : ''}">${v.verdict.label}</td>
                <td class="logi-actions">
                  ${v.status === 'submitted' ? `<button class="btn btn-sm btn-danger" data-unlock="${esc(v.id)}">잠금 해제</button>` : ''}
                  ${v.status !== 'none' ? `<button class="btn btn-sm btn-secondary" data-rewrite="${esc(v.id)}">재작성 요청</button>` : ''}
                  ${countryButton(v)}
                </td>
              </tr>`).join('') || '<tr><td colspan="9">담당 국가가 지정된 업체가 없습니다.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
      ${others.length ? `<div class="card logi-card">
        <h3>담당 국가가 없는 업체 (이번 달 제출 대상 아님)</h3>
        <ul class="logi-files">${others.map(v => `<li><span>${esc(v.name)}</span>${countryButton(v)}</li>`).join('')}</ul>
      </div>` : ''}
      <div class="card logi-card">
        <h3>국가별 수출금액(원) <small>업체에는 보이지 않습니다</small></h3>
        <p class="logi-note">SAP에서 내려받은 물류비 파일을 그대로 올리면 수출금액이 채워집니다. 올린 자료는 자료 관리의 월별 SAP 물류비에도 저장됩니다.</p>
        <label class="btn btn-sm btn-primary">SAP 파일 올리기<input type="file" id="logi-sap-file" accept=".xlsx,.csv" hidden></label>
        <p class="logi-note">${data.sapCount ? `${monthLabel(month)}은 SAP 파일에서 ${data.sapCount}개 국가를 가져왔습니다. 가져온 국가는 아래에서 고쳐도 SAP 값이 쓰입니다.` : '파일이 없으면 "국가명 / 금액" 두 열을 아래에 붙여넣고 저장할 수도 있습니다.'}</p>
        <textarea id="logi-amounts" class="form-input" rows="6" aria-label="국가별 수출금액">${Object.entries(data.exportAmounts).map(([c, a]) => `${c}\t${won(a)}`).join('\n')}</textarea>
        <button class="btn btn-sm btn-primary" id="logi-save-amounts">수출금액 저장</button>
      </div>`;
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
          await sendEmailApi(to, subject, `<p>${esc(v.name)} 담당자님,</p><p>${body}</p><p><a href="${location.origin}/#/logi-input">물류비 입력 화면 열기</a></p>`, true);
        }
      }
    }, '메일을 보냈습니다.');
  }

  async function exportFile(type) {
    let query = '';
    if (type !== 'zip' && !data.summary.ready) {
      const reason = prompt('미제출 또는 확인 필요 업체가 있습니다. 그래도 내보내려면 사유를 적어 주세요.\n(제출 완료된 업체 금액만 들어갑니다)');
      if (!reason?.trim()) return;
      query = `?reason=${encodeURIComponent(reason.trim())}`;
    }
    await run(() => logiDownload(`/admin/export/${month}/${type}${query}`, `${type}_${month}`));
  }

  async function showDetail(vendor) {
    await run(async () => {
      const d = await logiGet(`/admin/vendor/${vendor.id}/${month}`);
      const body = showModal({
        title: `${esc(vendor.name)} · ${monthLabel(month)}`,
        content: `<div class="logi-scroll"><table class="data-table logi-table">
            <thead><tr><th>국가</th><th>해상 비용</th><th>AIR 비용</th><th>해상 B/L</th><th>AIR B/L</th></tr></thead>
            <tbody>${d.saved ? d.rows.map(r => `<tr><td>${esc(r.country)}</td><td class="logi-right">${won(r.sea_cost)}</td><td class="logi-right">${won(r.air_cost)}</td><td class="logi-right">${won(r.sea_bl)}</td><td class="logi-right">${won(r.air_bl)}</td></tr>`).join('') : '<tr><td colspan="5">입력한 내용이 없습니다.</td></tr>'}</tbody>
          </table></div>
          <ul class="logi-files">${d.files.map(f => `<li><button class="logi-link" data-open="${f.id}" data-name="${esc(f.filename)}">${esc(f.filename)}</button></li>`).join('')}</ul>`
      });
      body.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () =>
        run(() => logiDownload(`/files/${b.dataset.open}`, b.dataset.name))));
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
    each('rewrite', id => sendMails([find(id)], `[애터미] ${monthLabel(month)} 물류비 재작성 요청`, `${monthLabel(month)} 물류비 입력 내용을 확인하고 다시 작성해 주세요.`));
    container.querySelector('#logi-remind').addEventListener('click', () =>
      sendMails(targets().filter(v => v.status !== 'submitted'), `[애터미] ${monthLabel(month)} 물류비 제출 요청`, `${monthLabel(month)} 물류비와 인보이스를 제출해 주세요.`));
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
