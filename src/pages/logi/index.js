// 월 물류비 화면 공통: 탭, 권한, 알림
import '../../styles/logistics.css';
import { logiGet, esc } from '../../logiApi.js';
import { showToast } from '../../components/Toast.js';
import { renderChecks, renderConfirm } from './checks.js';
import { renderVendors, renderTeam } from './admin.js';
import { renderHistory, renderExtra, renderData } from './data.js';

const TABS = [['status', '제출 현황'], ['confirm', '확인 현황'], ['checks', '내 확인 목록'], ['history', '과거 내역 조회'], ['extra', '기타 비용']];
const PAGES = { checks: renderChecks, confirm: renderConfirm, history: renderHistory, extra: renderExtra, data: renderData, vendors: renderVendors, team: renderTeam };
const DATA_TABS = ['sap', 'shipment', 'packing'];

export async function run(task, done) {
  try {
    await task();
    if (done) showToast(done);
    return true;
  } catch (e) {
    showToast(esc(e.message), 'error');
    return false;
  }
}

export function renderLogiPage(name, page = PAGES[name]) {
  return async container => {
    let me;
    if (!await run(async () => { me = await logiGet('/me'); })) return;
    const allowed = name === 'data' ? DATA_TABS.some(t => me.perms[t]) : !!me.perms[name];
    const tabs = TABS.filter(([key]) => me.perms[key]);
    const inGroup = TABS.some(([key]) => key === name);
    container.innerHTML = `
      ${inGroup ? `<nav class="logi-tabs">${tabs.map(([key, label]) => `<a href="#/logi-${key}" class="${key === name ? 'active' : ''}">${label}</a>`).join('')}</nav>` : ''}
      <div class="logi-body"></div>`;
    container.innerHTML = `<div class="logi-page">${container.innerHTML}</div>`;
    const body = container.querySelector('.logi-body');
    if (!allowed) {
      body.innerHTML = '<div class="logi-card">이 메뉴의 권한이 없습니다. 최고관리자에게 요청해 주세요.</div>';
      return;
    }
    await page(body, me);
  };
}
