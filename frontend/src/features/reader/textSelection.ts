/**
 * Dragging a selection into empty space makes the browser jump to some far-off word, because the words
 * of a page are placed one by one. As in the pdf.js viewer, a sheet that cannot be selected lies under
 * the words, right next to the word being selected, so the selection stops there.
 */
export function keepSelectionNearPointer(): () => void {
  const sheet = document.createElement('div');
  sheet.className = 'endOfContent';
  sheet.style.top = '0';
  const isFirefox = CSS.supports('-moz-user-select', 'none');

  const place = () => {
    const selection = document.getSelection();
    const word = selection?.focusNode?.parentElement;
    const layer = word?.parentElement;
    if (!selection?.anchorNode || !selection.focusNode || !word || !layer?.classList.contains('textLayer')) return;
    if (isFirefox) {
      if (sheet.parentElement !== layer) layer.append(sheet); // Firefox only needs it to be there
      return;
    }
    const order = selection.anchorNode.compareDocumentPosition(selection.focusNode);
    const isBackward =
      order === 0 ? selection.focusOffset < selection.anchorOffset : !!(order & Node.DOCUMENT_POSITION_PRECEDING);
    if (isBackward) word.before(sheet);
    else word.after(sheet);
  };
  // A quick drag skips the last letters: once the pointer is past the word, take all of it
  const finishWord = (e: PointerEvent) => {
    if (e.target !== sheet || !(e.buttons & 1)) return;
    const selection = document.getSelection();
    const text = selection?.focusNode;
    if (!selection || !(text instanceof Text) || !text.parentElement) return;
    const { left, right } = text.parentElement.getBoundingClientRect();
    if (e.clientX > right) selection.extend(text, text.length);
    else if (e.clientX < left) selection.extend(text, 0);
  };
  // Gone before a selection is read: it would count as a rectangle the size of the page
  const remove = () => sheet.remove();

  document.addEventListener('selectionchange', place);
  document.addEventListener('pointermove', finishWord);
  document.addEventListener('pointerdown', remove, true);
  document.addEventListener('pointerup', remove, true);
  return () => {
    remove();
    document.removeEventListener('selectionchange', place);
    document.removeEventListener('pointermove', finishWord);
    document.removeEventListener('pointerdown', remove, true);
    document.removeEventListener('pointerup', remove, true);
  };
}
