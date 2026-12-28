// 업체와 팀에 가는 메일의 공통 모양. 메일 프로그램이 읽을 수 있게 스타일은 태그에 직접 넣는다
export const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// 메일 프로그램이 표와 목록에 글꼴을 물려주지 않을 때가 있어 글자가 있는 태그마다 같은 값을 넣는다
const FONT = "font-family:'Malgun Gothic',sans-serif;font-size:14px;line-height:1.7";

export const wrap = (...parts) => `<div style="max-width:600px;${FONT};color:#222">${parts.join('')}</div>`;

export const p = text => `<p style="${FONT};margin:0 0 12px">${text}</p>`;

export const section = (title, body) => `<div style="margin:24px 0 0"><div style="${FONT};font-weight:bold;color:#0b5e86;border-bottom:2px solid #0b5e86;padding-bottom:4px;margin-bottom:10px">${title}</div>${body}</div>`;

export const table = rows => `<table style="border-collapse:collapse;width:100%">${rows.map(([label, value]) =>
  `<tr><th style="${FONT};text-align:left;vertical-align:top;white-space:nowrap;background:#f3f6f8;border:1px solid #dde3e8;padding:7px 12px;width:110px">${label}</th><td style="${FONT};border:1px solid #dde3e8;padding:7px 12px">${value}</td></tr>`).join('')}</table>`;

export const steps = items => `<ol style="margin:0;padding-left:22px">${items.map(i => `<li style="${FONT};margin-bottom:6px">${i}</li>`).join('')}</ol>`;

export const link = url => `<a href="${url}" style="${FONT}">${url}</a>`;

export const footer = text => `<div style="${FONT};margin-top:24px;padding-top:12px;border-top:1px solid #dde3e8;color:#555">${text}</div>`;

export const flow = () => section('진행 절차', p('<b>사이트 입력·제출</b> → <b>애터미 담당자 확인</b> → <b>세금계산서 발행 요청 메일</b>') + p('마감 메일은 따로 보내 주지 않으셔도 됩니다.'));
