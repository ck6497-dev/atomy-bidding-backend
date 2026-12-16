import { getSession } from '../store.js';
import { navigate, getCurrentRoute } from '../router.js';

// C3 수정: 이전 hashchange 리스너 참조를 저장하여 재호출 시 제거
let _previousHashChangeHandler = null;

export function renderSidebar(container) {
  const session = getSession();
  if (!session) {
    container.innerHTML = '';
    return;
  }
  
  // C3: 이전 리스너 제거
  if (_previousHashChangeHandler) {
    window.removeEventListener('hashchange', _previousHashChangeHandler);
    _previousHashChangeHandler = null;
  }
  
  let menuItems = [];
  if (session.role === 'admin' || session.role === 'super_admin') {
    menuItems = [
      { path: '#/dashboard', icon: '📊', text: '대시보드' },
      { path: '#/routes', icon: '🗺️', text: '노선 관리' },
      { path: '#/forwarders', icon: '🏢', text: '포워더 관리' },
      { path: '#/bidding', icon: '📋', text: '입찰 관리' },
      { path: '#/logi-status', icon: '📦', text: '월 물류비' },
      { path: '#/logi-vendors', icon: '🚚', text: '물류비 업체 관리' },
      { path: '#/logi-data', icon: '🗂️', text: '자료 관리' },
      { path: '#/logi-team', icon: '👥', text: '팀원·담당 국가' }
    ];
    
    if (session.role === 'super_admin') {
      menuItems.push({ path: '#/admins', icon: '👑', text: '팀원(관리자) 관리' });
    }
  } else if (session.role === 'staff') {
    menuItems = [{ path: '#/logi-checks', icon: '📦', text: '월 물류비' }];
  } else if (session.role === 'forwarder') {
    menuItems = [
      { path: '#/rate-entry', icon: '📝', text: '운임 입력' }
    ];
    if (session.logiVendor) menuItems.push({ path: '#/logi-input', icon: '🚢', text: '월 물류비' });
  } else if (session.role === 'logi_vendor') {
    menuItems = [{ path: '#/logi-input', icon: '🚢', text: '월 물류비' }];
  }
  
  const updateActiveState = () => {
    const currentRoute = getCurrentRoute();
    const items = container.querySelectorAll('.sidebar-item');
    items.forEach(item => {
      if (item.getAttribute('href') === currentRoute) {
        item.classList.add('active');
      } else {
        item.classList.remove('active');
      }
    });
  };
  
  const sidebarHtml = `
    <aside class="sidebar">
      <nav class="sidebar-menu">
        ${menuItems.map(item => `
          <a class="sidebar-item" href="${item.path}">
            <span class="sidebar-item-icon">${item.icon}</span>
            <span class="sidebar-item-text">${item.text}</span>
          </a>
        `).join('')}
      </nav>
      <div class="sidebar-footer">
        <small>© 2026 Atomy Bidding</small>
      </div>
    </aside>
  `;
  
  container.innerHTML = sidebarHtml;
  
  const links = container.querySelectorAll('.sidebar-item');
  links.forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      navigate(link.getAttribute('href'));
    });
  });
  
  updateActiveState();
  
  // C3: 새 리스너를 등록하고 참조 저장
  _previousHashChangeHandler = updateActiveState;
  window.addEventListener('hashchange', updateActiveState);
}
