/** Selection is quoted text, never a recipient or permission claim. */
export function selectedMessageText(selection: Selection | null) {
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed)
    return "";
  const range = selection.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  const body = element?.closest('[data-testid="message-body"]');
  if (
    !body ||
    !body.closest(
      '[data-testid="message-timeline"], [data-testid="message-thread-panel"]',
    ) ||
    element?.closest('input, textarea, [contenteditable], [role="textbox"]') ||
    !body.contains(range.startContainer) ||
    !body.contains(range.endContainer)
  )
    return "";
  return selection.toString().slice(0, 1600);
}
