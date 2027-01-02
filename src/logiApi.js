import { getToken, clearSession } from './store.js';
import { showModal, closeModal } from './components/Modal.js';

async function request(path, options = {}) {
  const headers = { Authorization: `Bearer ${getToken()}`, ...options.headers };
  const res = await fetch(`/api/logi${path}`, { ...options, headers });
  const denied = res.status === 403 && /토큰/.test((await res.clone().json().catch(() => ({}))).error || '');
  if (res.status === 401 || denied) {
    clearSession();
    window.location.hash = '#/login';
    throw new Error('인증이 만료되었습니다. 다시 로그인해주세요.');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || '요청 처리 중 오류가 발생했습니다.');
  }
  return res;
}

export const logiGet = async path => (await request(path)).json();

export const logiSend = async (method, path, body) => (await request(path, {
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body || {})
})).json();

export const logiUpload = async (path, file) => (await request(path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/octet-stream' },
  body: file
})).json();

// 저장 이름의 앞부분: 2026-12 → 2026년12월
export const ym = m => `${m.slice(0, 4)}년${m.slice(5, 7)}월`;
export const thisYm = () => ym(new Date(Date.now() + 9 * 3600 * 1000).toISOString());
const cleanName = name => name.replace(/[\\/:*?"<>|]/g, '_');

// 저장할 위치를 고르는 창(Chrome·Edge). id 가 같으면 지난번에 고른 폴더가 열린다
// 창을 띄울 수 없는 브라우저는 null, 사용자가 취소하면 false
async function pickFile(name) {
  if (!window.showSaveFilePicker) return null;
  const open = () => window.showSaveFilePicker({ id: 'logi-save', suggestedName: name });
  try {
    return await open();
  } catch (e) {
    if (e.name === 'AbortError') return false;
    if (e.name !== 'SecurityError') return null;
    // 사유 입력처럼 다른 창을 거치면 브라우저가 한 번 더 눌러 달라고 한다
    return new Promise(resolve => {
      const body = showModal({ title: '파일 저장', content: '<div class="modal-footer"><button class="btn btn-primary" id="logi-pick">저장 위치 고르기</button></div>' });
      body.querySelector('#logi-pick').addEventListener('click', () => {
        closeModal();
        open().then(resolve, err => resolve(err.name === 'AbortError' ? false : null));
      });
    });
  }
}

// saveName 을 주면 그 이름으로 저장 위치를 물어본다. 없으면 서버가 정한 이름으로 바로 내려받는다
export async function logiDownload(path, fallbackName, saveName) {
  const name = saveName && cleanName(saveName);
  const target = name ? await pickFile(name) : null;
  if (target === false) return;
  const res = await request(path);
  const blob = await res.blob();
  if (target) {
    const out = await target.createWritable();
    await out.write(blob);
    await out.close();
    return;
  }
  const match = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('Content-Disposition') || '');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name || (match ? decodeURIComponent(match[1]) : fallbackName);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const won = n => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('en-US'));
export const monthLabel = m => `${m.slice(0, 4)}년 ${Number(m.slice(5))}월`;
