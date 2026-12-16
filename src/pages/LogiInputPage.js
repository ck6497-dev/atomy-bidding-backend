// 업체용 월 물류비 입력 + 인보이스 업로드
import '../styles/logistics.css';
import { logiGet, logiSend, logiUpload, logiDownload, esc, won, monthLabel } from '../logiApi.js';
import { showToast } from '../components/Toast.js';

const FIELDS = [['sea_cost', '해상 비용(원)'], ['air_cost', 'AIR 비용(원)'], ['sea_bl', '해상 B/L'], ['air_bl', 'AIR B/L']];
const deadline = m => { const [y, mm] = m.split('-').map(Number); return new Date(Date.UTC(y, mm, 10)).toISOString().slice(0, 10); };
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
    return `<td><input class="logi-num" inputmode="numeric" data-row="${i}" data-col="${col}" data-field="${field}"
      value="${won(row[field])}" ${locked() ? 'readonly' : ''} aria-label="${esc(row.country)} ${FIELDS[col][1]}"></td>`;
  }

  function render() {
    const unused = meta.countries.filter(c => !data.rows.some(r => r.country === c));
    const badge = locked() ? '<span class="badge badge-closed">제출 완료 (잠금)</span>' : '<span class="badge badge-preparing">작성 중</span>';
    container.innerHTML = `
      <div class="page-header">
        <h2>🚢 ${monthLabel(month)} 물류비 입력 ${badge} <small class="logi-deadline">제출 마감 ${deadline(month)}</small></h2>
        <div class="logi-actions">
          <span>${esc(data.vendor)}</span>
          <input type="month" id="logi-month" class="form-input" value="${month}" max="${meta.lastMonth}" aria-label="월 선택">
        </div>
      </div>
      <p class="logi-note">세금계산서가 아니라 <b>인보이스</b>를 올려 주세요. 비용은 부가세 포함 금액입니다. 비용이 없는 칸은 0을 입력합니다.</p>
      <div class="logi-layout">
        <div>
          <div class="card logi-card">
            <div class="logi-card-head">
              <h3>국가별 금액</h3>
              <div class="logi-actions">
                <button class="btn btn-sm btn-secondary" id="logi-template">엑셀 양식 내려받기</button>
                ${locked() ? '' : '<label class="btn btn-sm btn-secondary">엑셀 파일 올리기<input type="file" id="logi-excel" accept=".xlsx" hidden></label>'}
              </div>
            </div>
            <div class="logi-scroll">
              <table class="data-table logi-table">
                <thead><tr><th>국가</th>${FIELDS.map(f => `<th>${f[1]}</th>`).join('')}<th></th></tr></thead>
                <tbody>
                  ${data.rows.map((row, i) => `<tr>
                    <th scope="row">${esc(row.country)} <span class="logi-warn" data-warn="${i}"></span></th>
                    ${FIELDS.map((f, col) => cell(row, i, f[0], col)).join('')}
                    <td>${locked() ? '' : `<button class="btn-icon" data-remove="${i}" aria-label="${esc(row.country)} 행 삭제">✕</button>`}</td>
                  </tr>`).join('') || '<tr><td colspan="6">담당 국가가 없습니다. 아래에서 국가를 추가해 주세요.</td></tr>'}
                </tbody>
                <tfoot><tr><th scope="row">합계</th>${FIELDS.map(f => `<th data-total="${f[0]}"></th>`).join('')}<th></th></tr></tfoot>
              </table>
            </div>
            <div id="logi-errors" class="logi-error"></div>
            ${locked() ? '' : `<select id="logi-add" class="form-select"><option value="">+ 국가 추가</option>${unused.map(c => `<option>${c}</option>`).join('')}</select>`}
          </div>

          <div class="card logi-card">
            <h3>인보이스 업로드</h3>
            ${locked() ? '' : `<label class="logi-drop" id="logi-drop">파일을 끌어다 놓거나 눌러서 선택하세요<br><small>PDF, 엑셀, JPG, PNG · 파일당 20MB 이하</small>
              <input type="file" id="logi-files" multiple accept=".pdf,.xlsx,.xls,.jpg,.jpeg,.png" hidden></label>`}
            <ul class="logi-files">
              ${data.files.map(f => `<li>
                <button class="logi-link" data-open="${f.id}" data-name="${esc(f.filename)}">${esc(f.filename)}</button>
                <small>${(f.size / 1024).toFixed(0)}KB · ${new Date(f.uploaded_at).toLocaleString('ko-KR')}</small>
                <span class="badge badge-active">업로드 완료</span>
                ${locked() ? '' : `<button class="btn btn-sm btn-danger" data-delete="${f.id}">삭제</button>`}
              </li>`).join('') || '<li><small>올린 파일이 없습니다.</small></li>'}
            </ul>
            <label class="form-label" for="logi-invoice">인보이스 총액(부가세 포함, 원)</label>
            <input id="logi-invoice" class="form-input logi-num" inputmode="numeric" value="${won(data.invoice_total)}" ${locked() ? 'readonly' : ''}>
          </div>
        </div>

        <aside class="card logi-card logi-side">
          <h3>제출 전 확인</h3>
          <div id="logi-check"></div>
          ${locked()
            ? `<p>제출 완료: ${new Date(data.submitted_at).toLocaleString('ko-KR')}</p>
               <button class="btn btn-secondary" id="logi-unlock" ${data.unlock_requested ? 'disabled' : ''}>${data.unlock_requested ? '잠금 해제 요청됨' : '잠금 해제 요청'}</button>`
            : `<button class="btn btn-primary" id="logi-submit">제출하기</button>
               <button class="btn btn-secondary" id="logi-save">임시 저장</button>`}
        </aside>
      </div>`;
    bind();
    update();
  }

  // 합계·차이·제출 버튼을 입력 즉시 다시 계산
  function update() {
    const total = f => data.rows.reduce((t, r) => t + Number(r[f] || 0), 0);
    FIELDS.forEach(([f]) => { container.querySelector(`[data-total="${f}"]`).textContent = won(total(f)); });
    data.rows.forEach((r, i) => {
      const warn = (r.sea_cost > 0 && r.sea_bl === 0) || (r.air_cost > 0 && r.air_bl === 0);
      container.querySelector(`[data-warn="${i}"]`).textContent = warn ? '⚠️ 금액이 있는데 B/L이 0' : '';
    });
    const sum = total('sea_cost') + total('air_cost');
    const diff = data.invoice_total === null ? null : data.invoice_total - sum;
    const checks = [
      ['인보이스 1개 이상 업로드', data.files.length > 0],
      ['모든 칸 입력', data.rows.length > 0 && data.rows.every(r => FIELDS.every(([f]) => r[f] !== null))],
      ['총액 차이 허용 범위', diff !== null && Math.abs(diff) <= meta.tolerance]
    ];
    container.querySelector('#logi-check').innerHTML = `
      ${data.rows.map(r => `<div class="logi-line"><span>${esc(r.country)}</span><span>${won(Number(r.sea_cost || 0) + Number(r.air_cost || 0))}</span></div>`).join('')}
      <div class="logi-line logi-strong"><span>입력 합계</span><span>${won(sum)}</span></div>
      <div class="logi-line"><span>인보이스 총액</span><span>${won(data.invoice_total) || '-'}</span></div>
      <div class="logi-line ${diff !== null && Math.abs(diff) <= meta.tolerance ? 'logi-ok' : 'logi-error'}"><span>차이</span><span>${diff === null ? '-' : won(diff)}</span></div>
      <ul class="logi-checklist">${checks.map(([t, ok]) => `<li class="${ok ? 'logi-ok' : ''}">${ok ? '✅' : '⬜'} ${t}</li>`).join('')}</ul>`;
    const submit = container.querySelector('#logi-submit');
    if (submit) submit.disabled = !checks.every(c => c[1]);
  }

  function setValue(input, raw) {
    const clean = digits(raw);
    const value = clean === '' ? null : Number(clean);
    input.value = won(value);
    if (input.id === 'logi-invoice') data.invoice_total = value;
    else data.rows[input.dataset.row][input.dataset.field] = value;
    dirty = true;
  }

  const at = (row, col) => container.querySelector(`input[data-row="${row}"][data-col="${col}"]`);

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

    container.querySelectorAll('input.logi-num').forEach(input => {
      input.addEventListener('focus', () => input.select());
      input.addEventListener('input', () => { setValue(input, input.value); update(); });
    });

    container.querySelectorAll('input[data-row]').forEach(input => {
      const row = Number(input.dataset.row), col = Number(input.dataset.col);
      input.addEventListener('keydown', e => {
        const move = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Enter: [e.shiftKey ? -1 : 1, 0] }[e.key];
        if (!move) return;
        e.preventDefault();
        at(row + move[0], col + move[1])?.focus();
      });
      // 엑셀에서 복사한 여러 칸 붙여넣기
      input.addEventListener('paste', e => {
        const text = e.clipboardData.getData('text').replace(/\r/g, '').replace(/\n$/, '');
        if (locked() || !/[\t\n]/.test(text)) return;
        e.preventDefault();
        text.split('\n').forEach((line, r) => line.split('\t').forEach((value, c) => {
          const target = at(row + r, col + c);
          if (target) setValue(target, value.trim().replace(/\.0+$/, ''));
        }));
        update();
      });
    });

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
      if (!confirm('제출하면 수정할 수 없습니다. 제출할까요?')) return;
      if (await run(() => logiSend('POST', `/my/${month}/submit`, payload()), '제출했습니다.')) await load();
    });
    on('#logi-unlock', 'click', async () => {
      if (await run(() => logiSend('POST', `/my/${month}/unlock-request`), '잠금 해제를 요청했습니다.')) await load();
    });
  }

  try {
    await load();
  } catch (e) {
    container.innerHTML = `<div class="card logi-card">${esc(e.message)}</div>`;
  }
}
