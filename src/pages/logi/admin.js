// 업체 정보(포워더 관리 확장), 팀원·담당 국가
import { logiGet, logiSend, esc, monthLabel } from '../../logiApi.js';
import { showModal, closeModal } from '../../components/Modal.js';
import { showToast } from '../../components/Toast.js';
import { run } from './index.js';

const TYPES = { forwarder: '포워더', broker: '관세사', other: '기타 거래처' };
const boxes = (list, selected) => `<div class="logi-country-grid">${list.map(c => `<label><input type="checkbox" name="country" value="${c}" ${selected.includes(c) ? 'checked' : ''}> ${c}</label>`).join('')}</div>`;
const checked = body => [...body.querySelectorAll('input[name="country"]:checked')].map(i => i.value);

export async function renderVendors(container, me) {
  const meta = await logiGet('/meta');
  const canEdit = me.perms.vendors.includes('e');
  let list, filter = 'all';
  const load = async () => { list = await logiGet('/vendors'); render(); };

  function render() {
    const shown = list.filter(v => filter === 'all' || v.type === filter);
    container.innerHTML = `
      <div class="page-header"><h2>🧾 업체 정보 (물류비)</h2></div>
      <p class="logi-note">업체 추가와 로그인 계정은 <a href="#/forwarders">포워더 관리</a>에서 합니다. 여기서는 월 물류비에 쓰는 항목을 정합니다.</p>
      <div class="card logi-card">
        <div class="logi-actions">${[['all', '전체'], ...Object.entries(TYPES)].map(([k, l]) => `<button class="btn btn-sm ${filter === k ? 'btn-primary' : 'btn-secondary'}" data-filter="${k}">${l}</button>`).join('')}</div>
        <div class="logi-scroll"><table class="data-table logi-table">
          <thead><tr><th>업체</th><th>유형</th><th>기본 입력 국가</th><th>세금계산서 이메일</th><th>상태</th><th></th></tr></thead>
          <tbody>${shown.map(v => `<tr>
            <th scope="row">${esc(v.name)}</th><td>${TYPES[v.type]}</td><td class="logi-wrap">${v.type === 'broker' ? '관세사' : v.countries.map(esc).join(', ') || '(없음)'}</td>
            <td class="logi-wrap">${v.taxEmails.map(esc).join('<br>') || '<span class="logi-error">없음</span>'}</td>
            <td><span class="badge ${v.active ? 'badge-active' : 'badge-closed'}">${v.active ? '사용' : '중지'}</span></td>
            <td>${canEdit ? `<button class="btn btn-sm btn-secondary" data-edit="${esc(v.id)}">수정</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6">업체가 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>`;
    container.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.filter; render(); }));
    container.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => edit(list.find(v => v.id === b.dataset.edit))));
  }

  function edit(v) {
    const body = showModal({
      title: esc(v.name),
      content: `<label class="form-label">업체 유형</label><select class="form-select" id="v-type">${Object.entries(TYPES).map(([k, l]) => `<option value="${k}" ${v.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <label class="form-label">세금계산서 수신 이메일 (최대 3개)</label>
        ${[0, 1, 2].map(i => `<input class="form-input logi-wide" name="mail" type="email" value="${esc(v.taxEmails[i] || '')}">`).join('')}
        <label class="form-label">기본 입력 국가</label>${boxes(meta.countries, v.countries)}
        <label class="form-label">메모</label><input class="form-input logi-wide" id="v-memo" value="${esc(v.memo)}">
        <label><input type="checkbox" id="v-active" ${v.active ? 'checked' : ''}> 사용 (끄면 이번 달 제출 대상에서 빠지고 지난 기록은 남습니다)</label>
        <div class="modal-footer"><button class="btn btn-primary" id="v-save">저장</button></div>`
    });
    body.querySelector('#v-save').addEventListener('click', async () => {
      const payload = {
        type: body.querySelector('#v-type').value, memo: body.querySelector('#v-memo').value, active: body.querySelector('#v-active').checked,
        taxEmails: [...body.querySelectorAll('input[name="mail"]')].map(i => i.value), countries: checked(body)
      };
      if (await run(() => logiSend('PUT', `/vendors/${v.id}`, payload), '저장했습니다.')) { closeModal(); await run(load); }
    });
  }
  await run(load);
}

export async function renderTeam(container, me) {
  const meta = await logiGet('/meta');
  const ROLES = { internal: '내부 담당자', team: '물류팀 담당자' };
  const thisMonth = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  let data;
  const load = async () => { data = await logiGet('/team'); render(); };
  const current = (m, month) => m.countries.filter(c => c.from_month <= month && (!c.to_month || c.to_month >= month)).map(c => c.country);
  const openList = m => m.countries.filter(c => !c.to_month).map(c => c.country);

  function render() {
    const sa = data.superAdmin;
    const canCountries = me.perms.team.includes('e') || sa;
    const unassigned = meta.countries.filter(c => !data.members.some(m => m.active && openList(m).includes(c)));
    container.innerHTML = `
      <div class="page-header"><h2>👥 팀원·담당 국가</h2>
        <div class="logi-actions">${sa ? '<button class="btn btn-sm btn-secondary" id="t-import">초기값 붙여넣기</button><button class="btn btn-sm btn-primary" id="t-add">팀원 추가</button>' : ''}</div></div>
      <p class="logi-note">추가·권한 변경은 최고관리자만 할 수 있습니다. 새 계정의 첫 비밀번호는 서버의 초기 비밀번호이며, 첫 로그인 때 바꿉니다. 초대 메일은 자동으로 가지 않습니다.</p>
      ${data.members.length && unassigned.length ? `<div class="card logi-card logi-error">담당자 미지정 국가: ${unassigned.join(', ')}</div>` : ''}
      <div class="card logi-card"><div class="logi-scroll"><table class="data-table logi-table">
        <thead><tr><th>이름</th><th>이메일</th><th>역할</th><th>담당 국가</th><th>상태</th><th></th></tr></thead>
        <tbody>${data.members.map(m => `<tr>
          <th scope="row">${esc(m.name)}</th><td>${esc(m.email) || '<span class="logi-error">없음</span>'}</td><td>${ROLES[m.role]}</td>
          <td class="logi-wrap">${current(m, thisMonth).map(esc).join(', ') || '-'}</td>
          <td><span class="badge ${m.active ? 'badge-active' : 'badge-closed'}">${m.active ? '활성' : '중지'}</span></td>
          <td>${sa || canCountries ? `<button class="btn btn-sm btn-secondary" data-edit="${m.id}">수정</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6">아직 팀원이 없습니다. "초기값 붙여넣기"로 한 번에 넣을 수 있습니다.</td></tr>'}</tbody>
      </table></div></div>`;
    container.querySelector('#t-add')?.addEventListener('click', () => edit({ name: '', email: '', role: 'internal', active: true, countries: [], perms: null }));
    container.querySelector('#t-import')?.addEventListener('click', importList);
    container.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => edit(data.members.find(m => String(m.id) === b.dataset.edit))));
  }

  function edit(m) {
    const sa = data.superAdmin;
    const permRows = role => Object.entries(me.menus).map(([key, label]) => {
      const p = (m.perms && m.role === role ? m.perms : data.defaults[role])[key] || '';
      return `<tr><td>${label}</td><td><input type="checkbox" data-v="${key}" ${p.includes('v') ? 'checked' : ''}></td><td><input type="checkbox" data-e="${key}" ${p.includes('e') ? 'checked' : ''}></td></tr>`;
    }).join('');
    const body = showModal({
      title: m.id ? esc(m.name) : '팀원 추가',
      content: `${sa ? `<label class="form-label">이름</label><input class="form-input logi-wide" id="m-name" value="${esc(m.name)}">
          <label class="form-label">로그인 이메일</label><input class="form-input logi-wide" id="m-email" type="email" value="${esc(m.email || '')}">
          <label class="form-label">역할</label><select class="form-select" id="m-role">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}" ${m.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <p class="logi-note">물류팀 담당자 계정은 기존 입찰 화면(대시보드 등)도 볼 수 있는 관리자 계정이 됩니다.</p>` : ''}
        <label class="form-label">담당 국가</label>${boxes(me.assignable, openList(m))}
        <label class="form-label">담당 국가 적용 시작 월</label><input type="month" class="form-input" id="m-from" value="${thisMonth}">
        ${sa ? `<label class="form-label">메뉴 권한</label><table class="data-table logi-table"><thead><tr><th>메뉴</th><th>보기</th><th>수정</th></tr></thead><tbody id="m-perms">${permRows(m.role)}</tbody></table>
          <label><input type="checkbox" id="m-active" ${m.active ? 'checked' : ''}> 활성 (끄면 내부 담당자는 로그인할 수 없습니다)</label>` : ''}
        <div class="modal-footer"><button class="btn btn-primary" id="m-save">저장</button></div>`
    });
    body.querySelector('#m-role')?.addEventListener('change', e => { body.querySelector('#m-perms').innerHTML = permRows(e.target.value); });
    body.querySelector('#m-save').addEventListener('click', async () => {
      const payload = { id: m.id, countries: checked(body), from: body.querySelector('#m-from').value };
      if (sa) {
        const perms = {};
        body.querySelectorAll('[data-v]').forEach(v => { if (v.checked) perms[v.dataset.v] = body.querySelector(`[data-e="${v.dataset.v}"]`).checked ? 've' : 'v'; });
        Object.assign(payload, { name: body.querySelector('#m-name').value, email: body.querySelector('#m-email').value, role: body.querySelector('#m-role').value, active: body.querySelector('#m-active').checked, perms });
      }
      if (await run(() => logiSend('PUT', '/team', payload), `저장했습니다. (${monthLabel(payload.from)}부터)`)) { closeModal(); await run(load); }
    });
  }

  function importList() {
    const body = showModal({
      title: '초기값 붙여넣기',
      content: `<p class="logi-note">한 줄에 한 명: 이름, 이메일, 역할(내부/물류팀), 국가(쉼표). 항목 사이는 탭입니다(엑셀에서 네 열을 복사). "일본@2026-12"는 그 달부터, "일본~2026-11"은 그 달까지입니다.</p>
        <textarea class="form-input logi-wide" id="t-text" rows="12"></textarea>
        <div class="modal-footer"><button class="btn btn-primary" id="t-apply">반영</button></div>`
    });
    body.querySelector('#t-apply').addEventListener('click', async () => {
      await run(async () => {
        const result = await logiSend('POST', '/team/import', { text: body.querySelector('#t-text').value });
        showToast(esc(result.message), 'success');
        if (result.errors.length) alert(`반영하지 못한 항목\n${result.errors.join('\n')}`);
        closeModal();
      });
      await run(load);
    });
  }
  await run(load);
}
