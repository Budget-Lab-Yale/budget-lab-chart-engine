// What 1.23 adds to every live table card, by default and on screen only (src/table/mount.ts): the
// hidden <caption> first in each <table>, the links on footnote markers, and the ids on footnote
// list lines. A test pinning a pre-1.23 card removes exactly these and compares the rest byte for byte.

/** `root`'s innerHTML with the 1.23 live table additions taken out. */
export function withoutTableLiveAdditions(root: Element): string {
  const clone = root.cloneNode(true) as Element;
  for (const cap of Array.from(clone.querySelectorAll("table > caption.tbl-visually-hidden"))) cap.remove();
  for (const a of Array.from(clone.querySelectorAll('sup > a[aria-label^="Note "]'))) a.replaceWith(...Array.from(a.childNodes));
  for (const d of Array.from(clone.querySelectorAll(".tbl-table-footnotes > div[id]"))) d.removeAttribute("id");
  clone.normalize();
  return clone.innerHTML;
}
