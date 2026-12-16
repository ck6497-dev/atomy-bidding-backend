// 과거 내역 조회, 기타 비용, 자료 관리
import { logiGet, logiSend, logiUpload, logiDownload, esc, won, monthLabel } from '../../logiApi.js';
import { run } from './index.js';

const SAP = ['판매처', '판매처명', '국가', '국가명', '월', '수출금액', '해상포워딩 비용', '항공운송 비용', '포워딩 비용 합계', '해상BL 건수', 'AIR BL 건수', '물류비 비율'];
const VENDOR = ['월', '업체', '해상', 'AIR', '합계', '해상 B/L', 'AIR B/L'];
const SHIPMENT = ['선적상태', '판매처', '판매처명', '판매오더', '고객P/ONo.(차수)', '오더생성일', '최종선적일', 'ETD', 'ETA', '발주경과일', '자재코드', '고객자재', '자재명', '오더수량', '출고수량', '수출가', '수출통화', '구매오더단가', '구매통화', '공급업체', '미납수량', '단위', '납품요청일', '운송방법'];
const TEXT = ['선적상태', '판매오더', '자재코드', '고객P/ONo.(차수)', '판매처', '판매처명', '국가', '국가명', '월', '업체', '물류코드', '제품명'];
const cell = (col, v) => {
  if (v === null || v === undefined || v === '') return '<td></td>';
  return typeof v === 'number' && !TEXT.includes(col) ? `<td class="logi-right">${v.toLocaleString('en-US')}</td>` : `<td>${esc(v)}</td>`;
};
const table = (cols, rows, empty = '자료가 없습니다.') => `<div class="logi-scroll"><table class="data-table logi-table logi-compact">
  <thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(r => `<tr>${cols.map(c => cell(c, r[c])).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}">${empty}</td></tr>`}</tbody></table></div>`;

export async function renderHistory(container) {
  const meta = await logiGet('/meta');
  let from = `${meta.lastMonth.slice(0, 4)}-01`, to = meta.lastMonth, view = 'raw', filter = '', page = 0, data;
  const load = async () => { data = await logiGet(`/history?from=${from}&to=${to}`); page = 0; render(); };

  // 월별 취합표: 국가 × 월 합계
  function pivot(rows) {
    const months = [...new Set(rows.map(r => r.월))].sort();
    const names = [...new Set(rows.map(r => r.국가명))];
    const out = names.map(n => Object.fromEntries([['국가명', n], ...months.map(m => [m, rows.filter(r => r.국가명 === n && r.월 === m).reduce((t, r) => t + (r['포워딩 비용 합계'] || 0), 0)])]));
    return { cols: ['국가명', ...months], rows: out };
  }

  function render() {
    const match = r => !filter || r.국가명 === filter || r.region === filter;
    const raw = data.raw.filter(match);
    const current = view === 'vendor' ? { cols: VENDOR, rows: data.vendors } : view === 'pivot' ? pivot(raw) : { cols: SAP, rows: raw };
    const pages = Math.max(1, Math.ceil(current.rows.length / 50));
    const sum = (rows, k) => rows.reduce((t, r) => t + (r[k] || 0), 0);
    const total = view === 'vendor' ? sum(data.vendors, '합계') : sum(raw, '포워딩 비용 합계');
    const missing = [...new Set(data.raw.filter(r => r.source !== 'SAP').map(r => r.월))];
    const options = [...new Set(data.raw.flatMap(r => [r.region, r.국가명]))].filter(Boolean);
    container.innerHTML = `
      <div class="page-header"><h2>📚 과거 내역 조회</h2></div>
      <div class="card logi-card logi-actions">
        <label>시작 <input type="month" class="form-input logi-month" id="h-from" value="${from}"></label>
        <label>끝 <input type="month" class="form-input logi-month" id="h-to" value="${to}"></label>
        ${[['raw', 'RAW'], ['pivot', '월별 취합표'], ['vendor', '업체별 물류비']].map(([k, l]) => `<button class="btn btn-sm ${view === k ? 'btn-primary' : 'btn-secondary'}" data-view="${k}">${l}</button>`).join('')}
        ${view !== 'vendor' ? `<select class="form-select logi-month" id="h-filter" aria-label="국가·권역"><option value="">전체 국가·권역</option>${options.map(o => `<option ${o === filter ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>` : ''}
        <button class="btn btn-sm btn-secondary" data-download="sap">SAP 형식 엑셀</button>
        <button class="btn btn-sm btn-secondary" data-download="raw">대시보드용 RAW</button>
      </div>
      ${missing.length ? `<p class="logi-note">SAP 미업로드 월(업체 제출 합계를 임시로 표시): ${missing.join(', ')}</p>` : ''}
      <div class="card logi-card">
        ${table(current.cols, current.rows.slice(page * 50, (page + 1) * 50))}
        <div class="logi-line logi-strong"><span>비용 합계 ${won(total)}원</span>
          <span class="logi-actions"><button class="btn btn-sm btn-secondary" id="h-prev" ${page === 0 ? 'disabled' : ''}>이전</button> ${page + 1} / ${pages}
          <button class="btn btn-sm btn-secondary" id="h-next" ${page + 1 >= pages ? 'disabled' : ''}>다음</button></span></div>
      </div>`;
    const on = (sel, type, fn) => container.querySelector(sel)?.addEventListener(type, fn);
    on('#h-from', 'change', e => { from = e.target.value || from; run(load); });
    on('#h-to', 'change', e => { to = e.target.value || to; run(load); });
    on('#h-filter', 'change', e => { filter = e.target.value; page = 0; render(); });
    on('#h-prev', 'click', () => { page--; render(); });
    on('#h-next', 'click', () => { page++; render(); });
    container.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { view = b.dataset.view; page = 0; render(); }));
    container.querySelectorAll('[data-download]').forEach(b => b.addEventListener('click', () =>
      run(() => logiDownload(`/history/export?from=${from}&to=${to}&format=${b.dataset.download}`, '내역.xlsx'))));
  }
  await run(load);
}

export async function renderExtra(container, me) {
  const meta = await logiGet('/meta');
  const canEdit = me.perms.extra.includes('e');
  let month = meta.lastMonth, items;
  const load = async () => { items = await logiGet(`/extra/${month}`); render(); };
  const off = canEdit ? '' : 'disabled';

  function render() {
    container.innerHTML = `
      <div class="page-header"><h2>🧮 ${monthLabel(month)} 기타 비용 입력</h2><input type="month" class="form-input logi-month" id="x-month" value="${month}" max="${meta.lastMonth}"></div>
      <p class="logi-note">관세사 비용은 관세사 업체가, 수출창고 물류비는 판토스가 각자 입력 화면에서 넣습니다. 여기는 나머지 항목입니다.</p>
      <div class="card logi-card"><div class="logi-scroll"><table class="data-table logi-table">
        <thead><tr><th>항목</th><th>거래처</th><th>금액(원, 부가세 포함)</th><th>증빙 파일</th><th>물류비율에 포함</th><th></th></tr></thead>
        <tbody>${items.map((i, n) => `<tr>
          <th scope="row">${esc(i.name)}</th>
          <td><input class="form-input" data-vendor="${n}" value="${esc(i.vendor)}" ${off}></td>
          <td><input class="logi-num" inputmode="numeric" data-amount="${n}" value="${won(i.amount)}" ${off} aria-label="${esc(i.name)} 금액"></td>
          <td>${i.filename ? `<button class="logi-link" data-open="${i.id}" data-name="${esc(i.filename)}">${esc(i.filename)}</button> ` : ''}${canEdit ? `<label class="btn btn-sm btn-secondary">올리기<input type="file" data-file="${i.id}" accept=".pdf,.xlsx,.xls,.jpg,.jpeg,.png" hidden></label>` : ''}</td>
          <td><input type="checkbox" data-include="${n}" ${i.include_ratio ? 'checked' : ''} ${off}></td>
          <td>${canEdit ? `<button class="btn-icon" data-remove="${i.id}" aria-label="${esc(i.name)} 항목 숨기기">✕</button>` : ''}</td></tr>`).join('')}</tbody>
      </table></div>
      ${canEdit ? '<div class="logi-actions"><button class="btn btn-sm btn-secondary" id="x-add">+ 항목 추가</button><button class="btn btn-primary" id="x-save">저장</button></div>' : ''}</div>`;
    const each = (sel, type, fn) => container.querySelectorAll(sel).forEach(el => el.addEventListener(type, () => fn(el)));
    const save = () => logiSend('PUT', `/extra/${month}`, { items });
    each('#x-month', 'change', el => { month = el.value || meta.lastMonth; run(load); });
    each('[data-vendor]', 'input', el => { items[el.dataset.vendor].vendor = el.value; });
    each('[data-amount]', 'input', el => {
      const clean = el.value.replace(/[^\d]/g, '');
      items[el.dataset.amount].amount = clean === '' ? null : Number(clean);
      el.value = won(items[el.dataset.amount].amount);
    });
    each('[data-include]', 'change', el => { items[el.dataset.include].include_ratio = el.checked; });
    each('#x-save', 'click', () => run(save, '저장했습니다.'));
    each('#x-add', 'click', async () => {
      const name = prompt('새 항목 이름');
      if (name?.trim() && await run(async () => { await save(); await logiSend('POST', '/extra-items', { name }); })) await run(load);
    });
    each('[data-remove]', 'click', async el => {
      if (confirm('이 항목을 숨길까요? 지난 기록은 남습니다.') && await run(async () => { await save(); await logiSend('DELETE', `/extra-items/${el.dataset.remove}`); })) await run(load);
    });
    each('[data-file]', 'change', async el => {
      if (!el.files[0]) return;
      if (await run(async () => { await save(); await logiUpload(`/extra/${month}/file/${el.dataset.file}?name=${encodeURIComponent(el.files[0].name)}`, el.files[0]); }, '업로드 완료')) await run(load);
    });
    each('[data-open]', 'click', el => run(() => logiDownload(`/extra/${month}/file/${el.dataset.open}`, el.dataset.name)));
  }
  await run(load);
}

export async function renderData(container, me) {
  const TABS = [['sap', '① 월별 SAP 물류비', 'SAP 월별 물류비 올리기'], ['shipment', '② 선적진행현황', '선적진행현황 올리기'], ['packing', '③ 팔레트 패킹정보', '패킹정보 올리기']].filter(([k]) => me.perms[k]);
  let tab = TABS[0][0], data, preview = null, file = null, search = '';
  const load = async () => {
    preview = file = null;
    data = await logiGet(`/data/${tab}`);
    render();
  };

  function render() {
    const head = `<div class="page-header"><h2>🗂️ 자료 관리</h2></div>
      <nav class="logi-tabs">${TABS.map(([k, l]) => `<a href="#" data-tab="${k}" class="${k === tab ? 'active' : ''}">${l}</a>`).join('')}</nav>`;
    const rows = data.rows.filter(r => !search || Object.values(r).some(v => String(v ?? '').toLowerCase().includes(search.toLowerCase())));
    const cols = tab === 'sap' ? SAP : tab === 'shipment' ? SHIPMENT.filter(c => !data.rows.length || data.rows.some(r => c in r)) : [...new Set(['물류코드', '팔레트당수량', ...data.rows.flatMap(Object.keys)])];
    container.innerHTML = `${head}
      ${tab === 'shipment' ? '<p class="logi-note">SAP에서 내려받은 파일을 그대로 올리면 됩니다. 판매오더와 자재코드가 같은 건은 새 값으로 고치고, 없던 건은 추가합니다.</p>' : ''}
      <div class="card logi-card">
        <div class="logi-card-head">
          <span>${data.last ? `마지막으로 올린 자료: ${esc(data.last.filename)} · ${esc(data.last.by_email)} · ${new Date(data.last.at).toLocaleString('ko-KR')}` : '아직 올린 자료가 없습니다.'} · ${won(data.count)}행</span>
          <span class="logi-actions">
            ${data.canEdit ? `<label class="btn btn-primary">${TABS.find(t => t[0] === tab)[2]}<input type="file" id="d-file" accept=".xlsx,.csv" hidden></label>` : ''}
            <button class="btn btn-sm btn-secondary" id="d-export">엑셀로 내려받기</button>
            ${data.canEdit && data.last ? '<button class="btn btn-sm btn-danger" id="d-undo">마지막 업로드 되돌리기</button>' : ''}
          </span>
        </div>
      </div>
      ${preview ? `<div class="card logi-card"><h3>올리기 미리보기 · ${esc(file.name)}</h3>
        <p><span class="logi-chip ok">새 행 ${won(preview.added)}</span><span class="logi-chip wait">바뀌는 행 ${won(preview.changed)}</span><span class="logi-chip">같은 행 ${won(preview.same)}</span><span class="logi-chip problem">오류 ${won(preview.errorCount)}</span></p>
        ${preview.errors.length ? `<p class="logi-error">${preview.errors.map(esc).join('<br>')}<br><small>오류 행은 반영하지 않습니다.</small></p>` : ''}
        ${preview.sample.length ? `<table class="data-table logi-table logi-compact"><thead><tr><th>행</th><th>바뀐 내용 (전 → 후)</th></tr></thead><tbody>${preview.sample.map(s => `<tr><td>${esc(s.key)}</td><td>${Object.keys(s.after).filter(k => String(s.before[k] ?? '') !== String(s.after[k] ?? '')).map(k => `${esc(k)}: ${esc(s.before[k])} → <b>${esc(s.after[k])}</b>`).join(', ')}</td></tr>`).join('')}</tbody></table>` : ''}
        ${preview.oldOverwrite ? '<label class="logi-error"><input type="checkbox" id="d-old"> 오래된 달을 덮어쓰는 것을 확인했습니다</label>' : ''}
        <div class="logi-actions"><button class="btn btn-primary" id="d-apply">반영</button><button class="btn btn-secondary" id="d-cancel">취소</button></div></div>` : ''}
      <div class="card logi-card">
        <input class="form-input" id="d-search" placeholder="검색" value="${esc(search)}">
        ${table(cols, rows.slice(0, 200))}
        ${data.count > 200 ? '<p class="logi-note">화면에는 일부만 보입니다. 전체는 엑셀로 내려받아 주세요.</p>' : ''}
      </div>`;
    bindTabs();
    const on = (sel, type, fn) => container.querySelector(sel)?.addEventListener(type, fn);
    const url = extra => `/data/${tab}/upload?name=${encodeURIComponent(file.name)}${extra}`;
    on('#d-file', 'change', e => {
      file = e.target.files[0];
      if (file) run(async () => { preview = await logiUpload(url(''), file); render(); });
    });
    on('#d-apply', 'click', async () => {
      const old = container.querySelector('#d-old')?.checked ? '&old=1' : '';
      if (await run(() => logiUpload(url(`&apply=1${old}`), file), '반영했습니다.')) await run(load);
    });
    on('#d-cancel', 'click', () => { preview = file = null; render(); });
    on('#d-export', 'click', () => run(() => logiDownload(`/data/${tab}/export`, `${tab}.xlsx`)));
    on('#d-undo', 'click', async () => {
      if (confirm('마지막 업로드를 되돌릴까요?') && await run(() => logiSend('POST', `/data/${tab}/undo`), '되돌렸습니다.')) await run(load);
    });
    on('#d-search', 'change', e => { search = e.target.value; render(); });
  }
  const bindTabs = () => container.querySelectorAll('[data-tab]').forEach(a => a.addEventListener('click', e => {
    e.preventDefault(); tab = a.dataset.tab; search = ''; run(load);
  }));
  await run(load);
}
