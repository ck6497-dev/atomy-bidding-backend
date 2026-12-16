import { getToken, getSession, clearSession } from './store.js';

async function request(path, options = {}) {
  const headers = { Authorization: `Bearer ${getToken()}`, ...options.headers };
  const res = await fetch(`/api/logi${path}`, { ...options, headers });
  const denied = res.status === 403 && /토큰/.test((await res.clone().json().catch(() => ({}))).error || '');
  if (res.status === 401 || denied) {
    const login = getSession()?.role === 'logi_vendor' ? '#/logi-login' : '#/login';
    clearSession();
    window.location.hash = login;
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

export async function logiDownload(path, fallbackName) {
  const res = await request(path);
  const match = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('Content-Disposition') || '');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await res.blob());
  link.download = match ? decodeURIComponent(match[1]) : fallbackName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const won = n => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('en-US'));
export const monthLabel = m => `${m.slice(0, 4)}년 ${Number(m.slice(5))}월`;
