import Chart from 'chart.js/auto';
import { getUsageApi } from '../store.js';
import { showToast } from '../components/Toast.js';
import { downloadCSV } from '../utils/csv.js';
import '../styles/usage.css';

const MINUTES_KEY = 'atomy_usage_minutes';
const DEFAULT_MINUTES = 3;

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const num = (value, unit = '') => value === null || value === undefined ? '-' : `${value.toLocaleString('ko-KR')}${unit}`;

function readMinutes() {
  const saved = Number(localStorage.getItem(MINUTES_KEY));
  return saved > 0 ? saved : DEFAULT_MINUTES;
}

const savedHours = (rateCount, minutes) => Math.round(rateCount * minutes / 6) / 10;

export async function renderUsagePage(container) {
  let report = null;
  let minutes = readMinutes();
  let charts = [];

  async function load(year) {
    try {
      report = await getUsageApi(year);
      render();
    } catch (err) {
      container.innerHTML = `<p style="color: var(--danger);">불러오기 실패: ${escapeHtml(err.message)}</p>`;
    }
  }

  function tile(label, value, note, id = '') {
    return `
      <div class="card usage-tile">
        <div class="usage-tile-label">${label}</div>
        <div class="usage-tile-value" ${id ? `id="${id}"` : ''}>${value}</div>
        <div class="usage-tile-note">${note}</div>
      </div>`;
  }

  function render() {
    const { summary, monthly, biddings, year, years, trackingSince } = report;
    const since = trackingSince ? `${trackingSince}부터 집계` : '아직 기록 없음';

    container.innerHTML = `
      <div class="page-header">
        <h2>📈 사용 현황</h2>
        <div class="usage-controls">
          <select id="usage-year" class="form-control" aria-label="연도">
            ${years.map(y => `<option value="${y}" ${y === year ? 'selected' : ''}>${y}년</option>`).join('')}
          </select>
          <button id="usage-download" class="btn btn-outline">📥 엑셀(CSV) 내려받기</button>
        </div>
      </div>

      <div class="usage-grid usage-grid-main">
        ${tile('진행한 입찰', num(summary.biddingCount, '건'), `대상 노선 ${num(summary.routeCount, '개')}`)}
        ${tile('접수한 운임', num(summary.rateCount, '건'), `참여 포워더 ${num(summary.forwarderCount, '곳')}`)}
        ${tile('최종제출률', num(summary.submitRate, '%'), '제출 업체 ÷ 대상 업체')}
        ${tile('추정 절감 시간', num(savedHours(summary.rateCount, minutes), '시간'),
          `운임 1건당 <input type="number" id="usage-minutes" min="0.5" step="0.5" value="${minutes}" aria-label="운임 1건당 분"> 분 기준`, 'usage-saved')}
      </div>

      <div class="usage-grid">
        ${tile('월평균 접속 사용자', num(summary.avgActiveUsers, '명'), since)}
        ${tile('자동 발송 메일', num(summary.mailCount, '건'), since)}
        ${tile('평균 제출 시점', summary.avgLeadDays === null ? '-' : `마감 ${summary.avgLeadDays}일 전`, since)}
      </div>

      <div class="usage-grid usage-grid-charts">
        <div class="card usage-chart">
          <h3>월별 접수 운임 (건)</h3>
          <div class="usage-canvas"><canvas id="usage-rate-chart"></canvas></div>
        </div>
        <div class="card usage-chart">
          <h3>월별 접속 사용자 (명)</h3>
          <div class="usage-canvas"><canvas id="usage-user-chart"></canvas></div>
        </div>
      </div>

      <div class="card usage-table-card">
        <h3>입찰별 실적</h3>
        <div class="usage-table-wrap">
          <table class="data-table">
            <thead><tr><th>월</th><th>입찰명</th><th>노선</th><th>운임</th><th>대상 업체</th><th>제출 업체</th><th>제출률</th></tr></thead>
            <tbody>
              ${biddings.map(b => `
                <tr>
                  <td>${b.month}월</td>
                  <td>${escapeHtml(b.title)}${b.status === 'active' ? ' <small>(진행 중)</small>' : ''}</td>
                  <td>${num(b.routeCount)}</td>
                  <td>${num(b.rateCount)}</td>
                  <td>${num(b.targetCount)}</td>
                  <td>${num(b.submittedCount)}</td>
                  <td>${num(b.submitRate, '%')}</td>
                </tr>`).join('') || '<tr><td colspan="7">이 연도의 입찰이 없습니다.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card usage-table-card">
        <h3>월별 요약</h3>
        <div class="usage-table-wrap">
          <table class="data-table">
            <thead><tr><th>월</th><th>입찰</th><th>운임</th><th>접속(팀원)</th><th>접속(포워더)</th><th>메일</th></tr></thead>
            <tbody>
              ${monthly.map(m => `
                <tr><td>${m.month}월</td><td>${num(m.biddingCount)}</td><td>${num(m.rateCount)}</td>
                <td>${num(m.teamUsers)}</td><td>${num(m.forwarderUsers)}</td><td>${num(m.mailCount)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <p class="usage-footnote">
        삭제한 데이터는 집계에서 빠집니다. 대상 업체는 현재 노선 배정 기준이라 과거 제출률은 근사치입니다.
        접속·메일·제출 시점은 기록을 시작한 뒤의 값만 있으며, 절감 시간은 입력한 기준 시간으로 계산한 추정치입니다.
      </p>
    `;

    container.querySelector('#usage-year').addEventListener('change', e => load(Number(e.target.value)));
    container.querySelector('#usage-download').addEventListener('click', download);
    container.querySelector('#usage-minutes').addEventListener('change', e => {
      const value = Number(e.target.value);
      if (!(value > 0)) {
        e.target.value = minutes;
        return showToast('0보다 큰 숫자를 입력해주세요.', 'error');
      }
      minutes = value;
      localStorage.setItem(MINUTES_KEY, String(value));
      container.querySelector('#usage-saved').textContent = num(savedHours(summary.rateCount, minutes), '시간');
    });

    drawCharts();
  }

  function drawCharts() {
    charts.forEach(c => c.destroy());
    const css = getComputedStyle(document.documentElement);
    const color = name => css.getPropertyValue(name).trim();

    const bar = (id, label, data) => new Chart(container.querySelector(id), {
      type: 'bar',
      data: {
        labels: report.monthly.map(m => `${m.month}월`),
        datasets: [{ label, data, backgroundColor: color('--accent'), borderRadius: 4, maxBarThickness: 28 }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false }, ticks: { color: color('--text-secondary') } },
          y: { beginAtZero: true, grid: { color: color('--border-color') }, ticks: { color: color('--text-secondary'), precision: 0 } }
        }
      }
    });

    charts = [
      bar('#usage-rate-chart', '접수 운임', report.monthly.map(m => m.rateCount)),
      bar('#usage-user-chart', '접속 사용자',
        report.monthly.map(m => m.teamUsers === null ? null : m.teamUsers + m.forwarderUsers))
    ];
  }

  function download() {
    const columns = ['월', '입찰명', '노선 수', '접수 운임', '대상 업체', '제출 업체', '제출률(%)', '추정 절감(시간)']
      .map(label => ({ key: label, label }));
    const rows = report.biddings.map(b => ({
      '월': b.month, '입찰명': b.title, '노선 수': b.routeCount, '접수 운임': b.rateCount,
      '대상 업체': b.targetCount, '제출 업체': b.submittedCount, '제출률(%)': b.submitRate,
      '추정 절감(시간)': savedHours(b.rateCount, minutes)
    }));
    if (!rows.length) return showToast('내려받을 데이터가 없습니다.', 'error');
    downloadCSV(rows, columns, `사용현황_${report.year}.csv`);
  }

  // 밝은/어두운 화면을 바꾸면 그래프 색도 다시 맞춤 (화면을 벗어나면 정리)
  const themeWatcher = new MutationObserver(() => {
    if (!container.isConnected) {
      themeWatcher.disconnect();
      charts.forEach(c => c.destroy());
    } else if (report && container.querySelector('#usage-rate-chart')) {
      drawCharts();
    }
  });
  themeWatcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  await load();
}
