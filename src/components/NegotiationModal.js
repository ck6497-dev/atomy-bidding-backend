import { showModal } from './Modal.js';
import { formatCurrency } from '../utils/format.js';
import { RATE_FIELDS, priceDiff } from '../utils/negotiation.js';

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const cell = 'padding:8px 10px; border-bottom:1px solid var(--border-color); white-space:nowrap;';
const num = `${cell} text-align:right; font-variant-numeric:tabular-nums;`;

// 차이 표시: ▼ 인하(초록) / ▲ 인상(빨강)
function diffText(diff, percent) {
  if (diff === null) return '<span style="color:var(--text-muted);">-</span>';
  const cls = diff < 0 ? 'down' : 'up';
  const mark = diff < 0 ? '▼' : '▲';
  return `<span class="rate-diff ${cls}">${mark} ${formatCurrency(Math.abs(diff))} (${Math.abs(percent).toFixed(1)}%)</span>`;
}

function priceCells(pair) {
  const diff = pair ? priceDiff(pair) : null;
  return `
    <td style="${num}">${formatCurrency(pair?.initial)}</td>
    <td style="${num}">${formatCurrency(pair?.final)}</td>
    <td style="${num}">${diffText(diff, diff === null ? 0 : diff / pair.initial * 100)}</td>`;
}

function table(headers, rows) {
  return `
    <div style="overflow-x:auto;">
      <table style="width:100%; border-collapse:collapse; font-size:var(--font-sm); color:var(--text-primary);">
        <thead><tr>${headers.map(h => `<th style="${cell} text-align:center; color:var(--text-secondary);">${h}</th>`).join('')}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

export function showNegotiationModal({ bidding, routes, forwarders, summary }) {
  const priceHeaders = RATE_FIELDS.flatMap(f => [`${f.label} 최초`, `${f.label} 최종`, `${f.label} 차이`]);
  const forwarderName = new Map(forwarders.map(f => [f.id, f.name]));

  const forwarderRows = summary.byForwarder.map(row => `
    <tr>
      <td style="${cell}">${escapeHtml(row.forwarder.name)}</td>
      <td style="${num}">${row.count}개 노선</td>
      ${RATE_FIELDS.map(({ key }) => `<td style="${num}">${row[key] ? diffText(row[key].average, row[key].percent) : '-'}</td>`).join('')}
    </tr>`).join('');

  // 가격이 바뀐 노선만: 노선 최저가 줄 + 바꾼 포워더 줄
  const routeRows = routes
    .filter(route => summary.changed.some(e => e.routeId === route.id))
    .map(route => {
      const lowest = summary.lowest.get(route.id) || {};
      const name = `${escapeHtml(route.no)}. ${escapeHtml(route.country)} · ${escapeHtml(route.pod)}`;
      return `
        <tr style="background:var(--bg-primary); font-weight:700;">
          <td style="${cell}">${name}</td>
          <td style="${cell}">노선 최저가</td>
          ${RATE_FIELDS.map(({ key }) => priceCells(lowest[key])).join('')}
        </tr>
        ${summary.changed.filter(e => e.routeId === route.id).map(entry => `
          <tr>
            <td style="${cell}"></td>
            <td style="${cell}">${escapeHtml(forwarderName.get(entry.forwarderId))}</td>
            ${RATE_FIELDS.map(({ key }) => priceCells(entry[key])).join('')}
          </tr>`).join('')}`;
    }).join('');

  const content = summary.changed.length === 0
    ? '<p style="color:var(--text-secondary);">가격 변경 내역이 없습니다.</p>'
    : `
      <h4 style="margin:0 0 8px; color:var(--text-primary);">포워더별 평균 변동 (가격을 바꾼 노선 기준)</h4>
      ${table(['포워더', '변경', ...RATE_FIELDS.map(f => `${f.label} 평균`)], forwarderRows)}
      <h4 style="margin:20px 0 8px; color:var(--text-primary);">노선별 최초가 → 최종가</h4>
      ${table(['노선', '구분', ...priceHeaders], routeRows)}`;

  const body = showModal({
    title: `🤝 협상 성과 — ${escapeHtml(bidding.title)}`,
    content
  });
  const modal = body.closest('.modal');
  modal.style.maxWidth = '1100px';
  modal.style.width = '95vw';
  body.style.maxHeight = '70vh';
  body.style.overflowY = 'auto';
}
