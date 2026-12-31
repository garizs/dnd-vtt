const styles = 'style, link[rel="stylesheet"]';

/** Держит в документе кадра те же стили, что на странице, включая загруженные позже. Возвращает отписку. */
export function mirrorStyles(from: Document, to: Document): () => void {
  const copies = new Map<Element, Node>();

  function sync() {
    const sources = [...from.querySelectorAll(styles)];
    const present = new Set(sources);
    for (const [source, copy] of copies) {
      if (present.has(source)) continue;
      to.head.removeChild(copy);
      copies.delete(source);
    }
    // From the last to the first, so the place of every copy is right before the next one.
    // A copy that is already in order stays untouched: moving a link would load it again.
    let next: Node | null = null;
    for (const source of sources.reverse()) {
      let copy = copies.get(source);
      if (!copy) {
        copy = source.cloneNode(true);
        copies.set(source, copy);
        to.head.insertBefore(copy, next);
      } else {
        if (copy.textContent !== source.textContent) copy.textContent = source.textContent;
        if (next && copy.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_PRECEDING) to.head.insertBefore(copy, next);
      }
      next = copy;
    }
  }

  sync();
  const observer = new MutationObserver(sync);
  observer.observe(from.head, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
}
