import { getRoutes, addRoute, updateRoute, deleteRoute, bulkAddRoutes, generateId, isSuperAdmin } from '../store.js';
import { showModal, closeModal } from '../components/Modal.js';
import { showToast } from '../components/Toast.js';
import { parseCSV, generateCSV, downloadCSV, readFileAsText } from '../utils/csv.js';
import { parseManagers, formatManagers, collectManagers, MANAGER_MAX_LENGTH } from '../utils/managers.js';

// ─── 권역 목록 (7개 고정) ────────────────────────────────────────────────────
const REGIONS = [
  { value: 'southeast_asia', label: '동남아시아' },
  { value: 'northeast_asia', label: '동북아시아' },
  { value: 'north_america',  label: '북미' },
  { value: 'europe_med',     label: '유럽 및 지중해' },
  { value: 'oceania',        label: '오세아니아' },
  { value: 'latin_america',  label: '중남미' },
  { value: 'russia_cis',     label: '러시아 및 CIS' },
];

export function getRegionLabel(value) {
  const found = REGIONS.find(r => r.value === value);
  return found ? found.label : (value || '');
}

function regionSelectOptions(selectedValue = '') {
  return `<option value="">-- 선택 --</option>` +
    REGIONS.map(r =>
      `<option value="${r.value}" ${selectedValue === r.value ? 'selected' : ''}>${r.label}</option>`
    ).join('');
}

export async function renderRoutesPage(container) {
  async function render() {
    const routes = await getRoutes();
    const canEdit = isSuperAdmin();

    container.innerHTML = `
      <div class="page-header">
        <h2>🗺️ 노선 관리</h2>
        <div class="header-actions">
          ${canEdit ? `
            <button id="btn-add-route" class="btn btn-primary">노선 추가</button>
            <input type="file" id="csv-upload-input" accept=".csv" style="display: none;">
            <button id="btn-upload-csv" class="btn btn-outline">CSV 업로드</button>
          ` : ''}
          <button id="btn-download-csv" class="btn btn-outline">CSV 다운로드</button>
          ${!canEdit ? `<span style="font-size:var(--font-xs);color:var(--text-muted);align-self:center;">👁️ 조회 전용 (편집은 최고관리자만 가능)</span>` : ''}
        </div>
      </div>
      
      <div class="card table-container">
        <table class="data-table" style="width: 100%; border-collapse: collapse;">
          <thead>
            <tr>
              <th>No</th>
              <th>국가</th>
              <th>POD</th>
              <th>권역</th>
              <th>담당자</th>
              ${canEdit ? '<th>액션</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${routes.length > 0 ? routes.map(route => `
              <tr>
                <td>${route.no}</td>
                <td>${route.country}</td>
                <td>${route.pod}</td>
                <td>${route.region ? `<span class="badge badge-preparing" style="font-weight:500;">${getRegionLabel(route.region)}</span>` : '<span style="color:var(--text-muted);">-</span>'}</td>
                <td>${formatManagers(route.manager)}</td>
                ${canEdit ? `
                <td>
                  <button class="btn btn-sm btn-outline btn-edit" data-id="${route.id}">편집</button>
                  <button class="btn btn-sm btn-danger btn-delete" data-id="${route.id}">삭제</button>
                </td>` : ''}
              </tr>
            `).join('') : `<tr><td colspan="${canEdit ? 6 : 5}" style="text-align:center;">등록된 노선이 없습니다.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;

    // Events — 편집 버튼은 최고관리자만
    if (canEdit) {
      container.querySelector('#btn-add-route').addEventListener('click', () => {
        openRouteModal(null, routes);
      });

      container.querySelector('#btn-upload-csv').addEventListener('click', () => {
        container.querySelector('#csv-upload-input').click();
      });

      container.querySelector('#csv-upload-input').addEventListener('change', async (e) => {
        if (e.target.files.length > 0) {
          try {
            const file = e.target.files[0];
            const text = await readFileAsText(file);
            const data = parseCSV(text);
            if (data && data.length > 0) {
              const routesToAdd = data
                .filter(row => row['No'] && row['국가'] && row['POD'])
                .map(row => {
                  const regionRaw = row['권역'] || '';
                  const regionMatch = REGIONS.find(r => r.label === regionRaw.trim() || r.value === regionRaw.trim());
                  return {
                    no: row['No'],
                    country: row['국가'],
                    pod: row['POD'],
                    region: regionMatch ? regionMatch.value : '',
                    manager: formatManagers(row['담당자'])
                  };
                });
              const tooLong = routesToAdd.find(r => r.manager.length > MANAGER_MAX_LENGTH);
              if (tooLong) {
                showToast(`No ${tooLong.no} 노선의 담당자가 너무 많습니다 (${MANAGER_MAX_LENGTH}자 이내)`, 'error');
              } else if (routesToAdd.length > 0) {
                await bulkAddRoutes(routesToAdd);
                showToast(`CSV 업로드 완료 (${routesToAdd.length}건)`);
                await render();
              }
            }
          } catch (err) {
            showToast('CSV 처리 중 오류 발생', 'error');
          }
        }
        e.target.value = '';
      });
    }

    container.querySelector('#btn-download-csv').addEventListener('click', async () => {
      const routes = await getRoutes();
      const exportData = routes.map(r => ({
        No: r.no,
        국가: r.country,
        POD: r.pod,
        권역: getRegionLabel(r.region),
        담당자: formatManagers(r.manager)
      }));
      const csvContent = generateCSV(exportData);
      downloadCSV(csvContent, 'routes.csv');
    });

    container.querySelectorAll('.btn-edit').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const id = e.target.dataset.id;
        const allRoutes = await getRoutes();
        const route = allRoutes.find(r => r.id === id);
        if (route) openRouteModal(route, allRoutes);
      });
    });

    container.querySelectorAll('.btn-delete').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const id = e.target.dataset.id;
        if (confirm('정말로 이 노선을 삭제하시겠습니까?')) {
          await deleteRoute(id);
          showToast('삭제되었습니다.');
          await render();
        }
      });
    });
  }

  function openRouteModal(route, allRoutes) {
    const isEdit = !!route;
    const selected = new Set(parseManagers(route?.manager));   // 선택한 순서 유지
    const options = new Set(collectManagers(allRoutes));
    const content = `
      <form id="route-form">
        <div class="form-group">
          <label>No</label>
          <input type="text" id="route-no" class="form-input" value="${route ? route.no : ''}" required>
        </div>
        <div class="form-group">
          <label>국가</label>
          <input type="text" id="route-country" class="form-input" value="${route ? route.country : ''}" required>
        </div>
        <div class="form-group">
          <label>POD</label>
          <input type="text" id="route-pod" class="form-input" value="${route ? route.pod : ''}" required>
        </div>
        <div class="form-group">
          <label>권역</label>
          <select id="route-region" class="form-select">
            ${regionSelectOptions(route ? route.region : '')}
          </select>
        </div>
        <div class="form-group">
          <label>담당자 <span style="color:var(--text-muted);font-weight:400;">(여러 명 선택 가능)</span></label>
          <div id="manager-options" style="display:flex; flex-wrap:wrap; gap:8px; max-height:160px; overflow-y:auto; margin-bottom:8px;"></div>
          <div style="display:flex; gap:8px;">
            <input type="text" id="route-manager-new" class="form-input" placeholder="목록에 없는 담당자 이름 입력" style="flex:1;">
            <button type="button" class="btn btn-outline" id="btn-add-manager">추가</button>
          </div>
        </div>
        <div class="modal-footer" style="margin-top: 1rem; text-align: right;">
          <button type="button" class="btn btn-outline" id="btn-cancel-route">취소</button>
          <button type="submit" class="btn btn-primary">저장</button>
        </div>
      </form>
    `;

    const modalBody = showModal({
      title: isEdit ? '노선 편집' : '노선 추가',
      content: content
    });

    const optionBox = modalBody.querySelector('#manager-options');
    const newInput = modalBody.querySelector('#route-manager-new');

    function drawManagerOptions() {
      optionBox.replaceChildren(...[...options].map(name => {
        const label = document.createElement('label');
        label.style.cssText = 'display:flex; align-items:center; gap:6px; margin:0; padding:6px 10px; border:1px solid var(--border-color); border-radius:6px; cursor:pointer; color:var(--text-primary);';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = name;
        checkbox.checked = selected.has(name);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) selected.add(name);
          else selected.delete(name);
        });
        label.append(checkbox, name);
        return label;
      }));
    }

    // 입력칸의 이름을 목록에 추가하고 선택 상태로 만듦
    function addTypedManagers() {
      parseManagers(newInput.value).forEach(name => {
        options.add(name);
        selected.add(name);
      });
      newInput.value = '';
      drawManagerOptions();
    }

    modalBody.querySelector('#btn-add-manager').addEventListener('click', addTypedManagers);
    newInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();                      // 엔터로 노선이 바로 저장되지 않게
      if (!e.isComposing) addTypedManagers();  // 한글 조합 중에는 건너뜀
    });
    drawManagerOptions();

    document.getElementById('btn-cancel-route').addEventListener('click', () => {
      closeModal();
    });

    document.getElementById('route-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      addTypedManagers();   // '추가'를 누르지 않고 저장해도 입력한 이름 반영
      const manager = formatManagers([...selected]);
      if (manager.length > MANAGER_MAX_LENGTH) {
        showToast(`담당자가 너무 많습니다 (이름 합계 ${MANAGER_MAX_LENGTH}자 이내)`, 'error');
        return;
      }
      const routeData = {
        no: document.getElementById('route-no').value,
        country: document.getElementById('route-country').value,
        pod: document.getElementById('route-pod').value,
        region: document.getElementById('route-region').value,
        manager
      };

      try {
        if (isEdit) {
          await updateRoute(route.id, routeData);
          showToast('노선이 수정되었습니다.');
        } else {
          await addRoute(routeData);
          showToast('노선이 추가되었습니다.');
        }
        closeModal();
        await render();
      } catch (err) {
        showToast('오류: ' + err.message, 'error');
      }
    });
  }

  await render();
}
