// 세금계산서 요청 메일 (확인 현황과 제출 현황이 같이 쓴다)
import { logiSend, esc, won, monthLabel } from '../../logiApi.js';
import { sendEmailApi } from '../../store.js';
import { showModal, closeModal } from '../../components/Modal.js';
import { showToast } from '../../components/Toast.js';

export const sentText = log => `${new Date(log.at).toLocaleString('ko-KR')} · ${log.by_email}`;

export function openTaxMail({ vendor: v, template, month, onSent }) {
  const fill = text => text.replaceAll('{업체명}', v.name).replaceAll('{월}', monthLabel(month))
    .replaceAll('{해상금액}', won(v.seaTotal)).replaceAll('{항공금액}', won(v.airTotal));
  const subject = fill(template.subject), text = fill(template.body), last = v.mails.at(-1);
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
