// 엑셀처럼 움직이는 입력 표: input.logi-g[data-row][data-col]
export function excelGrid(root, onPasteValue) {
  const at = (row, col) => root.querySelector(`input.logi-g[data-row="${row}"][data-col="${col}"]`);
  root.querySelectorAll('input.logi-g').forEach(input => {
    const row = Number(input.dataset.row), col = Number(input.dataset.col);
    input.addEventListener('focus', () => input.select());
    input.addEventListener('keydown', e => {
      let move = { ArrowDown: [1, 0], ArrowUp: [-1, 0], Enter: [e.shiftKey ? -1 : 1, 0] }[e.key];
      const all = input.selectionStart === 0 && input.selectionEnd === input.value.length;
      if (e.key === 'ArrowRight' && (all || input.selectionStart === input.value.length)) move = [0, 1];
      if (e.key === 'ArrowLeft' && (all || input.selectionEnd === 0)) move = [0, -1];
      if (!move || e.isComposing) return;
      const next = at(row + move[0], col + move[1]);
      if (next || e.key === 'Enter') e.preventDefault();
      next?.focus();
    });
    // 엑셀에서 복사한 여러 칸 붙여넣기
    input.addEventListener('paste', e => {
      const text = e.clipboardData.getData('text').replace(/\r/g, '').replace(/\n+$/, '');
      if (input.readOnly || input.disabled || !/[\t\n]/.test(text)) return;
      e.preventDefault();
      text.split('\n').forEach((line, r) => line.split('\t').forEach((value, c) => {
        const target = at(row + r, col + c);
        if (target) onPasteValue(target, value.trim().replace(/\.0+$/, ''));
      }));
    });
  });
}
