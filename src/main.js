import { renderLogiPage } from './pages/logi/index.js';
import { getSession, isAdmin, isSuperAdmin, isForwarder, clearSession } from './store.js';
import { registerRoute, navigate, initRouter } from './router.js';
import { renderHeader, initTheme } from './components/Header.js';
import { renderSidebar } from './components/Sidebar.js';
import { renderLoginPage } from './pages/LoginPage.js';
import { renderDashboardPage } from './pages/DashboardPage.js';
import { renderRoutesPage } from './pages/RoutesPage.js';
import { renderForwardersPage } from './pages/ForwardersPage.js';
import { renderBiddingPage } from './pages/BiddingPage.js';
import { renderRateEntryPage } from './pages/RateEntryPage.js';
import { renderAdminsPage } from './pages/AdminsPage.js';
import { renderLogiInputPage } from './pages/LogiInputPage.js';
import { renderLogiStatusPage } from './pages/LogiStatusPage.js';

document.addEventListener('DOMContentLoaded', () => {
  // 저장된 테마를 가장 먼저 적용 (화면 깜빡임 방지)
  initTheme();

  const appContainer = document.getElementById('app');
  if (!appContainer) return;

  function renderAppLayout() {
    const session = getSession();
    if (!session) {
      appContainer.innerHTML = '<div id="main-content"></div>';
      return document.getElementById('main-content');
    }
    
    appContainer.innerHTML = `
      <div id="header-container"></div>
      <div id="sidebar-container"></div>
      <main class="main-content" id="main-content"></main>
    `;
    
    renderHeader(document.getElementById('header-container'));
    renderSidebar(document.getElementById('sidebar-container'));
    
    return document.getElementById('main-content');
  }

  // Route handler wrapper — supports async page renderers
  function withLayout(pageRenderer, requiredRole) {
    return async (container) => {
      const session = getSession();
      // 내부 담당자는 월 물류비 화면만
      if (session?.role === 'staff' && requiredRole !== 'logi') return navigate('#/logi-checks');
      // 물류비 업체는 본인 입력 화면만. 입찰 링크를 열면 입찰 계정으로 다시 로그인
      if (session?.role === 'logi_vendor' && requiredRole !== 'logi-vendor') {
        if (requiredRole !== 'forwarder') return navigate('#/logi-input');
        clearSession();
        return navigate('#/login');
      }
      if (requiredRole === 'logi' && !isAdmin() && session?.role !== 'staff') return navigate(session ? '#/rate-entry' : '#/login');
      const hash = window.location.hash || '';
      const queryString = hash.includes('?') ? hash.split('?')[1] : '';
      const urlParams = new URLSearchParams(queryString);
      const targetEmail = urlParams.get('email');

      if (requiredRole === 'admin' && !isAdmin()) {
        return navigate('#/rate-entry');
      }

      if (requiredRole === 'super_admin' && !isSuperAdmin()) {
        return navigate(isAdmin() ? '#/dashboard' : '#/rate-entry');
      }

      if (requiredRole === 'logi-vendor' && session?.role !== 'logi_vendor') {
        if (isAdmin()) return navigate('#/logi-status');
        clearSession();
        return navigate('#/logi-login');
      }

      if (requiredRole === 'forwarder') {
        // 메일 링크를 통해 특정 이메일로 접속 요청이 들어온 경우
        if (targetEmail && session && session.email !== targetEmail) {
          clearSession();
          return navigate('#/login?email=' + encodeURIComponent(targetEmail));
        }
        // 관리자로 로그인된 상태에서 포워더 전용 운임입력 메일 링크 클릭 시
        if (!isForwarder()) {
          if (session && isAdmin()) {
            clearSession();
            return navigate('#/login' + (targetEmail ? '?email=' + encodeURIComponent(targetEmail) : ''));
          }
          return navigate('#/login');
        }
      }
      
      const mainContent = renderAppLayout();
      mainContent.innerHTML = '<div style="display:flex;justify-content:center;align-items:center;height:200px;color:var(--text-secondary);">로딩 중...</div>';
      await pageRenderer(mainContent);
    };
  }

  // Register routes
  registerRoute('#/login', (container) => {
    const mainContent = renderAppLayout();
    renderLoginPage(mainContent);
  });
  
  registerRoute('#/logi-login', () => {
    renderLoginPage(renderAppLayout(), { logi: true });
  });
  
  registerRoute('#/dashboard', withLayout(renderDashboardPage, 'admin'));
  registerRoute('#/routes', withLayout(renderRoutesPage, 'admin'));
  registerRoute('#/forwarders', withLayout(renderForwardersPage, 'admin'));
  registerRoute('#/bidding', withLayout(renderBiddingPage, 'admin'));
  registerRoute('#/rate-entry', withLayout(renderRateEntryPage, 'forwarder'));
  registerRoute('#/admins', withLayout(renderAdminsPage, 'super_admin'));

  registerRoute('#/logi-input', withLayout(renderLogiInputPage, 'logi-vendor'));
  registerRoute('#/logi-status', withLayout(renderLogiPage('status', renderLogiStatusPage), 'logi'));
  for (const name of ['confirm', 'checks', 'history', 'extra', 'data', 'vendors', 'team']) {
    registerRoute(`#/logi-${name}`, withLayout(renderLogiPage(name), 'logi'));
  }

  // Initial navigation
  const session = getSession();
  if (!session) {
    if (!window.location.hash || ['#/login', '#/logi-login', '#/logi-input'].includes(window.location.hash)) {
      // Stay on login (#/logi-input 은 물류비 로그인으로 보낸다)
    } else {
      navigate('#/login');
    }
  } else {
    if (!window.location.hash || window.location.hash === '' || window.location.hash === '#/' || window.location.hash === '#/login') {
      if (isAdmin()) navigate('#/dashboard');
      else if (session.role === 'staff') navigate('#/logi-checks');
      else if (session.role === 'logi_vendor') navigate('#/logi-input');
      else navigate('#/rate-entry');
    }
  }

  initRouter(appContainer);
});
