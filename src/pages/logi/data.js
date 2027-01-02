// 과거 내역 조회, 기타 비용, 자료 관리
import { logiGet, logiSend, logiUpload, logiDownload, esc, won, monthLabel, ym, thisYm } from '../../logiApi.js';
import { run } from './index.js';
import { excelGrid } from './grid.js';
import { showToast } from '../../components/Toast.js';

const SAP = ['판매처', '판매처명', '국가', '국가명', '월', '수출금액', '해상포워딩 비용', '항공운송 비용', '포워딩 비용 합계', '해상BL 건수', 'AIR BL 건수', '물류비 비율'];
const VENDOR = ['월', '업체', '구분', '해상', 'AIR', '합계', '해상 B/L', 'AIR B/L'];
const SHIPMENT = ['선적상태', '판매처', '판매처명', '판매오더', '고객P/ONo.(차수)', '오더생성일', '최종선적일', 'ETD', 'ETA', '발주경과일', '자재코드', '고객자재', '자재명', '오더수량', '출고수량', '수출가', '수출통화', '구매오더단가', '구매통화', '공급업체', '미납수량', '단위', '납품요청일', '운송방법'];
const TEXT = ['선적상태', '판매오더', '자재코드', '고객P/ONo.(차수)', '판매처', '판매처명', '국가', '국가명', '월', '업체', '구분', '물류코드', '제품명'];
const cell = (col, v) => {
  if (v === null || v === undefined || v === '') return '<td></td>';
  return typeof v === 'number' && !TEXT.includes(col) ? `<td class="logi-right">${v.toLocaleString('en-US')}</td>` : `<td>${esc(v)}</td>`;
};
const table = (cols, rows, empty = '자료가 없습니다.') => `<div class="logi-scroll"><table class="logi-table logi-compact">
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
      <div class="logi-title"><h1>과거 내역 조회</h1><span class="logi-note" style="margin:0">담당자 전용 · 업체 계정에는 이 메뉴가 보이지 않습니다</span></div>
      <section class="logi-card logi-filter">
        <label>시작<input type="month" class="form-input logi-auto" id="h-from" value="${from}"></label>
        <label>끝<input type="month" class="form-input logi-auto" id="h-to" value="${to}"></label>
        <div class="logi-label">보기<span class="logi-segment">${[['raw', 'RAW'], ['pivot', '월별 취합표'], ['vendor', '업체별 물류비']].map(([k, l]) => `<button class="${view === k ? 'active' : ''}" data-view="${k}">${l}</button>`).join('')}</span></div>
        ${view !== 'vendor' ? `<label>국가·권역<select class="form-select logi-auto" id="h-filter"><option value="">전체</option>${options.map(o => `<option ${o === filter ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>` : ''}
        <span class="logi-push"><button class="logi-textbtn" data-download="raw">대시보드용 RAW</button><button class="btn btn-primary" data-download="sap">엑셀로 내려받기</button></span>
      </section>
      ${missing.length ? `<p class="logi-note">SAP 미업로드 월(업체 제출 합계를 임시로 표시): ${missing.join(', ')}</p>` : ''}
      <section class="logi-card">
        <div class="logi-card-head"><h3>${{ raw: 'RAW', pivot: '월별 취합표', vendor: '업체별 물류비' }[view]}</h3>${view === 'raw' ? '<span class="logi-note" style="margin:0">SAP에서 내려받은 화면 그대로 · 한 행은 한 판매처의 한 달입니다</span>' : ''}</div>
        ${table(current.cols, current.rows.slice(page * 50, (page + 1) * 50))}
        <div class="logi-line"><b>비용 합계 ${won(total)}원</b>
          <span class="logi-actions"><button class="logi-textbtn" id="h-prev" ${page === 0 ? 'disabled' : ''}>이전</button> ${page + 1} / ${pages}
          <button class="logi-textbtn" id="h-next" ${page + 1 >= pages ? 'disabled' : ''}>다음</button></span></div>
      </section>`;
    const on = (sel, type, fn) => container.querySelector(sel)?.addEventListener(type, fn);
    on('#h-from', 'change', e => { from = e.target.value || from; run(load); });
    on('#h-to', 'change', e => { to = e.target.value || to; run(load); });
    on('#h-filter', 'change', e => { filter = e.target.value; page = 0; render(); });
    on('#h-prev', 'click', () => { page--; render(); });
    on('#h-next', 'click', () => { page++; render(); });
    container.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { view = b.dataset.view; page = 0; render(); }));
    container.querySelectorAll('[data-download]').forEach(b => b.addEventListener('click', () =>
      run(() => logiDownload(`/history/export?from=${from}&to=${to}&format=${b.dataset.download}`, '내역.xlsx', `${ym(from)}-${ym(to)}_과거내역_${b.dataset.download === 'sap' ? 'SAP형식' : 'RAW'}.xlsx`))));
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
      <div class="logi-title"><h1>기타 비용 입력</h1><input type="month" class="form-input logi-auto" id="x-month" value="${month}" max="${meta.lastMonth}" aria-label="월 선택"><span class="logi-note" style="margin:0">담당자 전용 · 금액과 인보이스는 항목별로 입력합니다</span></div>
      <section class="logi-card">
        <div class="logi-card-head"><h3>물류비 외 항목</h3><span class="logi-note" style="margin:0">항목은 아래에서 추가할 수 있습니다</span></div>
        <div class="logi-guide"><b>엑셀처럼 입력</b><span>↓ 또는 Enter 아래 칸</span><span>→ ← 옆 칸</span><span>엑셀에서 복사해 붙여넣기 가능</span><span>숫자만 입력, 쉼표는 자동</span></div>
        <div class="logi-scroll"><table class="logi-table logi-sheet">
          <thead><tr><th>항목</th><th>거래처</th><th class="logi-right">금액(원, 부가세 포함)</th><th>증빙 파일</th><th>물류비율 계산에 포함</th></tr></thead>
          <tbody>${items.map((i, n) => `<tr>
            <th scope="row">${esc(i.name)}${canEdit ? ` <button class="btn-icon" data-remove="${i.id}" aria-label="${esc(i.name)} 항목 숨기기" title="이 항목 숨기기">✕</button>` : ''}</th>
            <td><input class="logi-g text" data-row="${n}" data-col="0" data-vendor="${n}" value="${esc(i.vendor)}" ${off} aria-label="${esc(i.name)} 거래처"></td>
            <td><input class="logi-g" inputmode="numeric" data-row="${n}" data-col="1" data-amount="${n}" value="${won(i.amount)}" ${off} aria-label="${esc(i.name)} 금액"></td>
            <td class="logi-label">${i.filename ? `<button class="logi-link" data-open="${i.id}" data-name="${esc(i.filename)}">${esc(i.filename)}</button> ` : ''}${canEdit ? `<label class="logi-textbtn">${i.filename ? '교체' : '올리기'}<input type="file" data-file="${i.id}" accept=".pdf,.xlsx,.xls,.jpg,.jpeg,.png" hidden></label>` : ''}</td>
            <td class="logi-label"><label><input type="checkbox" data-include="${n}" ${i.include_ratio ? 'checked' : ''} ${off}> <span class="logi-pill ${i.include_ratio ? 'green' : ''}">${i.include_ratio ? '포함' : '포함 안 함'}</span></label></td></tr>`).join('')}</tbody>
        </table></div>
        ${canEdit ? '<div class="logi-line"><button class="logi-textbtn" id="x-add">+ 항목 추가</button><button class="btn btn-primary" id="x-save">저장</button></div>' : ''}
      </section>
      <section class="logi-card"><h3>입력 현황</h3><p class="logi-note" style="margin:0">관세사 2곳(세인, 뮤추얼)은 비딩 툴 계정으로 직접 입력합니다. 판토스 부산 물류의 위탁 수수료는 그 업체 계정에서 직접 입력합니다.</p></section>`;
    const each = (sel, type, fn) => container.querySelectorAll(sel).forEach(el => el.addEventListener(type, () => fn(el)));
    const save = () => logiSend('PUT', `/extra/${month}`, { items });
    excelGrid(container, (target, value) => { target.value = value; target.dispatchEvent(new Event('input')); });
    each('#x-month', 'change', el => { month = el.value || meta.lastMonth; run(load); });
    each('[data-vendor]', 'input', el => { items[el.dataset.vendor].vendor = el.value; });
    each('[data-amount]', 'input', el => {
      const clean = el.value.replace(/[^\d]/g, '');
      items[el.dataset.amount].amount = clean === '' ? null : Number(clean);
      el.value = won(items[el.dataset.amount].amount);
    });
    each('[data-include]', 'change', el => { items[el.dataset.include].include_ratio = el.checked; render(); });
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
    each('[data-open]', 'click', el => run(() => logiDownload(`/extra/${month}/file/${el.dataset.open}`, el.dataset.name, `${ym(month)}_${el.dataset.name}`)));
  }
  await run(load);
}

export async function renderData(container, me) {
  const TABS = [['sap', '월별 SAP 물류비', 'SAP 월별 물류비 올리기'], ['vendor', '업체별 물류비', '업체별 물류비 올리기'], ['shipment', '선적진행현황', '선적진행현황 올리기'], ['packing', '팔레트 패킹정보', '패킹정보 올리기']].filter(([k]) => me.perms[k === 'vendor' ? 'sap' : k]);
  const showProducts = !!(me.perms.shipment || me.perms.packing);
  const title = key => TABS.find(t => t[0] === key)[1];
  let tab = TABS[0][0], data = {}, products = null, preview = null, file = null, target = null, search = '';
  let status = '신규', recent = false;
  const picked = new Set();

  const load = async () => {
    preview = file = target = null;
    picked.clear();
    await Promise.all(TABS.map(async ([k]) => { data[k] = await logiGet(`/data/${k}`); }));
    if (showProducts) products = await logiGet('/new-products');
    render();
  };
  const url = extra => `/data/${target}/upload?name=${encodeURIComponent(file.name)}${extra}`;

  function card([key, name, label]) {
    const d = data[key];
    const range = d.range?.first ? `${d.range.first.trim()} ~ ${d.range.last.trim()} · ` : '';
    return `<section class="logi-card">
      <h3>${name}</h3>
      <div class="logi-sub">${d.last ? `마지막으로 올린 자료: ${new Date(d.last.at).toLocaleDateString('ko-KR')} · ${esc(d.last.by_email)}<br>${esc(d.last.filename)}` : '아직 올린 자료가 없습니다.'}</div>
      <div>${range}${won(d.count)}${key === 'packing' ? '개 제품 등록' : '행'}</div>
      ${d.uploads.length ? `<details><summary class="logi-label">올린 기록 ${d.uploads.length}건</summary>${d.uploads.map(u => `<div class="logi-sub"><b>${new Date(u.at).toLocaleDateString('ko-KR')}</b>${u.period ? ` · 자료 기간 ${esc(u.period)}` : ''}<br>${esc(u.filename)}<br>새 행 ${won(u.added)} · 바뀐 행 ${won(u.changed)} · 같은 행 ${won(u.same)}</div>`).join('')}</details>` : ''}
      ${d.canEdit && key !== 'packing' ? '<div class="logi-sub">처음에는 전체 기간을, 다음부터는 최근 3개월 파일만 올리면 됩니다. 겹치는 행은 새 값으로 바뀌고 중복되지 않습니다.</div>' : ''}
      ${d.canEdit ? `<label class="btn btn-primary">${label}<input type="file" data-upload="${key}" accept=".xlsx,.csv" hidden></label>` : ''}
      <button class="btn btn-secondary" data-export="${key}">엑셀로 내려받기</button>
      ${d.canEdit && d.last ? `<button class="logi-textbtn logi-error" data-undo="${key}">마지막 업로드 되돌리기</button>` : ''}
    </section>`;
  }

  function previewCard() {
    if (!preview) return '';
    const chip = (cls, text) => `<span class="logi-pill ${cls}">${text}</span>`;
    return `<section class="logi-card">
      <div class="logi-card-head"><h3>올리기 미리보기</h3><span class="logi-note" style="margin:0">${title(target)} · ${esc(file.name)}${preview.period ? ` · 자료 기간 ${esc(preview.period)}` : ''}</span>
        <span class="logi-push logi-actions"><button class="btn btn-sm btn-primary" id="d-apply">반영</button><button class="btn btn-sm btn-secondary" id="d-cancel">취소</button></span></div>
      <div class="logi-tags">${chip('green', `새 행 ${won(preview.added)}`)}${chip('yellow', `바뀌는 행 ${won(preview.changed)}`)}${chip('', `같은 행 ${won(preview.same)}`)}${chip('red', `오류 ${won(preview.errorCount)}`)}${preview.skipped ? chip('yellow', `이번 달 자료 ${won(preview.skipped)}행은 아직 진행 중이라 건너뜀`) : ''}${chip('blue', `이번 파일에 없는 기존 행 ${won(preview.missing)} (삭제하지 않습니다)`)}</div>
      ${preview.errors.length ? `<p class="logi-error">${preview.errors.map(esc).join('<br>')}<br><small>오류 행은 반영하지 않습니다.</small></p>` : ''}
      ${preview.sample.length ? `<table class="logi-table logi-compact"><thead><tr><th>행</th><th>바뀐 내용 (전 → 후)</th></tr></thead><tbody>${preview.sample.map(s => `<tr><td>${esc(s.key)}</td><td>${Object.keys(s.after).filter(k => String(s.before[k] ?? '') !== String(s.after[k] ?? '')).map(k => `${esc(k)}: ${esc(s.before[k])} → <b>${esc(s.after[k])}</b>`).join(', ')}</td></tr>`).join('')}</tbody></table>` : ''}
      ${preview.oldOverwrite ? '<label class="logi-error"><input type="checkbox" id="d-old"> 오래된 달을 덮어쓰는 것을 확인했습니다</label>' : ''}
    </section>`;
  }

  function shownProducts() {
    const since = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 7);
    return products.list.filter(p => p.status === status && (!recent || p.last >= since));
  }

  function productCard() {
    if (!products) return '';
    const count = s => products.list.filter(p => p.status === s).length;
    const rows = shownProducts();
    return `<section class="logi-card">
      <div class="logi-card-head"><h3>신규 제품 (패킹정보 필요)</h3><span class="logi-note" style="margin:0">선적진행현황에는 있고 팔레트 패킹정보에는 없는 물류코드</span>
        <span class="logi-push logi-actions"><button class="btn btn-sm btn-secondary" id="p-export">신규 제품 목록 엑셀 내려받기</button>
        ${data.packing?.canEdit ? '<label class="btn btn-sm btn-primary">패킹정보 올리기<input type="file" data-upload="packing" accept=".xlsx,.csv" hidden></label>' : ''}</span></div>
      ${products.hasPacking ? '' : '<p class="logi-note">아직 패킹정보를 올리지 않아 선적된 모든 물류코드가 신규로 보입니다.</p>'}
      <div class="logi-tags">${['신규', '요청함', '등록 완료', '해당 없음'].map(s => `<button class="logi-pill ${status === s ? 'blue' : ''}" data-status="${s}">${s} ${count(s)}</button>`).join('')}
        <label style="margin-left:8px"><input type="checkbox" id="p-recent" ${recent ? 'checked' : ''}> 최근 12개월 선적만</label></div>
      <div class="logi-scroll"><table class="logi-table"><thead><tr><th></th><th>물류코드</th><th>제품명</th><th>처음 선적</th><th>최근 선적</th><th class="logi-right">선적 건수</th><th class="logi-right">총 수량</th><th>관련 국가</th><th>상태</th></tr></thead>
        <tbody>${rows.slice(0, 200).map(p => `<tr><td>${products.canEdit && p.status !== '등록 완료' ? `<input type="checkbox" data-code="${esc(p.code)}" ${picked.has(p.code) ? 'checked' : ''} aria-label="${esc(p.code)} 선택">` : ''}</td>
          <td>${esc(p.code)}</td><td>${esc(p.name)}</td><td>${p.first}</td><td>${p.last}</td><td class="logi-right">${won(p.count)}</td><td class="logi-right">${won(p.qty)}</td>
          <td>${p.countries.map(esc).join(', ')}</td><td><span class="logi-pill ${{ '신규': 'blue', '요청함': 'yellow', '등록 완료': 'green' }[p.status] || ''}">${p.status}</span></td></tr>`).join('') || '<tr><td colspan="9">해당하는 제품이 없습니다.</td></tr>'}</tbody></table></div>
      ${products.canEdit ? `<div class="logi-actions">${['요청함', '해당 없음', '신규'].filter(s => s !== status).map(s => `<button class="btn btn-sm btn-secondary" data-mark="${s}">선택한 제품을 "${s}"(으)로</button>`).join('')}</div>` : ''}
      <p class="logi-note" style="margin:8px 0 0">패킹정보를 올리면 해당 제품은 자동으로 등록 완료가 됩니다.${rows.length > 200 ? ' 화면에는 200개까지 보이며 전체는 엑셀로 받아 주세요.' : ''}</p>
    </section>`;
  }

  function listCard() {
    const d = data[tab];
    const rows = d.rows.filter(r => !search || Object.values(r).some(v => String(v ?? '').toLowerCase().includes(search.toLowerCase())));
    const cols = tab === 'sap' ? SAP : tab === 'vendor' ? ['업체', '구분', '월', '금액'] : tab === 'shipment' ? SHIPMENT.filter(c => !d.rows.length || d.rows.some(r => c in r)) : [...new Set(['물류코드', '팔레트당수량', ...d.rows.flatMap(Object.keys)])];
    return `<section class="logi-card">
      <div class="logi-card-head"><h3>올린 자료 보기</h3><span class="logi-segment">${TABS.map(([k, l]) => `<button class="${k === tab ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}</span>
        <input class="form-input logi-auto logi-push" id="d-search" placeholder="검색" value="${esc(search)}"></div>
      ${table(cols, rows.slice(0, 50))}
      ${d.count > 50 ? '<p class="logi-note">화면에는 일부만 보입니다. 전체는 엑셀로 내려받아 주세요.</p>' : ''}
    </section>`;
  }

  function render() {
    container.innerHTML = `
      <div class="logi-title"><h1>자료 관리</h1><span class="logi-note" style="margin:0">SAP에서 내려받은 자료와 팔레트 패킹정보를 올려 쌓아 둡니다 · 업체는 볼 수 없습니다</span></div>
      <div class="logi-three">${TABS.map(card).join('')}</div>
      ${previewCard()}${productCard()}${listCard()}`;
    const on = (sel, type, fn) => container.querySelectorAll(sel).forEach(el => el.addEventListener(type, e => fn(el, e)));
    on('[data-upload]', 'change', el => {
      if (!el.files[0]) return;
      file = el.files[0]; target = el.dataset.upload;
      showToast('파일을 읽는 중입니다. 큰 파일은 1~2분 걸릴 수 있으니 기다려 주세요.', 'info');
      run(async () => { preview = await logiUpload(url(''), file); render(); container.querySelector('#d-apply')?.scrollIntoView({ block: 'center' }); });
    });
    on('#d-apply', 'click', async () => {
      const old = container.querySelector('#d-old')?.checked ? '&old=1' : '';
      container.querySelector('#d-apply').disabled = true;
      showToast('저장하는 중입니다. 창을 닫지 말고 기다려 주세요.', 'info');
      if (await run(() => logiUpload(url(`&apply=1${old}`), file), '반영했습니다.')) await run(load);
      else render();
    });
    on('#d-cancel', 'click', () => { preview = file = target = null; render(); });
    on('[data-export]', 'click', el => run(() => logiDownload(`/data/${el.dataset.export}/export`, `${el.dataset.export}.xlsx`, `${thisYm()}_${{ sap: 'SAP물류비', shipment: '선적진행현황', packing: '패킹정보', vendor: '업체별물류비' }[el.dataset.export] || el.dataset.export}.xlsx`)));
    on('[data-undo]', 'click', async el => {
      if (confirm(`${title(el.dataset.undo)}의 마지막 업로드를 되돌릴까요?`) && await run(() => logiSend('POST', `/data/${el.dataset.undo}/undo`), '되돌렸습니다.')) await run(load);
    });
    on('[data-tab]', 'click', el => { tab = el.dataset.tab; search = ''; render(); });
    on('#d-search', 'change', el => { search = el.value; render(); });
    on('[data-status]', 'click', el => { status = el.dataset.status; picked.clear(); render(); });
    on('#p-recent', 'change', el => { recent = el.checked; picked.clear(); render(); });
    on('[data-code]', 'change', el => { if (el.checked) picked.add(el.dataset.code); else picked.delete(el.dataset.code); });
    on('[data-mark]', 'click', async el => {
      if (!picked.size) return alert('제품을 먼저 선택해 주세요.');
      if (await run(() => logiSend('PUT', '/new-products/status', { codes: [...picked], status: el.dataset.mark }), '상태를 바꿨습니다.')) await run(load);
    });
    on('#p-export', 'click', () => run(() => logiDownload('/new-products/export', '신규제품.xlsx', `${thisYm()}_신규제품.xlsx`)));
  }
  await run(load);
}
