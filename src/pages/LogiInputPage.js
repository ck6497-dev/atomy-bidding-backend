// 업체용 월 물류비 입력 + 인보이스 업로드
import '../styles/logistics.css';
import { logiGet, logiSend, logiUpload, logiDownload, esc, won, monthLabel } from '../logiApi.js';
import { showToast } from '../components/Toast.js';
import { excelGrid } from './logi/grid.js';

const FEE_FORMS = {
  broker: { title: '1. 기타 비용', fields: [['co_fee', 'CO 발행수수료 합계'], ['decl_fee', '수출신고 수수료 합계'], ['etc_fee', '기타 금액']] },
  warehouse: { title: '1. 물류 운영 위탁 수수료', fields: [['sea_cost', '보관·입출고 등 물류 운영 위탁 수수료 총 합계금액']] }
};
const FIELDS = [['sea_cost', '해상 비용(원)'], ['air_cost', 'AIR 비용(원)'], ['sea_bl', '해상 B/L'], ['air_bl', 'AIR B/L']];
// 관세법인과 부산창고에는 창 제목, 메뉴, 화면 제목을 각자 이름으로 보여 준다
const NAMES = {
  broker: { menu: '관세법인 입력', heading: '관세법인 수수료' },
  warehouse: { menu: '부산창고 물류 운영 위탁 수수료 입력', heading: '부산창고 물류 운영 위탁 수수료' }
};
const BASE_TITLE = document.title;
function setTitles(fee) {
  document.title = NAMES[fee] ? `Atomy Bidding - ${NAMES[fee].menu}` : BASE_TITLE;
  const menu = document.querySelector('.sidebar-item[href="#/logi-input"] .sidebar-item-text');
  if (menu) menu.textContent = NAMES[fee]?.menu || '월 물류비';
}
const digits = v => String(v ?? '').replace(/[^\d]/g, '');

export async function renderLogiInputPage(container) {
  const meta = await logiGet('/meta');
  let month = meta.lastMonth;
  let data;
  let dirty = false;

  async function load() {
    data = await logiGet(`/my/${month}`);
    dirty = false;
    render();
  }

  const locked = () => data.status === 'submitted';
  const payload = () => ({ rows: data.rows, invoice_total: data.invoice_total });

  function cell(row, i, field, col) {
    return `<td><input class="logi-g" inputmode="numeric" data-row="${i}" data-col="${col}" data-field="${field}"
      value="${won(row[field])}" ${locked() ? 'readonly' : ''} aria-label="${esc(row.country)} ${FIELDS[col][1]}"></td>`;
  }

  // 관세사와 부산창고는 인보이스 대신 거래명세서를 받는다
  const docName = () => data.fee ? '거래명세서' : '인보이스';

  // 관세사·물류센터: 국가 표 대신 수수료 칸
  const feeCard = () => `<section class="logi-card">
            <div class="logi-card-head"><h3>${FEE_FORMS[data.fee].title}</h3><span class="logi-note" style="margin:0">부가세 포함 금액, 원 단위</span></div>
            ${FEE_FORMS[data.fee].fields.map(([f, label]) => `<div class="logi-field"><label for="logi-${f}">${label}(원)</label>
              <input id="logi-${f}" data-fee="${f}" class="logi-input logi-right" inputmode="numeric" value="${won(data.rows[0][f])}" ${locked() ? 'readonly' : ''}></div>`).join('')}
          </section>`;

  function render() {
    setTitles(data.fee);
    const unused = meta.countries.filter(c => !data.rows.some(r => r.country === c));
    const badge = locked() ? '<span class="logi-pill green">제출 완료 (잠금)</span>' : '<span class="logi-pill yellow">작성 중</span>';
    if (data.no_case) return renderNoCase();
    container.innerHTML = `<div class="logi-page">
      <div class="logi-title">
        <h1>${monthLabel(month)} ${NAMES[data.fee]?.heading || '물류비'} 입력</h1>${badge}
        <span class="logi-push logi-actions"><b>${esc(data.vendor)}</b>
          <input type="month" id="logi-month" class="form-input logi-auto" value="${month}" max="${meta.lastMonth}" aria-label="월 선택"></span>
      </div>
      ${locked() ? '' : `<section class="logi-card"><div class="logi-line"><span>${monthLabel(month)}에 진행한 건이 없으면 아래를 입력하지 말고 이 버튼만 눌러 주세요.</span>
        <button class="btn btn-secondary" id="logi-nocase">이번 달 진행 건 없음</button></div></section>`}
      <div class="logi-layout">
        <div>
          ${data.fee ? feeCard() : `<section class="logi-card">
            <div class="logi-card-head"><h3>1. 국가별 금액</h3><span class="logi-note" style="margin:0">부가세 포함 금액, 원 단위</span></div>
            <p class="logi-note">담당 국가가 미리 나와 있습니다. 해당 없는 국가는 비워 두면 0으로 저장됩니다. 국가는 목록에서 고르기 때문에 이름을 잘못 적을 일이 없습니다.</p>
            <div class="logi-guide"><b>엑셀처럼 입력</b><span>↓ 또는 Enter 아래 칸</span><span>→ ← 옆 칸</span><span>엑셀에서 복사해 붙여넣기 가능</span><span>숫자만 입력, 쉼표는 자동</span>
              <span class="logi-push"><button class="btn btn-sm btn-secondary" id="logi-template">엑셀 양식 내려받기</button>
              ${locked() ? '' : '<label class="btn btn-sm btn-secondary">엑셀 파일 올리기<input type="file" id="logi-excel" accept=".xlsx" hidden></label>'}</span>
            </div>
            <div class="logi-scroll">
              <table class="logi-table logi-sheet">
                <thead><tr><th>국가</th>${FIELDS.map(f => `<th class="logi-right">${f[1]}</th>`).join('')}</tr></thead>
                <tbody>
                  ${data.rows.map((row, i) => `<tr>
                    <th scope="row">${esc(row.country)}${locked() ? '' : ` <button class="btn-icon" data-remove="${i}" aria-label="${esc(row.country)} 행 삭제" title="이 줄 빼기">✕</button>`}<span class="logi-warn" data-warn="${i}"></span></th>
                    ${FIELDS.map((f, col) => cell(row, i, f[0], col)).join('')}
                  </tr>`).join('') || '<tr><td colspan="5" class="logi-label">담당 국가가 없습니다. 아래에서 국가를 추가해 주세요.</td></tr>'}
                </tbody>
                <tfoot><tr><th scope="row">합계</th>${FIELDS.map(f => `<th class="logi-right" data-total="${f[0]}"></th>`).join('')}</tr></tfoot>
              </table>
            </div>
            <div id="logi-errors" class="logi-error"></div>
            ${locked() ? '' : `<select id="logi-add" class="logi-textbtn" aria-label="국가 추가"><option value="">+ 국가 추가</option>${unused.map(c => `<option>${c}</option>`).join('')}</select>`}
          </section>`}

          <section class="logi-card">
            <div class="logi-card-head"><h3>2. ${docName()} 업로드</h3><span class="logi-note" style="margin:0">세금계산서가 아니라 <b>${docName()}</b>를 올려 주세요</span></div>
            <p class="logi-note">업체별 폴더에 자동으로 저장되며, 다른 업체는 볼 수 없습니다.</p>
            ${data.files.map(f => `<div class="logi-file">
              <div><button class="logi-link" data-open="${f.id}" data-name="${esc(f.filename)}"><b>${esc(f.filename)}</b></button>
                <div class="logi-sub">${(f.size / 1024).toFixed(0)}KB · ${new Date(f.uploaded_at).toLocaleString('ko-KR')} 업로드</div></div>
              <span class="logi-pill green">업로드 완료</span>
              ${locked() ? '' : `<label class="logi-textbtn">교체<input type="file" data-replace="${f.id}" accept=".pdf,.xlsx,.xls,.jpg,.jpeg,.png" hidden></label>
              <button class="logi-textbtn logi-error" data-delete="${f.id}">삭제</button>`}
            </div>`).join('')}
            ${locked() ? '' : `<label class="logi-drop" id="logi-drop">PDF 또는 이미지를 여기로 끌어 놓거나 파일을 선택하세요<br><small>PDF, 엑셀, JPG, PNG · 파일당 20MB 이하</small>
              <input type="file" id="logi-files" multiple accept=".pdf,.xlsx,.xls,.jpg,.jpeg,.png" hidden></label>`}
            <div class="logi-field"><label for="logi-invoice">${docName()} 총액(부가세 포함, 원)</label>
              <input id="logi-invoice" class="logi-input logi-right" inputmode="numeric" value="${won(data.invoice_total)}" ${locked() ? 'readonly' : ''}></div>
          </section>
        </div>

        <aside class="logi-card logi-side">
          <h3>제출 전 확인</h3>
          <div id="logi-check"></div>
          ${locked()
            ? `<p>제출 완료: ${new Date(data.submitted_at).toLocaleString('ko-KR')}</p>
               ${data.can_reopen ? '<button class="btn btn-secondary btn-block" id="logi-reopen">제출 취소하고 수정하기</button>'
                 : `<button class="btn btn-secondary btn-block" id="logi-unlock" ${data.unlock_requested ? 'disabled' : ''}>${data.unlock_requested ? '잠금 해제 요청됨' : '잠금 해제 요청'}</button>`}`
            : `<button class="btn btn-primary btn-block" id="logi-submit">제출하기</button>
               <button class="logi-textbtn" id="logi-save">임시 저장</button>`}
          <p class="logi-note" style="margin:0">여러 분이 나눠 입력하면 앞 분은 "임시 저장"만 하고, 마지막 분이 "제출하기"를 눌러 주세요. 제출 후에도 담당자가 확인하기 전에는 직접 취소하고 고칠 수 있습니다. 합계와 총액이 다르면 제출 전에 이곳에 차이 금액이 표시됩니다.</p>
        </aside>
      </div></div>`;
    bind();
    update();
  }

  function renderNoCase() {
    container.innerHTML = `<div class="logi-page">
      <div class="logi-title">
        <h1>${monthLabel(month)} ${NAMES[data.fee]?.heading || '물류비'} 입력</h1><span class="logi-pill green">진행 건 없음</span>
        <span class="logi-push logi-actions"><b>${esc(data.vendor)}</b>
          <input type="month" id="logi-month" class="form-input logi-auto" value="${month}" max="${meta.lastMonth}" aria-label="월 선택"></span>
      </div>
      <section class="logi-card"><h3>"진행 건 없음"으로 제출했습니다</h3>
        <p>${new Date(data.submitted_at).toLocaleString('ko-KR')} 제출. 더 입력하실 것은 없습니다.</p>
        <p class="logi-note">잘못 눌렀거나 진행 건이 있으면 취소한 뒤 입력해 주세요.</p>
        <button class="btn btn-secondary" id="logi-nocase-cancel">"진행 건 없음" 취소</button></section></div>`;
    bind();
  }

  // 합계·차이·제출 버튼을 입력 즉시 다시 계산
  function update() {
    const total = f => data.rows.reduce((t, r) => t + Number(r[f] || 0), 0);
    if (!data.fee) FIELDS.forEach(([f]) => { container.querySelector(`[data-total="${f}"]`).textContent = won(total(f)); });
    if (!data.fee) data.rows.forEach((r, i) => {
      const warn = (r.sea_cost > 0 && r.sea_bl === 0) || (r.air_cost > 0 && r.air_bl === 0);
      container.querySelector(`[data-warn="${i}"]`).textContent = warn ? '⚠️ 금액이 있는데 B/L이 0' : '';
    });
    const sum = total('sea_cost') + total('air_cost');
    const diff = data.invoice_total === null ? null : data.invoice_total - sum;
    const match = diff !== null && Math.abs(diff) <= meta.tolerance;
    const checks = [
      [`${docName()} 업로드`, data.files.length > 0],
      [data.fee ? '수수료 금액 입력' : '금액을 입력한 국가 1곳 이상', data.rows.some(r => Number(r.sea_cost || 0) + Number(r.air_cost || 0) > 0)],
      [`입력 합계와 ${docName()} 총액 일치`, match]
    ];
    container.querySelector('#logi-check').innerHTML = `
      <div class="logi-line"><span>${data.fee ? '수수료 합계' : '국가별 합계'}</span><b>${won(sum)}원</b></div>
      <div class="logi-line"><span>${docName()} 총액</span><b>${data.invoice_total === null ? '-' : won(data.invoice_total) + '원'}</b></div>
      <div class="logi-line logi-diff ${diff === null ? '' : match ? 'ok' : 'bad'}"><span>차이</span><span>${diff === null ? '-' : `${won(diff)}원 · ${match ? '일치' : '확인 필요'}`}</span></div>
      <ul class="logi-checklist">${checks.map(([t, ok]) => `<li class="${ok ? 'logi-ok' : ''}">${ok ? '✔' : '○'} ${t}</li>`).join('')}</ul>`;
    const submit = container.querySelector('#logi-submit');
    if (submit) submit.disabled = !checks.every(c => c[1]);
  }

  function setValue(input, raw) {
    const clean = digits(raw);
    const value = clean === '' ? null : Number(clean);
    input.value = won(value);
    if (input.id === 'logi-invoice') data.invoice_total = value;
    else if (input.dataset.fee) {
      const row = data.rows[0];
      row[input.dataset.fee] = value;
      row.sea_cost = FEE_FORMS[data.fee].fields.reduce((t, [f]) => t + (row[f] || 0), 0);
    }
    else data.rows[input.dataset.row][input.dataset.field] = value;
    dirty = true;
  }

  async function run(task, done) {
    try {
      await task();
      if (done) showToast(done);
      return true;
    } catch (e) {
      showToast(esc(e.message), 'error');
      return false;
    }
  }

  // 파일 작업 전에 입력 중인 값을 먼저 저장해 화면이 새로 그려져도 남도록 한다
  const saveDraft = async () => { if (dirty) { await logiSend('PUT', `/my/${month}`, payload()); dirty = false; } };

  async function uploadFiles(files) {
    await run(async () => {
      await saveDraft();
      for (const file of files) await logiUpload(`/my/${month}/files?name=${encodeURIComponent(file.name)}`, file);
    }, '업로드 완료');
    await load();
  }

  async function uploadExcel(file) {
    await run(async () => {
      const result = await logiUpload(`/my/${month}/parse`, file);
      const overwrite = result.rows.some(n => {
        const old = data.rows.find(r => r.country === n.country);
        return old && FIELDS.some(([f]) => old[f] !== null && n[f] !== null && old[f] !== n[f]);
      });
      if (overwrite && !confirm('기존 입력을 바꿉니다. 계속할까요?')) return;
      for (const n of result.rows) {
        const old = data.rows.find(r => r.country === n.country);
        if (old) FIELDS.forEach(([f]) => { if (n[f] !== null) old[f] = n[f]; });
        else data.rows.push(n);
      }
      dirty = true;
      render();
      container.querySelector('#logi-errors').innerHTML = result.errors.map(esc).join('<br>');
      showToast('표에 채웠습니다. 확인한 뒤 저장하거나 제출해 주세요.', 'info');
    });
  }

  function bind() {
    const on = (sel, type, fn) => container.querySelector(sel)?.addEventListener(type, fn);
    on('#logi-month', 'change', e => {
      if (dirty && !confirm('저장하지 않은 입력이 있습니다. 월을 바꿀까요?')) { e.target.value = month; return; }
      month = e.target.value || meta.lastMonth;
      run(load);
    });

    container.querySelectorAll('input.logi-g, [data-fee], #logi-invoice').forEach(input =>
      input.addEventListener('input', () => { setValue(input, input.value); update(); }));
    excelGrid(container, (target, value) => { setValue(target, value); update(); });
    container.querySelectorAll('[data-replace]').forEach(input => input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      await run(async () => {
        await saveDraft();
        const old = data.files.find(f => String(f.id) === input.dataset.replace);
        await logiUpload(`/my/${month}/files?name=${encodeURIComponent(file.name)}`, file);
        if (old && old.filename !== file.name) await logiSend('DELETE', `/my/${month}/files/${old.id}`);
      }, '교체했습니다.');
      await load();
    }));

    on('#logi-add', 'change', e => {
      if (!e.target.value) return;
      data.rows.push({ country: e.target.value, sea_cost: null, air_cost: null, sea_bl: null, air_bl: null });
      dirty = true;
      render();
    });
    container.querySelectorAll('[data-remove]').forEach(b => b.addEventListener('click', () => {
      data.rows.splice(Number(b.dataset.remove), 1);
      dirty = true;
      render();
    }));
    container.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () =>
      run(() => logiDownload(`/files/${b.dataset.open}`, b.dataset.name))));
    container.querySelectorAll('[data-delete]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('이 파일을 삭제할까요?')) return;
      await run(async () => { await saveDraft(); await logiSend('DELETE', `/my/${month}/files/${b.dataset.delete}`); }, '삭제했습니다.');
      await load();
    }));

    on('#logi-files', 'change', e => uploadFiles([...e.target.files]));
    on('#logi-drop', 'dragover', e => e.preventDefault());
    on('#logi-drop', 'drop', e => { e.preventDefault(); uploadFiles([...e.dataTransfer.files]); });
    on('#logi-excel', 'change', e => e.target.files[0] && uploadExcel(e.target.files[0]));
    on('#logi-template', 'click', () => run(async () => { await saveDraft(); await logiDownload(`/my/${month}/template`, '물류비_양식.xlsx'); }));
    on('#logi-save', 'click', () => run(async () => { await logiSend('PUT', `/my/${month}`, payload()); dirty = false; }, '임시 저장했습니다.'));
    on('#logi-submit', 'click', async () => {
      if (!confirm('모두 입력하셨나요? 여러 분이 나눠 입력하는 경우에는 마지막 분만 제출해 주세요.\n제출할까요?')) return;
      if (await run(() => logiSend('POST', `/my/${month}/submit`, payload()), '제출했습니다.')) await load();
    });
    on('#logi-nocase', 'click', async () => {
      if (!confirm(`${monthLabel(month)}에 진행한 건이 없다고 제출할까요?`)) return;
      if (await run(async () => { await saveDraft(); await logiSend('POST', `/my/${month}/no-case`); }, '"진행 건 없음"으로 제출했습니다.')) await load();
    });
    on('#logi-nocase-cancel', 'click', async () => {
      if (await run(() => logiSend('DELETE', `/my/${month}/no-case`), '취소했습니다.')) await load();
    });
    on('#logi-reopen', 'click', async () => {
      if (!confirm('제출을 취소하고 다시 수정할까요? 수정한 뒤 "제출하기"를 다시 눌러야 합니다.')) return;
      if (await run(() => logiSend('POST', `/my/${month}/reopen`), '제출을 취소했습니다.')) await load();
    });
    on('#logi-unlock', 'click', async () => {
      if (await run(() => logiSend('POST', `/my/${month}/unlock-request`), '잠금 해제를 요청했습니다.')) await load();
    });
  }

  try {
    await load();
  } catch (e) {
    container.innerHTML = `<div class="logi-page"><div class="logi-card">${esc(e.message)}</div></div>`;
  }
}
