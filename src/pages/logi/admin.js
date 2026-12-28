// 물류비 업체 관리(입찰 포워더와 별개), 팀원·담당 국가
import { logiGet, logiSend, esc, monthLabel } from '../../logiApi.js';
import { showModal, closeModal } from '../../components/Modal.js';
import { showToast } from '../../components/Toast.js';
import { run } from './index.js';
import { sentText } from './taxMail.js';
import { mountReminder } from './reminder.js';

const TYPES = { forwarder: '포워더', broker: '관세사', warehouse: '물류센터', other: '기타 거래처' };

// 새 계정의 임시 비밀번호는 지금 한 번만 볼 수 있다
function showAccounts(accounts) {
  if (!accounts?.length) return;
  const text = accounts.map(a => `${a.email}\t${a.password}`).join('\n');
  const body = showModal({
    title: '임시 비밀번호 (지금만 보입니다)',
    content: `<p class="logi-note">각 담당자에게 본인 것만 전달해 주세요. 첫 로그인 때 새 비밀번호로 바꿉니다. 안내 메일은 자동으로 가지 않습니다.</p>
      <textarea class="form-input logi-wide" rows="${Math.min(accounts.length + 1, 12)}" readonly>${esc(text)}</textarea>
      <div class="modal-footer"><button class="btn btn-primary" id="a-copy">복사</button></div>`
  });
  body.querySelector('#a-copy').addEventListener('click', async () => { await navigator.clipboard.writeText(text); showToast('복사했습니다.', 'success'); });
}

export async function renderVendors(container, me) {
  const meta = await logiGet('/meta');
  const canEdit = me.perms.vendors.includes('e');
  let list, members = [], filter = 'all', draft = null;
  // 화면을 다시 그려도 자동 발송 카드는 그대로 둔다
  const remindBox = document.createElement('div');
  mountReminder(remindBox, me.perms.vendors.includes('e'));
  const blank = () => ({ name: '', type: 'forwarder', logins: [], taxEmails: [], countries: [], checkers: [], memo: '', active: true });
  // 저장 전 수정 중인 값
  const open = v => {
    draft = { ...v, logins: v.logins.map(l => ({ ...l })), tax: v.taxEmails.length ? [...v.taxEmails] : [''], countries: [...v.countries], checkers: [...(v.checkers || [])] };
    if (!draft.logins.length) draft.logins = [{ email: '' }];
  };
  const load = async keep => {
    [list, members] = await Promise.all([logiGet('/vendors'), logiGet('/vendor-members')]);
    const found = list.find(v => v.id === keep || v.name === keep) || list[0];
    open(found || blank());
    render();
  };

  function detail() {
    const d = draft, off = canEdit ? '' : 'disabled';
    const rest = meta.countries.filter(c => !d.countries.includes(c));
    return `<section class="logi-card">
      <h3>${d.id ? esc(d.name) : '새 업체'}</h3>
      <div class="logi-field"><label for="v-name">업체 이름</label><input class="logi-input" id="v-name" value="${esc(d.name)}" ${off}></div>
      <div class="logi-field"><label for="v-type">업체 유형</label><select class="form-select" id="v-type" ${off}>${Object.entries(TYPES).map(([k, l]) => `<option value="${k}" ${d.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="logi-field"><span class="logi-label">세금계산서 수신 이메일 (1개 필수, 최대 3개)</span>
        ${d.tax.map((e, i) => `<input class="logi-input" type="email" autocomplete="off" data-tax="${i}" value="${esc(e)}" placeholder="담당자@업체도메인" ${off}>`).join('')}
        ${canEdit && d.tax.length < 3 ? '<button class="logi-dashed" id="v-add-tax">+ 이메일 추가</button>' : ''}
        <div class="logi-note" style="margin:6px 0 0">세금계산서 요청 메일은 입력된 주소 모두에게 함께 보냅니다</div></div>
      ${['broker', 'warehouse'].includes(d.type) ? '' : `<div class="logi-field"><span class="logi-label">기본 입력 국가 (다음 입력 화면부터 반영)</span>
        <div class="logi-tags">${d.countries.map(c => `<span class="logi-pill blue">${c}${canEdit ? `<button data-drop="${c}" aria-label="${c} 빼기">✕</button>` : ''}</span>`).join('') || '<span class="logi-sub">(없음)</span>'}
        ${canEdit ? `<select class="form-select logi-auto logi-tags-add" id="v-add-country" aria-label="국가 추가"><option value="">+ 추가</option>${rest.map(c => `<option>${c}</option>`).join('')}</select>` : ''}</div></div>`}
      ${d.type === 'other' ? '<p class="logi-note">기타 거래처는 로그인하지 않습니다.</p>' : `<div class="logi-field"><span class="logi-label">로그인 계정 (최대 3개)</span>
        ${d.logins.map((l, i) => `<div class="logi-line"><input class="logi-input" style="flex:1;width:auto" type="email" autocomplete="off" data-login="${i}" value="${esc(l.email)}" placeholder="담당자@업체도메인" ${off}>
          ${canEdit && d.id && l.saved !== false && l.pending !== undefined && (!l.shared || l.pending) ? `<button class="logi-textbtn" data-reset="${esc(l.email)}">비밀번호 재설정</button>` : ''}</div>
          ${l.shared ? '<div class="logi-sub">입찰과 같은 계정 (비밀번호도 같음)</div>' : l.pending ? '<div class="logi-sub">첫 로그인 전</div>' : ''}`).join('')}
        ${canEdit && d.logins.length < 3 ? '<button class="logi-dashed" id="v-add-login">+ 계정 초대</button>' : ''}
        <div class="logi-note" style="margin:6px 0 0">저장하면 새 계정의 임시 비밀번호가 한 번 보입니다. 초대 메일은 자동으로 가지 않습니다. 주소를 지우고 저장하면 그 계정은 빠집니다.</div></div>`}
      ${['broker', 'warehouse'].includes(d.type) ? `<div class="logi-field"><span class="logi-label">확인 담당자 (내 확인 목록에서 "확인했습니다"를 누를 사람)</span>
        <div class="logi-tags">${members.map(m => `<label><input type="checkbox" data-checker="${m.id}" ${d.checkers.includes(m.id) ? 'checked' : ''} ${off}> ${esc(m.name)}</label>`).join('')}</div>
        ${canEdit ? '<button class="logi-textbtn" id="v-check-all">전체 선택</button>' : ''}</div>` : ''}
      <div class="logi-field"><label for="v-memo">메모</label><input class="logi-input" id="v-memo" value="${esc(d.memo)}" ${off}></div>
      ${canEdit ? `<div class="logi-actions"><button class="btn btn-primary" id="v-save">저장</button>
        ${d.id ? `<button class="btn ${d.active ? 'btn-danger' : 'btn-secondary'}" id="v-toggle">${d.active ? '사용 중지' : '다시 사용'}</button>` : ''}
        <span class="logi-note" style="margin:0">중지해도 지난 기록은 남습니다</span></div>` : ''}
      ${canEdit && d.id && d.active && d.type !== 'other' ? `<div class="logi-field"><button class="btn btn-secondary" id="v-invite">안내 메일 보내기</button>
        <span class="logi-sub">${esc(sentInfo(d))}<br>저장된 주소로 보냅니다</span></div>` : ''}
      ${d.changes?.length ? `<div class="logi-field"><span class="logi-label">이메일 변경 이력</span>${d.changes.map(c => `<div class="logi-sub">${esc(sentText(c))}<br>${esc(c.note)}</div>`).join('')}</div>` : ''}
    </section>`;
  }

  function render() {
    const shown = list.filter(v => filter === 'all' || v.type === filter);
    container.innerHTML = `
      <div class="logi-title"><h1>물류비 업체 관리</h1><span class="logi-note" style="margin:0">월 물류비 전용 목록 (입찰의 포워더 관리와 별개) · 업체는 자기 것만 봅니다</span>
        ${canEdit ? '<span class="logi-push logi-actions"><button class="btn btn-secondary" id="v-invite-all">안내 메일 전체 보내기</button><button class="btn btn-primary" id="v-add">업체 추가</button></span>' : ''}</div>
      <div id="v-remind"></div>
      <div class="logi-split">
        <section class="logi-card">
          <div class="logi-tags">${[['all', '전체'], ...Object.entries(TYPES)].map(([k, l]) => `<button class="logi-pill ${filter === k ? 'blue' : ''}" data-filter="${k}">${l}</button>`).join('')}</div>
          <table class="logi-table"><thead><tr><th>업체</th><th>유형</th><th>기본 입력 국가</th><th>상태</th></tr></thead>
            <tbody>${shown.map(v => `<tr data-pick="${esc(v.id)}" class="${v.id === draft.id ? 'selected' : ''}" tabindex="0">
              <td><b>${esc(v.name)}</b></td><td>${TYPES[v.type]}</td>
              <td>${v.type === 'broker' ? '관세사' : v.type === 'warehouse' ? '위탁 수수료' : v.countries.length > 3 ? `${v.countries.slice(0, 3).join(', ')} 외 ${v.countries.length - 3}` : v.countries.join(', ') || '(없음)'}</td>
              <td><span class="logi-pill ${v.active ? 'green' : ''}">${v.active ? '사용' : '중지'}</span></td></tr>`).join('') || '<tr><td colspan="4">업체가 없습니다.</td></tr>'}</tbody></table>
        </section>
        ${detail()}
      </div>`;
    container.querySelector('#v-remind').replaceWith(remindBox);
    bind();
  }

  const sentInfo = v => [['공지', v.noticed], ['계정 안내', v.invited]].map(([l, log]) => log ? `${l} 보냄 ${sentText(log)}` : `${l} 안 보냄`).join(' / ');

  // 보낼 업체를 고르고 내용을 확인한 뒤 한 곳씩 차례로 보낸다
  async function invite(vendors) {
    let mails;
    if (!await run(async () => { mails = await logiGet('/invite-preview'); })) return;
    const targets = vendors.filter(v => v.active && v.type !== 'other');
    const to = v => (v.logins.length ? v.logins.map(l => l.email) : v.taxEmails).join(', ');
    const body = showModal({
      title: '업체 안내 메일 보내기',
      content: `<p class="logi-note">업체마다 따로 보내며, 담당자 주소마다 자기 계정만 적혀 갑니다. 임시 비밀번호는 화면에 보이지 않습니다. 이미 비밀번호를 정한 계정은 바뀌지 않습니다.</p>
        <div style="max-height:220px;overflow:auto">${targets.map(v => `<label class="logi-line" style="justify-content:flex-start;gap:8px"><input type="checkbox" data-to="${esc(v.id)}" ${to(v) ? (v.noticed && v.invited && targets.length > 1 ? '' : 'checked') : 'disabled'}>
          <span><b>${esc(v.name)}</b> <span class="logi-sub">${esc(to(v)) || '이메일 없음'}<br>${esc(sentInfo(v))}</span></span></label>`).join('')}</div>
        <p><b>보낼 메일</b><br><label><input type="checkbox" id="i-notice" ${targets.length === 1 && targets[0].noticed ? '' : 'checked'}> 1. 공지 메일 (사용 방법)</label><br>
          <label><input type="checkbox" id="i-account" ${targets.length === 1 && targets[0].invited ? '' : 'checked'}> 2. 계정 안내 메일 (아이디·비밀번호)</label></p>
        <details><summary>메일 내용 보기</summary>${mails.map(m => `<p><b>제목: ${esc(m.subject)}</b></p><div class="logi-preview" style="white-space:normal;max-height:260px;overflow:auto">${m.html}</div>`).join('')}</details>
        <p id="i-state" class="logi-note"></p>
        <div class="modal-footer"><button class="btn btn-secondary" id="i-test">내 주소로 시험 발송</button><button class="btn btn-primary" id="i-send">보내기</button></div>`
    });
    const state = body.querySelector('#i-state'), send = body.querySelector('#i-send'), test = body.querySelector('#i-test');
    const kinds = () => ({ notice: body.querySelector('#i-notice').checked, account: body.querySelector('#i-account').checked });
    const kindText = k => [k.notice && '공지 메일', k.account && '계정 안내 메일'].filter(Boolean).join(' + ');
    test.addEventListener('click', async () => {
      if (!kindText(kinds())) return showToast('보낼 메일을 골라 주세요.', 'warning');
      test.disabled = true;
      let result;
      if (await run(async () => { result = await logiSend('POST', '/invite-test', kinds()); })) showToast(esc(result.message), 'success');
      test.disabled = false;
    });
    send.addEventListener('click', async () => {
      const picked = [...body.querySelectorAll('[data-to]:checked')].map(i => targets.find(v => v.id === i.dataset.to));
      if (!picked.length) return showToast('보낼 업체를 골라 주세요.', 'warning');
      const chosen = kinds();
      if (!kindText(chosen)) return showToast('보낼 메일을 골라 주세요.', 'warning');
      if (!confirm(`${picked.length}곳에 ${kindText(chosen)}을 보낼까요?\n\n${picked.map(v => `- ${v.name}: ${to(v)}`).join('\n')}`)) return;
      send.disabled = test.disabled = true;
      const results = [];
      for (const [n, v] of picked.entries()) {
        state.textContent = `보내는 중 ${n + 1} / ${picked.length} · ${v.name} (창을 닫지 마세요)`;
        try {
          const r = await logiSend('POST', `/vendors/${v.id}/invite`, chosen);
          results.push(`${v.name}: ${r.failed.length ? `실패 ${r.failed.join(', ')}` : '보냄'}`);
        } catch (e) {
          results.push(`${v.name}: ${e.message}`);
        }
      }
      state.innerHTML = results.map(esc).join('<br>');
      await run(() => load(draft.id));
    });
  }

  // 화면의 입력값을 draft 에 담는다 (다시 그려도 남도록)
  function keep() {
    const q = s => container.querySelector(s);
    draft.name = q('#v-name').value;
    draft.type = q('#v-type').value;
    draft.memo = q('#v-memo').value;
    const boxes = [...container.querySelectorAll('[data-checker]')];
    if (boxes.length) draft.checkers = boxes.filter(b => b.checked).map(b => Number(b.dataset.checker));
    container.querySelectorAll('[data-tax]').forEach(i => { draft.tax[i.dataset.tax] = i.value; });
    container.querySelectorAll('[data-login]').forEach(i => {
      const l = draft.logins[i.dataset.login];
      if (l.email !== i.value) Object.assign(l, { email: i.value, saved: false, shared: false, pending: undefined });
    });
  }

  async function save(active) {
    keep();
    const payload = {
      name: draft.name, type: draft.type, memo: draft.memo, active,
      loginEmails: draft.logins.map(l => l.email), taxEmails: draft.tax, countries: draft.countries,
      checkers: ['broker', 'warehouse'].includes(draft.type) ? draft.checkers : []
    };
    let result;
    if (await run(async () => { result = await logiSend(draft.id ? 'PUT' : 'POST', draft.id ? `/vendors/${draft.id}` : '/vendors', payload); }, '저장했습니다.')) {
      await run(() => load(draft.id || draft.name.trim()));
      showAccounts(result.created);
    }
  }

  function bind() {
    const on = (sel, type, fn) => container.querySelectorAll(sel).forEach(el => el.addEventListener(type, e => fn(el, e)));
    on('[data-filter]', 'click', el => { keep(); filter = el.dataset.filter; render(); });
    on('[data-pick]', 'click', el => { open(list.find(v => v.id === el.dataset.pick)); render(); });
    on('[data-pick]', 'keydown', (el, e) => { if (e.key === 'Enter') el.click(); });
    on('#v-add', 'click', () => { open(blank()); render(); container.querySelector('#v-name').focus(); });
    on('#v-type', 'change', () => { keep(); render(); });
    on('#v-add-tax', 'click', () => { keep(); draft.tax.push(''); render(); });
    on('#v-add-login', 'click', () => { keep(); draft.logins.push({ email: '' }); render(); });
    on('[data-drop]', 'click', el => { keep(); draft.countries = draft.countries.filter(c => c !== el.dataset.drop); render(); });
    on('#v-add-country', 'change', el => {
      if (!el.value) return;
      keep();
      draft.countries = meta.countries.filter(c => draft.countries.includes(c) || c === el.value);
      render();
    });
    on('[data-reset]', 'click', async el => {
      if (!confirm(`${el.dataset.reset} 의 비밀번호를 새로 만들까요?`)) return;
      let account;
      if (await run(async () => { account = await logiSend('POST', `/vendors/${draft.id}/reset-password`, { email: el.dataset.reset }); })) showAccounts([account]);
    });
    on('#v-check-all', 'click', () => { keep(); draft.checkers = members.map(m => m.id); render(); });
    on('#v-save', 'click', () => save(draft.active));
    on('#v-invite-all', 'click', () => invite(list));
    on('#v-invite', 'click', () => invite(list.filter(v => v.id === draft.id)));
    on('#v-toggle', 'click', () => {
      if (!draft.active || confirm('이 업체의 로그인과 제출을 중지할까요?')) save(!draft.active);
    });
  }
  await run(() => load());
}

export async function renderTeam(container, me) {
  const meta = await logiGet('/meta');
  const ROLES = { internal: '내부 담당자', team: '물류팀 담당자' };
  const thisMonth = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  let data, draft = null, search = '';
  const current = (m, month) => m.countries.filter(c => c.from_month <= month && (!c.to_month || c.to_month >= month)).map(c => c.country);
  const openList = m => m.countries.filter(c => !c.to_month).map(c => c.country);
  // 저장한 적 없는 권한은 계정 종류에 따른 실제 권한을 보여 준다
  const effective = m => m.perms || data.defaults[m.account_role === 'admin' || m.account_role === 'super_admin' ? 'team' : m.role];
  const blank = () => ({ name: '', email: '', role: 'internal', active: true, countries: [], perms: null });
  const open = m => { draft = { ...m, selected: openList(m), from: thisMonth, matrix: { ...(m.id ? effective(m) : data.defaults[m.role]) } }; };
  const load = async keepName => {
    data = await logiGet('/team');
    open(data.members.find(m => m.id === keepName || m.name === keepName) || data.members[0] || blank());
    render();
  };

  function detail() {
    const d = draft, sa = data.canManage, canCountries = sa || me.perms.team.includes('e');
    const rest = me.assignable.filter(c => !d.selected.includes(c));
    const rows = Object.entries(me.menus).map(([key, label]) => {
      const p = d.matrix[key] || '';
      return `<tr><td>${label}</td><td><input type="checkbox" data-v="${key}" aria-label="${label} 보기" ${p.includes('v') ? 'checked' : ''} ${sa ? '' : 'disabled'}></td>
        <td><input type="checkbox" data-e="${key}" aria-label="${label} 수정" ${p.includes('e') ? 'checked' : ''} ${sa && p.includes('v') ? '' : 'disabled'}></td></tr>`;
    }).join('');
    return `<section class="logi-card">
      <div class="logi-card-head"><h3>${d.id ? esc(d.name) : '새 팀원'}</h3><span class="logi-note" style="margin:0">${esc(d.email || '')}</span></div>
      ${sa ? `<div class="logi-field"><label for="m-name">이름</label><input class="logi-input" id="m-name" value="${esc(d.name)}"></div>
        <div class="logi-field"><label for="m-email">로그인 이메일</label><input class="logi-input" id="m-email" type="email" autocomplete="off" value="${esc(d.email || '')}"></div>
        <div class="logi-field"><label for="m-role">역할</label><select class="form-select" id="m-role">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}" ${d.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <div class="logi-note" style="margin:6px 0 0">역할을 바꾸면 아래 체크가 기본값으로 다시 채워집니다. 물류팀 담당자 계정은 입찰 화면도 볼 수 있는 관리자 계정이 됩니다.</div></div>` : ''}
      <div class="logi-field"><span class="logi-label">담당 국가</span>
        <div class="logi-tags">${d.selected.map(c => `<span class="logi-pill blue">${c}${canCountries ? `<button data-drop="${c}" aria-label="${c} 빼기">✕</button>` : ''}</span>`).join('') || '<span class="logi-sub">(없음)</span>'}
          ${canCountries ? `<select class="form-select logi-auto logi-tags-add" id="m-add-country" aria-label="국가 추가"><option value="">+ 국가 추가</option>${rest.map(c => `<option>${c}</option>`).join('')}</select>` : ''}</div>
        <label class="logi-note">바꾼 담당 국가를 적용할 월 <input type="month" class="form-input logi-auto" id="m-from" value="${d.from}"></label></div>
      ${sa ? `<div class="logi-field"><label><input type="checkbox" id="m-proxy" ${d.proxy ? 'checked' : ''}> 내 확인 목록에서 다른 담당자 대신 확인 처리 가능</label></div>` : ''}
      <div class="logi-field"><span class="logi-label">메뉴 권한</span>
        <table class="logi-table"><thead><tr><th>메뉴</th><th>보기</th><th>수정</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${canCountries ? `<div class="logi-actions"><button class="btn btn-primary" id="m-save">저장</button>
        ${sa && d.id ? `<button class="btn ${d.active ? 'btn-danger' : 'btn-secondary'}" id="m-toggle">${d.active ? '중지' : '다시 활성'}</button>` : ''}
        ${sa && d.id && d.role === 'internal' && d.has_account ? '<button class="logi-textbtn" id="m-reset">비밀번호 재발급</button>' : ''}
        <span class="logi-note" style="margin:0">변경하면 누가 언제 바꿨는지 기록됩니다</span></div>` : ''}
    </section>`;
  }

  const matches = m => !search || `${m.name} ${m.email || ''}`.toLowerCase().includes(search.toLowerCase());

  function render() {
    const unassigned = meta.countries.filter(c => !data.members.some(m => m.active && openList(m).includes(c)));
    container.innerHTML = `
      <div class="logi-title"><h1>팀원 관리</h1><span class="logi-note" style="margin:0">역할은 시작 템플릿이고 메뉴별로 따로 조정할 수 있습니다</span>
        ${data.canManage ? '<span class="logi-push logi-actions"><button class="btn btn-secondary" id="t-import">초기값 붙여넣기</button><button class="btn btn-primary" id="t-add">팀원 추가</button></span>' : ''}</div>
      ${data.members.length && unassigned.length ? `<div class="logi-card logi-error">담당자 미지정 국가: ${unassigned.join(', ')}</div>` : ''}
      <div class="logi-split">
        <section class="logi-card">
          <div class="logi-card-head"><h3>팀원 목록</h3><input class="form-input logi-auto logi-push" id="t-search" placeholder="이름 또는 이메일 검색" value="${esc(search)}"></div>
          <table class="logi-table"><thead><tr><th>이름</th><th>역할</th><th>담당 국가</th><th>상태</th></tr></thead>
            <tbody>${data.members.map(m => `<tr data-pick="${m.id}" class="${m.id === draft.id ? 'selected' : ''}" tabindex="0" ${matches(m) ? '' : 'hidden'}>
              <td><b>${esc(m.name)}</b></td><td>${ROLES[m.role]}</td><td>${current(m, thisMonth).map(esc).join(', ') || '-'}</td>
              <td><span class="logi-pill ${m.active ? 'green' : ''}">${m.active ? '활성' : '중지'}</span></td></tr>`).join('') || '<tr><td colspan="4">아직 팀원이 없습니다. "초기값 붙여넣기"로 한 번에 넣을 수 있습니다.</td></tr>'}</tbody></table>
        </section>
        ${detail()}
      </div>`;
    bind();
  }

  function keep() {
    const q = s => container.querySelector(s);
    if (q('#m-name')) Object.assign(draft, { name: q('#m-name').value, email: q('#m-email').value, role: q('#m-role').value });
    draft.from = q('#m-from').value || thisMonth;
    if (q('#m-proxy')) draft.proxy = q('#m-proxy').checked;
  }

  async function save(active) {
    keep();
    const payload = { id: draft.id, countries: draft.selected, from: draft.from };
    if (data.canManage) Object.assign(payload, { name: draft.name, email: draft.email, role: draft.role, active, perms: draft.matrix, proxy: !!draft.proxy });
    let result;
    if (await run(async () => { result = await logiSend('PUT', '/team', payload); }, `저장했습니다. (담당 국가는 ${monthLabel(payload.from)}부터)`)) {
      await run(() => load(result.id));
      showAccounts(result.created);
    }
  }

  function bind() {
    const on = (sel, type, fn) => container.querySelectorAll(sel).forEach(el => el.addEventListener(type, e => fn(el, e)));
    on('[data-pick]', 'click', el => { open(data.members.find(m => String(m.id) === el.dataset.pick)); render(); });
    on('[data-pick]', 'keydown', (el, e) => { if (e.key === 'Enter') el.click(); });
    on('#t-search', 'input', el => {
      search = el.value;
      container.querySelectorAll('[data-pick]').forEach(tr => { tr.hidden = !matches(data.members.find(m => String(m.id) === tr.dataset.pick)); });
    });
    on('#t-add', 'click', () => { open(blank()); render(); container.querySelector('#m-name').focus(); });
    on('#t-import', 'click', importList);
    on('#m-role', 'change', () => { keep(); draft.matrix = { ...data.defaults[draft.role] }; render(); });
    on('[data-drop]', 'click', el => { keep(); draft.selected = draft.selected.filter(c => c !== el.dataset.drop); render(); });
    on('#m-add-country', 'change', el => {
      if (!el.value) return;
      keep();
      draft.selected = me.assignable.filter(c => draft.selected.includes(c) || c === el.value);
      render();
    });
    on('[data-v]', 'change', el => {
      const key = el.dataset.v, edit = container.querySelector(`[data-e="${key}"]`);
      if (el.checked) draft.matrix[key] = 'v'; else { delete draft.matrix[key]; edit.checked = false; }
      edit.disabled = !el.checked;
    });
    on('[data-e]', 'change', el => { draft.matrix[el.dataset.e] = el.checked ? 've' : 'v'; });
    on('#m-save', 'click', () => save(draft.active));
    on('#m-toggle', 'click', () => {
      if (!draft.active || confirm('이 팀원을 중지할까요? 내부 담당자는 로그인할 수 없게 됩니다.')) save(!draft.active);
    });
    on('#m-reset', 'click', async () => {
      let account;
      if (confirm('비밀번호를 새로 만들까요?') && await run(async () => { account = await logiSend('POST', `/team/${draft.id}/reset-password`); })) showAccounts([account]);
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
      let result;
      await run(async () => {
        result = await logiSend('POST', '/team/import', { text: body.querySelector('#t-text').value });
        showToast(esc(result.message), 'success');
        if (result.errors.length) alert(`반영하지 못한 항목\n${result.errors.join('\n')}`);
        closeModal();
      });
      await run(() => load(draft.id));
      showAccounts(result?.created);
    });
  }
  await run(() => load());
}
