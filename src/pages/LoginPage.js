import { setSession, setToken, loginApi, setPasswordApi } from '../store.js';
import { navigate } from '../router.js';

const home = role => (role === 'logi_vendor' ? '#/logi-input' : role === 'staff' ? '#/logi-checks' : '#/rate-entry');

export function renderLoginPage(container, { logi = false } = {}) {
  let isSettingPassword = false;
  let currentEmail = '';
  let initialPassword = '';   // 비밀번호 첫 설정 때 서버가 본인 확인에 사용 (메모리에만 보관)

  const hash = window.location.hash || '';
  const queryString = hash.includes('?') ? hash.split('?')[1] : '';
  const urlParams = new URLSearchParams(queryString);
  // 주소창의 값은 그대로 화면에 넣지 않는다 (스크립트 삽입 방지)
  const initialEmail = (urlParams.get('email') || '').replace(/[<>"'&]/g, '');

  const renderForm = () => {
    container.innerHTML = `
      <div class="login-container" style="background: var(--bg-primary); min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 2rem;">
        <div class="login-card" style="background: var(--bg-surface); border: 1px solid var(--border-color); box-shadow: 0 8px 32px rgba(0,0,0,0.5); backdrop-filter: blur(10px); padding: 3rem; border-radius: 1rem; width: 100%; max-width: 400px;">
          <div class="text-center" style="margin-bottom: 2.5rem; text-align: center;">
            <div style="margin-bottom: 1rem; display: flex; align-items: center; justify-content: center; gap: 12px;">
              <img src="/atomy-logo.png" alt="Atomy" style="height: 48px; object-fit: contain;">
              <span style="font-size: 2rem; font-weight: 700; color: var(--accent);">${logi ? '월 물류비' : 'Atomy Bidding'}</span>
            </div>
            <p style="color: var(--text-secondary);">${isSettingPassword ? '최초 로그인 - 비밀번호 설정' : logi ? '애터미 월 물류비 입력 (업체 전용)' : '애터미 해상 운임 비딩 시스템'}</p>
          </div>
          
          ${initialEmail ? `
            <div style="background: rgba(0, 200, 255, 0.1); border: 1px solid var(--accent); padding: 0.75rem 1rem; border-radius: 0.5rem; margin-bottom: 1.5rem; text-align: center; font-size: 0.85rem; color: var(--accent);">
              📧 <strong>${initialEmail}</strong> 계정으로 ${logi ? '물류비를' : '운임을'} 입력하려면 로그인하세요.
            </div>
          ` : ''}

          <form id="login-form">
            ${!isSettingPassword ? `
              <div class="form-group" style="margin-bottom: 1.5rem;">
                <label style="color: var(--text-primary); display: block; margin-bottom: 0.5rem;">이메일 아이디</label>
                <input type="email" id="email" class="form-input" required value="${initialEmail}" placeholder="sales@example.com" style="width: 100%; background: var(--bg-secondary); color: var(--text-primary); border: 1px solid var(--border-color); padding: 0.75rem; border-radius: 0.5rem;">
              </div>
              <div class="form-group" style="margin-bottom: 2rem;">
                <label style="color: var(--text-primary); display: block; margin-bottom: 0.5rem;">비밀번호</label>
                <input type="password" id="password" class="form-input" required placeholder="비밀번호를 입력하세요" style="width: 100%; background: var(--bg-secondary); color: var(--text-primary); border: 1px solid var(--border-color); padding: 0.75rem; border-radius: 0.5rem;">
              </div>
            ` : `
              <div class="form-group" style="margin-bottom: 1.5rem;">
                <label style="color: var(--text-primary); display: block; margin-bottom: 0.5rem;">새 비밀번호</label>
                <input type="password" id="new-password" class="form-input" required placeholder="새 비밀번호 입력" style="width: 100%; background: var(--bg-secondary); color: var(--text-primary); border: 1px solid var(--border-color); padding: 0.75rem; border-radius: 0.5rem;">
              </div>
              <div class="form-group" style="margin-bottom: 2rem;">
                <label style="color: var(--text-primary); display: block; margin-bottom: 0.5rem;">새 비밀번호 확인</label>
                <input type="password" id="new-password-confirm" class="form-input" required placeholder="새 비밀번호 재입력" style="width: 100%; background: var(--bg-secondary); color: var(--text-primary); border: 1px solid var(--border-color); padding: 0.75rem; border-radius: 0.5rem;">
              </div>
            `}
            <button type="submit" class="btn btn-primary" style="width: 100%; padding: 0.75rem; font-size: 1.1rem; border-radius: 0.5rem;">
              ${isSettingPassword ? '비밀번호 설정 및 로그인' : '로그인'}
            </button>
            <div id="error-msg" style="color: #ef4444; margin-top: 1rem; text-align: center; display: none;"></div>
          </form>
        </div>
      </div>
    `;

    const form = container.querySelector('#login-form');
    const errorMsg = container.querySelector('#error-msg');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorMsg.style.display = 'none';
      const submitBtn = form.querySelector('button[type="submit"]');
      submitBtn.disabled = true;

      try {
        if (!isSettingPassword) {
          const email = container.querySelector('#email').value;
          const password = container.querySelector('#password').value;
          
          const result = await loginApi(email, password, logi);
          
          if (result.error) {
            throw new Error(result.error);
          }

          if (result.require_password_setup) {
            isSettingPassword = true;
            currentEmail = result.email;
            initialPassword = password;
            renderForm();
            return;
          }

          // 정상 로그인
          setToken(result.token);
          setSession({
            role: result.user.role,
            email: result.user.email,
            id: result.user.id,
            forwarderId: result.user.forwarderId || null,
            forwarderName: result.user.forwarderName || null
          });
          
          if (result.user.role === 'admin' || result.user.role === 'super_admin') {
            navigate('#/dashboard');
          } else {
            navigate(home(result.user.role));
          }
        } else {
          // 비밀번호 설정
          const newPassword = container.querySelector('#new-password').value;
          const confirmPassword = container.querySelector('#new-password-confirm').value;

          if (newPassword !== confirmPassword) {
            throw new Error('비밀번호가 일치하지 않습니다.');
          }
          const min = logi ? 8 : 6;
          if (newPassword.length < min) {
            throw new Error(`비밀번호는 최소 ${min}자리 이상이어야 합니다.`);
          }

          const result = await setPasswordApi(currentEmail, initialPassword, newPassword, logi);
          if (result.error) {
            throw new Error(result.error);
          }

          setToken(result.token);
          setSession({
            role: result.user.role,
            email: result.user.email,
            id: result.user.id,
            forwarderId: result.user.forwarderId || null,
            forwarderName: result.user.forwarderName || null
          });

          if (result.user.role === 'admin' || result.user.role === 'super_admin') {
            navigate('#/dashboard');
          } else {
            navigate(home(result.user.role));
          }
        }
      } catch (err) {
        errorMsg.textContent = err.message;
        errorMsg.style.display = 'block';
        submitBtn.disabled = false;
      }
    });
  };

  renderForm();
}
