// A browser that translates the page puts an element of its own in the place of each text. React still holds the text:
// taking it out, or putting something before it, then fails and stops the app, and a new number never shows. Here the
// text goes back to its place first. The browser then translates it again.
const instead = new WeakMap<Node, ChildNode>();

function putBack(text: Node) {
  const other = instead.get(text);
  if (!other) return;
  instead.delete(text);
  if (other.parentNode && !text.parentNode) other.replaceWith(text);
}

export function mindTranslation() {
  const changed = new MutationObserver(all => all.forEach(m => putBack(m.target)));
  new MutationObserver(all => {
    for (const m of all)
      for (const text of m.removedNodes) {
        if (text.nodeType !== Node.TEXT_NODE || text.parentNode) continue;
        const other = [...m.addedNodes, m.previousSibling, m.nextSibling].find(n => n?.nodeName === "FONT");
        if (!other) continue;
        instead.set(text, other as ChildNode);
        changed.observe(text, { characterData: true });
      }
  }).observe(document.documentElement, { childList: true, subtree: true });

  const { removeChild, insertBefore } = Node.prototype;
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) putBack(child);
    return child.parentNode === this ? (removeChild.call(this, child) as T) : child;
  };
  Node.prototype.insertBefore = function <T extends Node>(this: Node, node: T, before: Node | null): T {
    if (before && before.parentNode !== this) putBack(before);
    return insertBefore.call(this, node, before?.parentNode === this ? before : null) as T;
  };
}
