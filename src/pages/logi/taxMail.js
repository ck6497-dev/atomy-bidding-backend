// 세금계산서 요청 메일 (확인 현황과 제출 현황이 같이 쓴다)
import { logiSend, esc, won, monthLabel } from '../../logiApi.js';
import { sendEmailApi, getSession } from '../../store.js';
import { showModal, closeModal } from '../../components/Modal.js';
import { showToast } from '../../components/Toast.js';

export const sentText = log => `${new Date(log.at).toLocaleString('ko-KR')} · ${log.by_email}`;

// 저장해 둔 메일 문구에 받을 이메일이 빠져 있어도 항상 넣는다 (맺음 인사 앞)
export function withInvoiceEmail(text, email) {
  if (!email || text.includes(email)) return text;
  const block = `■ 세금계산서 받을 이메일: ${email}\n위 이메일로 발행해 주세요.`;
  const at = text.lastIndexOf('\n감사합니다');
  return at < 0 ? `${text.trimEnd()}\n\n${block}` : `${text.slice(0, at).trimEnd()}\n\n${block}\n${text.slice(at)}`;
}

export function openTaxMail({ vendor: v, template, month, onSent }) {
  // 관세사는 해상·항공 대신 수수료 두 가지를 적는다
  const costLines = /해상: \{해상금액\}원\s*항공: \{항공금액\}원/;
  const fees = text => v.type === 'warehouse' ? text.replace(costLines, `물류 운영 위탁 수수료: ${won(v.seaTotal)}원`) : v.type !== 'broker' ? text : text.replace(/해상: \{해상금액\}원\s*항공: \{항공금액\}원/, `CO 발행수수료: ${won(v.coFee)}원\n수출신고 수수료: ${won(v.declFee)}원${v.etcFee ? `\n기타 금액: ${won(v.etcFee)}원` : ''}`);
  const fill = text => fees(text).replaceAll('{내메일}', getSession()?.email || '').replaceAll('{업체명}', v.name).replaceAll('{월}', monthLabel(month))
    .replaceAll('{해상금액}', won(v.seaTotal)).replaceAll('{항공금액}', won(v.airTotal));
  const subject = fill(template.subject), text = withInvoiceEmail(fill(template.body), getSession()?.email), last = v.mails.at(-1);
  const body = showModal({
    title: '세금계산서 요청 메일 미리보기',
    content: `${last ? `<p class="logi-error">이미 발송했습니다 (${esc(sentText(last))})</p>` : ''}
      <p><b>받는 사람</b> ${v.taxEmails.map(esc).join(', ')}</p><p><b>제목</b> ${esc(subject)}</p>
      <div class="logi-preview">${esc(text)}</div>
      <div class="modal-footer"><button class="btn btn-primary" id="logi-send">보내기</button></div>`
  });
  body.querySelector('#logi-send').addEventListener('click', async e => {
    if (last && !confirm('이미 보낸 메일입니다. 한 번 더 보낼까요?')) return;
    e.target.disabled = true;
    const receivers = v.taxEmails.join(', ');
    try {
      await sendEmailApi(receivers, subject, `<div style="white-space:pre-wrap">${esc(text)}</div>`, true, true);
      await logiSend('POST', `/confirm/${month}/mail-sent`, { forwarderId: v.id, receivers });
      showToast('메일을 보냈습니다.');
      closeModal();
      await onSent();
    } catch (err) {
      showToast(esc(err.message), 'error');
      e.target.disabled = false;
    }
  });
}
