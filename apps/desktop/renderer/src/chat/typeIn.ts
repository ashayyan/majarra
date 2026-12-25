/** Puts words where the cursor stands, as if they were typed, so one Ctrl+Z takes them out again. */
export function typeIn(box: HTMLTextAreaElement, text: string): void {
  box.focus();
  // Old, but the only way to add to a text box that its own undo knows of.
  if (typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)) return;
  box.setRangeText(text, box.selectionStart, box.selectionEnd, 'end');
  box.dispatchEvent(new Event('input', { bubbles: true }));
}
