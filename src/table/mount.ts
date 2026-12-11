// Live mount layer for table figures. Mirrors mountChart's card scaffold (header, scroll
// wrapper, source line, Data download) but uses the pure table pipeline instead of the chart
// rendering engine. Interactivity (sort, hover, sticky) is wired in Task 11.
import type { TableSpec } from "../spec/table-types.js";
import type { TidyRow } from "../data/index.js";
import type { TableModel, TreeNode } from "./model.js";
import type { TableLayout } from "./layout.js";
import { buildTableModel } from "./model.js";
import { layoutTable, layoutOptionsFromSpec, normalizeMaxLines } from "./layout.js";
import { renderTableHtml, bodyRowOf, fillFootnoteListHtml, linkFootnoteMarkers, captionTable, noteId, fitMarkedHeaders } from "./render-html.js";
import { splitPanes, layoutPanes } from "./panes.js";
import { paneFootnoteLists } from "./pane-footnotes.js";
import { fillNotesKeyHtml } from "./render-html.js";
import { keyEntriesDrawn, modelCells } from "./notes-key.js";
import { buildFigureHeader } from "../engine/live/title-select.js";
import { renderSourceLine, type ScreenChrome } from "../engine/source-line.js";
import { rowsToCsv } from "../data/csv-browser.js";
import { exportTablePng } from "../embed/export-table-png.js";
import { makeMeasureText } from "./measure.js";
import { noteBreakLines, appendRichHtml } from "./richtext.js";
import { notify } from "../engine/live/lifecycle.js";

// Tray-with-down-arrow glyph — same as in render-live.ts, inlined to avoid a cross-module
// private-symbol dependency.
const DOWNLOAD_ICON =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false">' +
  '<path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" ' +
  'stroke-linejoin="round" d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10"/></svg>';

export interface MountTableOptions {
  spec: TableSpec;
  rows: TidyRow[];
  /** Not read: the table sizes to its content, not to a width. Kept so existing callers type-check. */
  width?: number;
  /** Eyebrow line above the title (e.g. "Table 1"). Supplied at mount time, not from the spec. */
  eyebrow?: string;
  /** Override the Data download filename slug. */
  downloadName?: string;
  /** As MountOptions.screenChrome: `{ logo, source, note, downloads }`, each shown unless `false`.
   *  Live-only. `downloads: false` drops the Data and Image buttons; a `collapsible.control:
   *  "footer"` Collapse-all button stays in the footer. */
  screenChrome?: ScreenChrome;
  /** Called after every draw of the mounted table, with a bubbling `tbl-render` CustomEvent of the
   *  same detail from the card. See TableRenderCtx. Live only. */
  onRender?: (ctx: TableRenderCtx) => void;
  /** The title's heading element, `h2` to `h6` (default `h3`). Pane titles of a multi-pane table
   *  become headings one level below (capped at `h6`); without it they stay `<div>`s. */
  headingLevel?: 2 | 3 | 4 | 5 | 6;
}

/** `MountTableOptions.onRender`'s context and the `tbl-render` event's detail. */
export interface TableRenderCtx {
  /** Every `<table>` on screen, one per pane, in draw order. */
  table: HTMLTableElement[];
  /** What drew: the mount (one microtask after mountTable returns), a resize of the card, the
   *  webfont loading, a sort click, or a collapse/expand click. */
  phase: "mount" | "resize" | "fonts" | "sort" | "collapse";
  /** True when the draw replaced the `<table>` elements with new ones, so anything a host added to
   *  the old ones is gone; false when it kept them (an unchanged layout, a sort or a collapse, which
   *  move or hide rows in place). */
  rebuilt: boolean;
}

/** Counter behind notePrefix. */
let mountSeq = 0;

/** A prefix for one mount's footnote ids, unique among the ids already in `doc`. */
function notePrefix(doc: Document): string {
  let prefix: string;
  do prefix = `tbl-${++mountSeq}`; while (doc.querySelector(`[id^="${prefix}-"]`));
  return prefix;
}

const HEADING_LEVELS = [2, 3, 4, 5, 6];

/** Re-tag `el` as `tag`, keeping its class and children. */
function retag(el: Element, tag: string): HTMLElement {
  const h = el.ownerDocument.createElement(tag);
  h.className = el.className;
  h.append(...Array.from(el.childNodes));
  el.replaceWith(h);
  return h;
}

/** The live card's logo: hidden by either `screenChrome.logo: false` or the spec's `chrome.logo:
 *  false`. The PNG export keeps it either way. */
function showLogo(opts: MountTableOptions): boolean {
  return opts.screenChrome?.logo !== false && opts.spec.chrome?.logo !== false;
}

/** The corner wraps live (styles.ts `th.tbl-table-stub-header.is-wrap`) exactly when the layout
 *  wrapped it for the PNG (`cornerLines`: a set stub_width the label would run past). */
function wrapCornerLive(table: HTMLTableElement, layout: TableLayout): void {
  if (layout.cornerLines) table.querySelector("thead th.tbl-table-stub-header")?.classList.add("is-wrap");
}

/** Apply `headingLevel` to a card's title; returns the pane-title tag (`div` when unset). Throws on
 *  a level outside 2 to 6. */
function applyHeadingLevel(card: HTMLElement, level: number | undefined): string {
  if (level == null) return "div";
  if (!HEADING_LEVELS.includes(level)) throw new Error(`mountTable: headingLevel must be 2, 3, 4, 5 or 6 (got ${String(level)})`);
  const title = card.querySelector(".figure-title");
  if (title) retag(title, `h${level}`);
  return `h${Math.min(level + 1, 6)}`;
}

/** The notes + source line below a table card, with its download row, less any part
 *  `opts.screenChrome` turns off. `buildActions` is only called when the downloads are shown;
 *  `footerControl` is the Collapse-all button when it sits in the footer. */
function appendTableFooter(
  card: HTMLElement,
  doc: Document,
  opts: MountTableOptions,
  buildActions: () => HTMLElement,
  footerControl: HTMLElement | undefined,
): void {
  const { spec, screenChrome: show = {} } = opts;
  let actions: HTMLElement | undefined;
  if (show.downloads !== false) {
    actions = buildActions();
  } else if (footerControl) {
    actions = doc.createElement("div");
    actions.className = "figure-downloads";
  }
  if (actions && footerControl) actions.insertBefore(footerControl, actions.firstChild);
  const note = show.note === false
    ? undefined
    : Array.isArray(spec.notes) ? spec.notes.join("\n") : spec.notes;
  const noteLines = noteBreakLines(note);
  renderSourceLine(card, {
    note,
    ...(noteLines ? { noteLines } : {}),
    source: show.source === false ? undefined : spec.source,
    actions,
  });
}

/** Data (CSV) + Image (PNG) download buttons for the table source line. `getCollapsed` (set for
 *  collapsible specs) reads the LIVE collapsed group keys at click time, so the exported PNG
 *  omits exactly the rows the user has collapsed on screen. */
function buildTableDownloadActions(
  doc: Document,
  spec: TableSpec,
  rows: TidyRow[],
  slugOverride?: string,
  getCollapsed?: () => string[],
): HTMLElement {
  // Derive a filename slug from the spec title or the override.
  const base = slugOverride ?? spec.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  const downloads = doc.createElement("div");
  downloads.className = "figure-downloads";

  // ---- Data (CSV) button ----
  const dataBtn = doc.createElement("button");
  dataBtn.type = "button";
  dataBtn.className = "figure-download-btn";
  dataBtn.setAttribute("aria-label", "Download data (CSV)");
  dataBtn.innerHTML = `${DOWNLOAD_ICON}<span>Data</span>`;
  const dataLabel = dataBtn.querySelector("span") as HTMLSpanElement;
  dataBtn.addEventListener("click", () => {
    const original = dataLabel.textContent ?? "Data";
    dataBtn.disabled = true;
    try {
      const csv = rowsToCsv(rows);
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = doc.createElement("a");
      a.href = url;
      a.download = `${base}.csv`;
      doc.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      console.error("Data download failed:", err);
      dataLabel.textContent = "Failed";
      setTimeout(() => { dataLabel.textContent = original; dataBtn.disabled = false; }, 2000);
      return;
    }
    dataBtn.disabled = false;
  });
  downloads.appendChild(dataBtn);

  // ---- Image (PNG) button ----
  const imgBtn = doc.createElement("button");
  imgBtn.type = "button";
  imgBtn.className = "figure-download-btn";
  imgBtn.setAttribute("aria-label", "Download image (PNG)");
  imgBtn.innerHTML = `${DOWNLOAD_ICON}<span>Image</span>`;
  const imgLabel = imgBtn.querySelector("span") as HTMLSpanElement;
  imgBtn.addEventListener("click", () => {
    const original = imgLabel.textContent ?? "Image";
    imgBtn.disabled = true;
    void exportTablePng(spec, rows, {
      filename: `${base}.png`,
      ...(getCollapsed ? { collapsed: getCollapsed() } : {}),
    })
      .then(() => {
        imgBtn.disabled = false;
      })
      .catch((err) => {
        console.error("Image download failed:", err);
        imgLabel.textContent = "Failed";
        setTimeout(() => { imgLabel.textContent = original; imgBtn.disabled = false; }, 2000);
      });
  });
  downloads.appendChild(imgBtn);

  return downloads;
}

/** A table's active sort column and direction (both null when unsorted). */
interface SortState { key: string | null; dir: "asc" | "desc" | null }

/**
 * Sort a row tree (`stub_depth`), rows given in data order. The top-level rows and each parent's
 * children sort by `valueOf`, each row moving with its whole subtree, so a group never splits or
 * mixes with another. A sibling set sorts only when every member has a number (a blank, text,
 * figure_marks or heading cell has none); otherwise it keeps
 * data order (the rows under it still sort). Ties keep data order.
 *
 * A memo travels with the nearest non-memo row above it at its depth that no shallower non-memo
 * row has closed (the total it sits beside; a memo closes nothing, as in treeNodes) and stays
 * directly after that row's subtree. A memo with no
 * such row (one above the first top-level row, or deeper than the row above it) keeps its slot
 * among the rows under the same parent.
 */
function treeSortOrder<T>(
  rows: Array<{ item: T; node: TreeNode }>,
  valueOf: (item: T) => number | null,
  dir: 1 | -1,
): T[] {
  interface Slot { item: T; i: number; value: number | null; fixed: boolean; children: Slot[]; memos: T[] }
  const top: Slot[] = [];
  // The open rows, shallowest first: depths strictly increase, so each depth has at most one.
  const chain: Array<{ depth: number; slot: Slot }> = [];
  const under = (depth: number): Slot[] => {
    let host: Slot | undefined;
    for (const c of chain) if (c.depth < depth) host = c.slot;
    return host ? host.children : top;
  };
  rows.forEach(({ item, node }, i) => {
    if (node.memo) {
      const owner = chain.find((c) => c.depth === node.depth);
      if (owner) owner.slot.memos.push(item);
      else under(node.depth).push({ item, i, value: null, fixed: true, children: [], memos: [] });
      return;
    }
    while (chain.length > 0 && chain[chain.length - 1]!.depth >= node.depth) chain.pop();
    const slot: Slot = { item, i, value: valueOf(item), fixed: false, children: [], memos: [] };
    under(node.depth).push(slot);
    chain.push({ depth: node.depth, slot });
  });

  const out: T[] = [];
  const emit = (set: Slot[]): void => {
    const movable = set.filter((s) => !s.fixed);
    const sorted = movable.every((s) => s.value != null)
      ? [...movable].sort((a, b) => (a.value === b.value ? a.i - b.i : (a.value! - b.value!) * dir))
      : movable;
    let k = 0;
    for (const s of set) {
      const at = s.fixed ? s : sorted[k++]!;
      out.push(at.item);
      emit(at.children);
      out.push(...at.memos);
    }
  };
  emit(top);
  return out;
}

/**
 * Wire live interactivity onto a freshly rendered table: sortable columns (within row groups,
 * or by subtree on a row tree), column hover, and sticky classes. Called once per render — a
 * rebuild in mountTable replaces the table DOM, so this re-runs against the new elements each time. Listeners are tied to the live
 * elements, so none leak across re-renders. `sort` is OWNED BY THE CALLER's mount closure (like
 * the collapse set): it is read back and re-applied here, so the sort survives a rebuild.
 */
function attachTableInteractivity(
  table: HTMLTableElement,
  model: TableModel,
  spec: TableSpec,
  sort: SortState,
  onReorder?: () => void,
  onSort?: () => void,
): void {
  // ---- Sticky classes ----
  // The first column (row labels) pins during horizontal scroll when opted in.
  if (spec.sticky?.firstColumn) {
    table.classList.add("tbl-table--sticky-first");
  }
  // Inter-tier header rules are off by default; opt in via spec.header_tier_rules.
  if (spec.header_tier_rules) {
    table.classList.add("tbl-table--header-tier-rules");
  }

  // ---- Tag leaf header cells with data-col ----
  // render-html doesn't carry a key on header cells, so walk the model's header lattice
  // alongside the DOM thead and stamp data-col onto the <th> that owns each leaf.
  const headerTrs = Array.from(table.querySelectorAll("thead tr"));
  const leafHeaderEls = new Map<string, HTMLTableCellElement>();
  model.headerRows.forEach((tierCells, tierIdx) => {
    const tr = headerTrs[tierIdx];
    if (!tr) return;
    // The DOM tier may begin with the stub corner cell (only on the first tier); the corner
    // carries class tbl-table-stub-header and is not part of model.headerRows.
    const cells = Array.from(tr.children).filter(
      (el) => !el.classList.contains("tbl-table-stub-header"),
    ) as HTMLTableCellElement[];
    tierCells.forEach((mCell, i) => {
      const el = cells[i];
      if (el && mCell.leafKey != null) {
        el.setAttribute("data-col", mCell.leafKey);
        leafHeaderEls.set(mCell.leafKey, el);
      }
    });
  });

  // ---- Column hover (event delegation; robust across re-renders) ----
  // Escape for use inside a double-quoted attribute selector (CSS.escape is absent in jsdom).
  // TODO: this minimal escaper only handles `"` and `\`; real browsers should prefer CSS.escape.
  const escAttr = (s: string): string => s.replace(/["\\]/g, "\\$&");
  const colCells = (key: string): HTMLElement[] =>
    Array.from(table.querySelectorAll(`[data-col="${escAttr(key)}"]`));
  const colKeyOf = (target: EventTarget | null): string | null => {
    const el = target instanceof Element ? target.closest("[data-col]") : null;
    return el ? el.getAttribute("data-col") : null;
  };
  table.addEventListener("pointerover", (ev) => {
    const key = colKeyOf(ev.target);
    if (key == null) return;
    for (const c of colCells(key)) c.classList.add("is-col-hover");
  });
  table.addEventListener("pointerout", (ev) => {
    const key = colKeyOf(ev.target);
    if (key == null) return;
    for (const c of colCells(key)) c.classList.remove("is-col-hover");
  });

  // ---- Sort ----
  if (!spec.sort) return;

  const tbodyEl = table.querySelector("tbody");
  if (!tbodyEl) return;
  const tbody: HTMLTableSectionElement = tbodyEl;

  // Capture the original tbody child order once so the "none" state can be restored exactly.
  const originalOrder = Array.from(tbody.children) as HTMLElement[];

  // Sort reads the model value (authoritative) rather than parsing rendered cell text.
  const leafIndex = new Map(model.leaves.map((l, i) => [l.key, i]));

  function valueFor(rowEl: HTMLElement, leafIdx: number): number | null {
    return bodyRowOf(rowEl)?.cells[leafIdx]?.value ?? null;
  }

  // A row tree (stub_depth) sorts by its structure, read from the model rows in data order. Every
  // body <tr> of a tree table is a tree row (it draws no group rows); any other table sorts in runs.
  const treeRows = originalOrder.map((el) => ({ item: el, node: bodyRowOf(el)?.tree }));
  const tree = treeRows.length > 0 && treeRows.every((r) => r.node != null)
    ? (treeRows as Array<{ item: HTMLElement; node: TreeNode }>)
    : undefined;

  function applySort(): void {
    if (sort.key == null || sort.dir == null) {
      // Restore original order.
      tbody.replaceChildren(...originalOrder);
      // Collapsed rows are hidden via a DOM property on the row elements themselves, so it
      // travels with them through the reorder — this re-apply is a belt-and-suspenders sync
      // (e.g. re-stamping toggle aria-expanded) rather than a correctness requirement.
      onReorder?.();
      return;
    }
    const leafIdx = leafIndex.get(sort.key);
    if (leafIdx == null) return;
    const dir = sort.dir === "asc" ? 1 : -1;
    if (tree) {
      tbody.replaceChildren(...treeSortOrder(tree, (el) => valueFor(el, leafIdx), dir));
      onReorder?.();
      return;
    }

    // Partition tbody children into runs of data rows separated by group rows (boundaries).
    // Sort each run stably in place, leaving group rows fixed.
    const children = Array.from(tbody.children) as HTMLElement[];
    const ordered: HTMLElement[] = [];
    let run: HTMLElement[] = [];
    const flush = (): void => {
      if (run.length === 0) return;
      // Stable sort: decorate with original index to break ties deterministically.
      const decorated = run.map((el, i) => ({ el, i, v: valueFor(el, leafIdx) }));
      decorated.sort((a, b) => {
        // Null values sort to the end regardless of direction.
        if (a.v == null && b.v == null) return a.i - b.i;
        if (a.v == null) return 1;
        if (b.v == null) return -1;
        if (a.v === b.v) return a.i - b.i;
        return (a.v - b.v) * dir;
      });
      for (const d of decorated) ordered.push(d.el);
      run = [];
    };
    for (const el of children) {
      if (el.classList.contains("tbl-table-group")) {
        flush();
        ordered.push(el); // group boundary stays in place
      } else {
        run.push(el);
      }
    }
    flush();
    tbody.replaceChildren(...ordered);
    onReorder?.();
  }

  /** Reflect the sort state on the headers, for CSS and a11y. */
  function reflectHeaders(): void {
    for (const [k, el] of leafHeaderEls) {
      if (k === sort.key && sort.dir != null) {
        el.setAttribute("aria-sort", sort.dir === "asc" ? "ascending" : "descending");
        el.classList.add("is-sorted");
        el.classList.toggle("is-sorted-asc", sort.dir === "asc");
        el.classList.toggle("is-sorted-desc", sort.dir === "desc");
      } else {
        el.removeAttribute("aria-sort");
        el.classList.remove("is-sorted", "is-sorted-asc", "is-sorted-desc");
      }
    }
  }

  for (const [key, th] of leafHeaderEls) {
    th.classList.add("tbl-table-sortable");
    th.style.cursor = "pointer";
    // The th keeps its columnheader role, which is what aria-sort is valid on (role="button" on
    // the th would void it). Focus and Enter/Space come from a native button holding the label.
    const btn = th.ownerDocument.createElement("button");
    btn.type = "button";
    btn.className = "tbl-table-sort-btn";
    btn.append(...Array.from(th.childNodes));
    th.appendChild(btn);
    // On the th, so a click anywhere in the cell sorts, as before; the button's click bubbles here.
    th.addEventListener("click", () => {
      // Cycle this column: none -> asc -> desc -> none. Switching columns starts at asc.
      if (sort.key !== key) {
        sort.key = key;
        sort.dir = "asc";
      } else if (sort.dir === "asc") {
        sort.dir = "desc";
      } else if (sort.dir === "desc") {
        sort.key = null;
        sort.dir = null;
      } else {
        sort.dir = "asc";
      }
      reflectHeaders();
      applySort();
      onSort?.();
    });
  }

  // A rebuilt table starts in model order; re-apply a sort carried over from the previous one.
  if (sort.key != null && !leafHeaderEls.has(sort.key)) {
    sort.key = null;
    sort.dir = null;
  }
  if (sort.key != null) {
    reflectHeaders();
    applySort();
  }
}

/**
 * Wire collapsible row groups onto a freshly rendered table. Called each draw (like
 * attachTableInteractivity — the ResizeObserver re-render replaces the table DOM, so this
 * re-runs against the fresh elements). The `collapsed` set is OWNED BY THE CALLER's mount
 * closure and persists across re-renders; this function only reads/mutates its membership, so
 * collapse state survives the DOM replacement.
 *
 * Returns `applyVisibility` so the caller can re-run it after external DOM reorders (sort) or
 * bulk state changes (collapse-all).
 */
function attachCollapsible(
  table: HTMLTableElement,
  collapsed: Set<string>,
  onStateChange?: () => void,
  onToggle?: () => void,
): () => void {
  const groupTrs = Array.from(
    table.querySelectorAll("tbody tr.tbl-table-group[data-group-key]"),
  ) as HTMLTableRowElement[];
  const dataTrs = Array.from(
    table.querySelectorAll("tbody tr:not(.tbl-table-group)"),
  ) as HTMLTableRowElement[];

  const parentsOf = (tr: HTMLElement): string[] => {
    const raw = tr.getAttribute("data-group-parents") ?? "";
    return raw === "" ? [] : raw.split(" ");
  };

  /** Sync the DOM to the collapse set: hide any row (or nested subgroup header) with a collapsed
   *  ancestor via the `hidden` attribute (which also removes it from the a11y tree), and reflect
   *  each toggle's own state on aria-expanded + an is-collapsed class (the caret-rotation hook). */
  function applyVisibility(): void {
    for (const tr of dataTrs) {
      tr.hidden = parentsOf(tr).some((t) => collapsed.has(t));
    }
    for (const tr of groupTrs) {
      // A group header hides only when an ANCESTOR is collapsed; its own collapsed state keeps
      // the header visible (that is the affordance for expanding it again).
      tr.hidden = parentsOf(tr).some((t) => collapsed.has(t));
      const key = tr.getAttribute("data-group-key")!;
      const btn = tr.querySelector("button.tbl-table-group-toggle");
      if (btn) {
        const isCollapsed = collapsed.has(key);
        btn.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
        btn.classList.toggle("is-collapsed", isCollapsed);
      }
    }
    onStateChange?.();
  }

  for (const tr of groupTrs) {
    const key = tr.getAttribute("data-group-key")!;
    const btn = tr.querySelector("button.tbl-table-group-toggle");
    if (!btn) continue; // non-collapsible spec: plain label, nothing to wire
    btn.addEventListener("click", () => {
      if (collapsed.has(key)) collapsed.delete(key);
      else collapsed.add(key);
      applyVisibility();
      onToggle?.();
    });
  }

  applyVisibility();
  return applyVisibility;
}

/**
 * The "Collapse all"/"Expand all" chrome control (single button, whole figure — all panes).
 * If ANY group is currently expanded it collapses all, else it expands all. `panes` pairs each
 * pane's live collapsed set with a getter for its current group keys (read from the live DOM so
 * a re-render is always reflected); `refresh` re-syncs every pane's row visibility.
 */
function buildCollapseAllButton(
  doc: Document,
  panes: Array<{ collapsed: Set<string>; keys: () => string[] }>,
  refresh: () => void,
  onToggle?: () => void,
): { el: HTMLButtonElement; sync: () => void } {
  const btn = doc.createElement("button");
  btn.type = "button";
  // Base marker class only; the caller adds the placement chrome ("figure-download-btn" in the
  // footer, "tbl-table-collapse-all-corner" in the stub-header corner).
  btn.className = "tbl-table-collapse-all";

  const anyExpanded = (): boolean =>
    panes.some((p) => p.keys().some((k) => !p.collapsed.has(k)));

  const sync = (): void => {
    const label = anyExpanded() ? "Collapse all" : "Expand all";
    btn.textContent = label;
    btn.setAttribute("aria-label", label);
  };

  btn.addEventListener("click", () => {
    if (anyExpanded()) {
      for (const p of panes) for (const k of p.keys()) p.collapsed.add(k);
    } else {
      for (const p of panes) p.collapsed.clear();
    }
    refresh();
    sync();
    onToggle?.();
  });

  sync();
  return { el: btn, sync };
}

/**
 * True when a `column_width` cap may be floored at a wrapping cell's widest word (see layoutTable).
 * That floor is a measured text width, and the first draw runs before the webfont has loaded — so
 * it is measured in the fallback font, and the browser then splits the word it was meant to fit.
 * Such tables draw again once the fonts are ready. Gated to them so every other table's live
 * layout is exactly what it was.
 */
function floorsColumns(spec: TableSpec, rows: TidyRow[]): boolean {
  if (spec.column_width == null) return false;
  if (spec.column_wrap === true || (typeof spec.column_wrap === "object" && Object.values(spec.column_wrap).includes(true))) return true;
  // Per pane: a combined model keys cells by stub/header path alone, so one pane's number could
  // mask another pane's text cell at the same coordinate.
  return splitPanes(spec, rows).some((p) =>
    buildTableModel(spec, p.rows).body.some((b) => b.kind === "row" && b.row.cells.some((c) => c.isText)));
}

/** True when the table has a header marker under a line cap, which the mount lays out itself
 *  (fitMarkedHeaders) at each draw, resize and font load. */
function fitsHeaders(spec: TableSpec): boolean {
  return spec.header_footnotes != null && normalizeMaxLines(spec.header_max_lines) != null;
}

/** Run `redraw` once the document's fonts have loaded, if they have not already. */
function redrawWhenFontsLoad(doc: Document, card: HTMLElement, redraw: () => void): void {
  const fonts = (doc as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts || fonts.status === "loaded") return;
  void fonts.ready.then(() => { if (card.isConnected) redraw(); });
}

/**
 * Mark a sticky-first table `tbl-table--fits` when it fits its scroll box, so nothing can scroll
 * behind the pinned column and styles.ts drops that column's opaque fill. Measured only once the
 * box is attached and laid out; until then the class stays off and the pin stays opaque. Every
 * draw re-measures; watchFit covers what can change the fit without a redraw.
 */
function markFit(scroll: HTMLElement, table: HTMLTableElement, spec: TableSpec): void {
  if (!spec.sticky?.firstColumn) return;
  const measured = scroll.isConnected && scroll.clientWidth > 0;
  table.classList.toggle("tbl-table--fits", measured && scroll.scrollWidth <= scroll.clientWidth);
}

/**
 * Re-measure the fit when it can change without a redraw: the scroll box resizing on its own, or
 * the webfont loading and widening content that overflows its cell. Only toggles a class, so it
 * cannot feed back into the observer. Returns a disconnect.
 */
function watchFit(doc: Document, card: HTMLElement, scrolls: HTMLElement[], spec: TableSpec): () => void {
  if (!spec.sticky?.firstColumn) return () => {};
  const refit = (): void => {
    for (const scroll of scrolls) {
      const table = scroll.querySelector("table");
      if (table) markFit(scroll, table, spec);
    }
  };
  redrawWhenFontsLoad(doc, card, refit);
  if (typeof ResizeObserver === "undefined") return () => {};
  const ro = new ResizeObserver(refit);
  for (const scroll of scrolls) ro.observe(scroll);
  return () => ro.disconnect();
}

/** The gap between a cell and its hover card, and the card's least distance from the viewport edge. */
const CELL_TIP_GAP = 6;

/**
 * `cell_hover_column` on touch and keyboard, where the native `title` does not show: a tap on a cell
 * with hover text, or keyboard focus on it, opens a card holding the text below the cell (above it
 * when there is no room), in the chart hover card's look. One card per mount, one cell at a time: a
 * tap elsewhere, Escape, or focus leaving the cell closes it. A mouse press does not open it (the
 * mouse has the `title`). The card is `aria-hidden`: the cell's `aria-label` already reads the text.
 * It is appended to the body, as the chart's card is, because the figure card's
 * `container-type` would make it the containing block of a fixed-position child. Live only.
 */
function attachCellTips(card: HTMLElement, doc: Document): { hide: () => void; dispose: () => void } {
  const win = doc.defaultView;
  let tip: HTMLElement | undefined;
  let open: HTMLElement | null = null;
  let pointer = ""; // the pointerType of the last press; cleared by a key press
  const cellOf = (t: EventTarget | null): HTMLElement | null => {
    const cell = (t as Element | null)?.closest?.<HTMLElement>("td[title][tabindex]") ?? null;
    return cell && card.contains(cell) ? cell : null;
  };
  const place = (): void => {
    if (!tip || !open) return;
    const r = open.getBoundingClientRect();
    const vw = doc.documentElement.clientWidth || win?.innerWidth || 0;
    const vh = doc.documentElement.clientHeight || win?.innerHeight || 0;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    let top = r.bottom + CELL_TIP_GAP;
    if (vh > 0 && top + h > vh && r.top - CELL_TIP_GAP - h >= 0) top = r.top - CELL_TIP_GAP - h;
    const left = vw > 0 ? Math.max(CELL_TIP_GAP, Math.min(r.left, vw - w - CELL_TIP_GAP)) : r.left;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };
  const show = (cell: HTMLElement): void => {
    const text = cell.getAttribute("title");
    if (!text) return;
    if (!tip) {
      tip = doc.createElement("div");
      tip.className = "tbl-tooltip tbl-table-cell-tip";
      tip.setAttribute("aria-hidden", "true");
    }
    if (!tip.isConnected) doc.body.appendChild(tip);
    tip.textContent = text;
    tip.hidden = false;
    open = cell;
    place();
  };
  const hide = (): void => {
    open = null;
    if (tip) tip.hidden = true;
  };
  const onPointerDown = (e: Event): void => {
    pointer = (e as PointerEvent).pointerType ?? "";
    if (open && !open.contains(e.target as Node)) hide();
  };
  const onKeyDown = (e: Event): void => {
    pointer = "";
    if ((e as KeyboardEvent).key === "Escape" && open) hide();
  };
  const onFocusIn = (e: Event): void => {
    const cell = cellOf(e.target);
    if (cell && pointer !== "mouse") show(cell);
  };
  const onFocusOut = (e: Event): void => {
    if (open && e.target === open) hide();
  };
  // A tap that does not focus the cell (some touch browsers) still opens it.
  const onClick = (e: Event): void => {
    const cell = cellOf(e.target);
    if (cell && pointer !== "mouse" && pointer !== "") show(cell);
  };
  const onMove = (): void => place();
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("keydown", onKeyDown, true);
  card.addEventListener("focusin", onFocusIn);
  card.addEventListener("focusout", onFocusOut);
  card.addEventListener("click", onClick);
  // Capture, so a scrolling table region moves the card with its cell too.
  win?.addEventListener("scroll", onMove, true);
  win?.addEventListener("resize", onMove);
  return {
    hide,
    dispose: () => {
      doc.removeEventListener("pointerdown", onPointerDown, true);
      doc.removeEventListener("keydown", onKeyDown, true);
      card.removeEventListener("focusin", onFocusIn);
      card.removeEventListener("focusout", onFocusOut);
      card.removeEventListener("click", onClick);
      win?.removeEventListener("scroll", onMove, true);
      win?.removeEventListener("resize", onMove);
      tip?.remove();
    },
  };
}

/** Current group keys in a rendered region (read live so a re-render is always reflected). */
function liveGroupKeys(region: HTMLElement): string[] {
  return Array.from(region.querySelectorAll("tr.tbl-table-group[data-group-key]")).map(
    (tr) => tr.getAttribute("data-group-key")!,
  );
}

/**
 * Mount a live, interactive-ready table card into `container`. Returns a teardown function
 * that disconnects observers and removes the card.
 *
 * Card structure:
 *   div.figure-card
 *     div.figure-header            eyebrow + title/logo + subtitle
 *     div.figure-canvas-scroll     horizontal scroll wrapper (contains the <table>)
 *       table.tbl-table
 *     div.figure-meta              note + source + Data download button
 */
export function mountTable(container: HTMLElement, opts: MountTableOptions): () => void {
  if (opts.spec.pane != null) return mountMultiPaneTable(container, opts);
  const { spec, rows } = opts;
  const doc = container.ownerDocument;

  const card = doc.createElement("div");
  card.className = "figure-card";

  // Header: eyebrow, title+logo, subtitle (reused from render-live, now exported).
  buildFigureHeader(card, doc, spec, opts.eyebrow, undefined, showLogo(opts));
  applyHeadingLevel(card, opts.headingLevel);
  const prefix = notePrefix(doc);
  // Only a table with hover text listens for taps and focus.
  const tips = spec.cell_hover_column ? attachCellTips(card, doc) : undefined;
  let disposed = false;
  const report = (phase: TableRenderCtx["phase"], rebuilt: boolean): void => {
    const table = canvasScroll.querySelector("table");
    notify<TableRenderCtx>(card, "tbl-render", { table: table ? [table] : [], phase, rebuilt }, opts.onRender, () => disposed);
  };

  // Scroll wrapper isolates horizontal overflow to the table region.
  const canvasScroll = doc.createElement("div");
  canvasScroll.className = "figure-canvas-scroll";
  card.appendChild(canvasScroll);

  // Footnote definition list lives OUTSIDE the horizontal-scroll wrapper (appended to the card
  // after it) so it stays put during horizontal scroll instead of sliding sideways with the data.
  // Created here for a stable position (after the scroll wrapper, before the source line) but only
  // attached to the card when the model actually has footnotes.
  const fnBlock = doc.createElement("div");
  fnBlock.className = "tbl-table-footnotes";

  const measureText = makeMeasureText();

  // ---- Collapsible state (persistent across re-renders) ----
  // The set lives in THIS closure — outside draw() — so the ResizeObserver re-render (which
  // replaces the table DOM and re-attaches everything) reads the same membership back and the
  // user's collapse state survives. Seeded ONCE from the model's resolved defaults on first draw.
  const collapsed = new Set<string>();
  let collapseSeeded = false;
  // Sort state, carried across re-renders the same way.
  const sortState: SortState = { key: null, dir: null };
  let applyVis: (() => void) | undefined; // re-applies visibility on the CURRENT table DOM
  let syncCollapseAll: (() => void) | undefined; // re-syncs the chrome button label
  let drawnLayout: string | undefined;

  /** Render (or re-render) the table, then re-wire interactivity. Skips the rebuild when the layout
   *  is unchanged: layoutTable sizes the table to its content, not to the card, so a resize (e.g.
   *  the card shrinking when a group collapses) usually lays out identically, and replacing the
   *  DOM then would only drop focus and live state. */
  function draw(phase: TableRenderCtx["phase"]): void {
    const model = buildTableModel(spec, rows);
    const layout = layoutTable(model, { measureText, ...layoutOptionsFromSpec(spec) });
    const layoutKey = JSON.stringify(layout);
    const current = canvasScroll.querySelector("table");
    if (layoutKey === drawnLayout && current) {
      if (fitsHeaders(spec)) fitMarkedHeaders(current, measureText);
      markFit(canvasScroll, current, spec);
      if (phase !== "mount") report(phase, false);
      return;
    }
    drawnLayout = layoutKey;
    const table = renderTableHtml(model, layout, doc, spec);
    captionTable(table, spec.title);
    wrapCornerLive(table, layout);
    tips?.hide();
    canvasScroll.replaceChildren(table);
    if (spec.collapsible && !collapseSeeded) {
      collapseSeeded = true;
      for (const b of model.body) {
        if (b.kind === "group" && b.group.collapsed) collapsed.add(b.group.key);
      }
    }
    // Footnote definition list (spec §8) — rebuilt each draw into the card-level block, which is
    // attached only when there are footnotes or a notes key (so an empty block never appears in the DOM). It is
    // inserted right after the scroll wrapper so it sits above the source line.
    fillFootnoteListHtml(fnBlock, model.footnotes, doc, prefix);
    // The notes key, first in the block.
    const key = keyEntriesDrawn(spec, modelCells(model));
    fillNotesKeyHtml(fnBlock, key, doc);
    if (model.footnotes.length > 0 || key.length > 0) {
      if (fnBlock.parentNode == null) canvasScroll.insertAdjacentElement("afterend", fnBlock);
    } else if (fnBlock.parentNode != null) {
      fnBlock.remove();
    }
    // A rebuild replaces the table DOM, so interactivity (which holds references to the live
    // elements) must be re-attached against the fresh table each time. Collapse is wired first so
    // that applyVis is this table's when a carried-over sort is re-applied; the onReorder hook
    // re-applies collapse visibility after the sort's DOM reorder.
    if (spec.collapsible) {
      applyVis = attachCollapsible(table, collapsed, () => syncCollapseAll?.(), () => report("collapse", false));
      // Stub-header placement: the corner cell is rebuilt each draw, so re-parent the (stable)
      // control element into the fresh corner. Footer placement is handled once, below.
      if (collapsibleControl === "stub-header" && collapseAllEl) {
        table.querySelector("thead th.tbl-table-stub-header")?.appendChild(collapseAllEl);
      }
    }
    attachTableInteractivity(table, model, spec, sortState, () => applyVis?.(), () => report("sort", false));
    // After the sort wiring, which moves a sortable header's content into a button.
    const listed = new Set(model.footnotes.map((f) => f.marker));
    linkFootnoteMarkers(table, (m) => (listed.has(m) ? noteId(prefix, m) : undefined));
    if (fitsHeaders(spec)) fitMarkedHeaders(table, measureText);
    markFit(canvasScroll, table, spec);
    if (phase !== "mount") report(phase, true);
  }

  // Collapse-all control: built once (the element is stable across re-renders); placement depends
  // on spec.collapsible.control (default "stub-header" = the top-left corner cell; "footer" = the
  // download action row). Declared before the initial draw so draw() can seat it in the corner.
  const collapsibleControl = spec.collapsible?.control ?? "stub-header";
  let collapseAllEl: HTMLElement | undefined;
  if (spec.collapsible) {
    const allBtn = buildCollapseAllButton(
      doc,
      [{ collapsed, keys: () => liveGroupKeys(canvasScroll) }],
      () => applyVis?.(),
      () => report("collapse", false),
    );
    syncCollapseAll = allBtn.sync;
    collapseAllEl = allBtn.el;
    allBtn.el.classList.add(
      collapsibleControl === "footer" ? "figure-download-btn" : "tbl-table-collapse-all-corner",
    );
  }

  draw("mount");
  if (floorsColumns(spec, rows)) redrawWhenFontsLoad(doc, card, () => draw("fonts"));
  if (fitsHeaders(spec)) {
    redrawWhenFontsLoad(doc, card, () => {
      const t = canvasScroll.querySelector("table");
      if (t) fitMarkedHeaders(t, measureText);
    });
  }

  // Source/notes footer with Data download.
  appendTableFooter(
    card, doc, opts,
    () => buildTableDownloadActions(
      doc, spec, rows, opts.downloadName,
      spec.collapsible ? () => [...collapsed] : undefined,
    ),
    collapsibleControl === "footer" ? collapseAllEl : undefined,
  );

  container.appendChild(card);
  // The first draw ran detached, with no widths to fit the marked headers to.
  const drawn = canvasScroll.querySelector("table");
  if (drawn && fitsHeaders(spec)) fitMarkedHeaders(drawn, measureText);
  // The mount's report waits a microtask, as mountChart's does, so the card is attached (the event
  // reaches the host) and a throwing onRender cannot throw out of mountTable.
  queueMicrotask(() => report("mount", true));

  // Re-render on resize via ResizeObserver. Guard for environments without it (jsdom).
  let ro: ResizeObserver | undefined;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => {
      if (card.clientWidth > 0) draw("resize");
    });
    ro.observe(card);
  }
  const unwatchFit = watchFit(doc, card, [canvasScroll], spec);

  return () => {
    disposed = true;
    ro?.disconnect();
    unwatchFit();
    tips?.dispose();
    card.remove();
  };
}

/**
 * Multi-pane variant: one sub-table per pane (split by spec.pane), stacked vertically under the
 * shared figure header, each with its own subheading and independent column headers / interactivity.
 * Each pane lists its own footnotes under it and the flat ones list once below the panes
 * (paneFootnoteLists); one source line + Data/Image download serve the whole figure (the PNG
 * export stacks the panes and lists the same way).
 */
function mountMultiPaneTable(container: HTMLElement, opts: MountTableOptions): () => void {
  const { spec, rows } = opts;
  const doc = container.ownerDocument;
  const measureText = makeMeasureText();

  const card = doc.createElement("div");
  card.className = "figure-card";
  buildFigureHeader(card, doc, spec, opts.eyebrow, undefined, showLogo(opts));
  const paneTitleTag = applyHeadingLevel(card, opts.headingLevel);
  const prefix = notePrefix(doc);
  // Only a table with hover text listens for taps and focus.
  const tips = spec.cell_hover_column ? attachCellTips(card, doc) : undefined;
  // A pane's own notes take their pane's prefix, as two panes may number theirs alike.
  const panePrefix = (i: number): string => `${prefix}-p${i}`;
  let disposed = false;
  const report = (phase: TableRenderCtx["phase"], rebuilt: boolean): void => {
    const tables = paneScrolls.flatMap((s) => Array.from(s.querySelectorAll(":scope > table")) as HTMLTableElement[]);
    notify<TableRenderCtx>(card, "tbl-render", { table: tables, phase, rebuilt }, opts.onRender, () => disposed);
  };

  const panes = splitPanes(spec, rows);
  const fnLists = paneFootnoteLists(spec, panes.map((p) => p.value));
  const figureListed = new Set(fnLists.figure.map((f) => f.marker));
  /** Pane `i`'s marker → the id of the note it names: the pane's own, else the figure's. */
  const idOf = (i: number) => {
    const own = new Set((fnLists.perPane.get(panes[i]!.value) ?? []).map((f) => f.marker));
    return (m: string): string | undefined =>
      own.has(m) ? noteId(panePrefix(i), m) : figureListed.has(m) ? noteId(prefix, m) : undefined;
  };

  // Stable per-pane scroll wrappers; tables are (re)rendered into them on resize.
  const paneScrolls = panes.map((pane, i) => {
    const paneEl = doc.createElement("div");
    paneEl.className = "tbl-pane";
    if (pane.title) {
      const h = doc.createElement(paneTitleTag);
      h.className = "tbl-pane-title";
      h.textContent = pane.title;
      paneEl.appendChild(h);
    }
    if (pane.subtitle) {
      const sub = doc.createElement("div");
      sub.className = "tbl-table-pane-subtitle";
      appendRichHtml(sub, pane.subtitle, doc);
      paneEl.appendChild(sub);
    }
    const scroll = doc.createElement("div");
    scroll.className = "figure-canvas-scroll";
    paneEl.appendChild(scroll);
    // The pane's own footnote list, under its table and outside its horizontal scroll.
    const own = fnLists.perPane.get(pane.value);
    if (own) {
      const block = doc.createElement("div");
      block.className = "tbl-table-footnotes tbl-pane-footnotes";
      fillFootnoteListHtml(block, own, doc, panePrefix(i));
      paneEl.appendChild(block);
    }
    card.appendChild(paneEl);
    return scroll;
  });

  // Figure-level footnote list (the flat entries), placed after the panes, before the source line,
  // after the table's one notes key: the entries any pane's cells carry (before any collapse).
  const key = spec.key?.length
    ? keyEntriesDrawn(spec, panes.flatMap((p) => modelCells(buildTableModel(spec, p.rows))))
    : [];
  if (fnLists.figure.length > 0 || key.length > 0) {
    const fnBlock = doc.createElement("div");
    fnBlock.className = "tbl-table-footnotes";
    fillFootnoteListHtml(fnBlock, fnLists.figure, doc, prefix);
    fillNotesKeyHtml(fnBlock, key, doc);
    card.appendChild(fnBlock);
  }

  // ---- Collapsible state, per pane (persistent across re-renders; see single-pane draw()) ----
  const paneCollapse = panes.map(() => ({
    collapsed: new Set<string>(),
    seeded: false,
    applyVis: undefined as (() => void) | undefined,
  }));
  let syncCollapseAll: (() => void) | undefined;
  const paneSort: SortState[] = panes.map(() => ({ key: null, dir: null }));
  let drawnLayout: string | undefined;
  let drawnPanes: TableLayout[] = [];

  /**
   * pane_column_width: size each pane in px from the measured card width. While the widest pane is
   * narrower than the card, every pane's DATA columns widen by one factor, (card - stub) / widest
   * pane's data width, and the stub keeps its width: as the PNG stretches only the data columns,
   * and so a column keeps one width and x across panes. Once the widest overflows, nothing stretches.
   * (width:100% under table-layout:fixed would widen the stub with them, by each pane's own factor.)
   * Unmeasured (detached card) leaves the laid-out widths.
   */
  function stretchPanes(): void {
    if (spec.pane_column_width !== true || drawnPanes.length === 0) return;
    const stub = drawnPanes[0]!.stubWidth; // shared across panes (layoutPanes)
    const widestData = Math.max(...drawnPanes.map((l) => l.totalWidth - l.stubWidth));
    const avail = paneScrolls[0]!.clientWidth;
    const f = avail > 0 && widestData > 0 ? Math.max(1, (avail - stub) / widestData) : 1;
    drawnPanes.forEach((l, i) => {
      const table = paneScrolls[i]!.querySelector("table");
      if (!table) return;
      const cols = table.querySelectorAll<HTMLElement>("colgroup > col");
      l.colW.forEach((w, j) => { cols[j + 1]!.style.width = `${w * f}px`; });
      table.style.width = `${l.stubWidth + (l.totalWidth - l.stubWidth) * f}px`;
    });
  }

  /** Re-fit every drawn pane to the card: the pane_column_width stretch, then the sticky fit class. */
  function fitPanes(): void {
    stretchPanes();
    for (const scroll of paneScrolls) {
      const table = scroll.querySelector("table");
      if (table && fitsHeaders(spec)) fitMarkedHeaders(table, measureText);
      if (table) markFit(scroll, table, spec);
    }
  }

  /** Render (or re-render) every pane; skips an unchanged layout, as the single-pane draw() does. */
  function drawAll(phase: TableRenderCtx["phase"]): void {
    // Panes share a stub width (planned across panes) so their first columns align; data columns
    // stay flexible to fill the card.
    const laid = layoutPanes(spec, rows, measureText, false);
    const layoutKey = JSON.stringify(laid.map((lp) => lp.layout));
    if (layoutKey === drawnLayout) {
      fitPanes();
      if (phase !== "mount") report(phase, false);
      return;
    }
    drawnLayout = layoutKey;
    drawnPanes = laid.map((lp) => lp.layout);
    tips?.hide();
    laid.forEach((lp, i) => {
      const table = renderTableHtml(lp.model, lp.layout, doc, spec, { flexDataCols: true });
      captionTable(table, lp.title ? `${spec.title} \u2014 ${lp.title}` : spec.title);
      wrapCornerLive(table, lp.layout);
      paneScrolls[i]!.replaceChildren(table);
      const pc = paneCollapse[i]!;
      if (spec.collapsible) {
        if (!pc.seeded) {
          pc.seeded = true;
          for (const b of lp.model.body) {
            if (b.kind === "group" && b.group.collapsed) pc.collapsed.add(b.group.key);
          }
        }
        pc.applyVis = attachCollapsible(table, pc.collapsed, () => syncCollapseAll?.(), () => report("collapse", false));
      }
      // After collapse, so a carried-over sort re-applies through this table's applyVis.
      attachTableInteractivity(table, lp.model, spec, paneSort[i]!, () => pc.applyVis?.(), () => report("sort", false));
      linkFootnoteMarkers(table, idOf(i));
    });
    // Stub-header placement: seat the (stable) whole-figure control in the FIRST pane's corner
    // cell, rebuilt each draw. Footer placement is handled once, below.
    if (spec.collapsible && collapsibleControl === "stub-header" && collapseAllEl) {
      paneScrolls[0]!.querySelector("thead th.tbl-table-stub-header")?.appendChild(collapseAllEl);
    }
    fitPanes();
    if (phase !== "mount") report(phase, true);
  }

  // Collapse-all control: built once, seated in the first pane's corner (default) or the footer
  // action row (control: "footer"); declared before the initial draw so drawAll() can seat it.
  const collapsibleControl = spec.collapsible?.control ?? "stub-header";
  let collapseAllEl: HTMLElement | undefined;
  if (spec.collapsible) {
    const allBtn = buildCollapseAllButton(
      doc,
      paneCollapse.map((pc, i) => ({ collapsed: pc.collapsed, keys: () => liveGroupKeys(paneScrolls[i]!) })),
      () => { for (const pc of paneCollapse) pc.applyVis?.(); },
      () => report("collapse", false),
    );
    syncCollapseAll = allBtn.sync;
    collapseAllEl = allBtn.el;
    allBtn.el.classList.add(
      collapsibleControl === "footer" ? "figure-download-btn" : "tbl-table-collapse-all-corner",
    );
  }

  drawAll("mount");
  if (floorsColumns(spec, rows)) redrawWhenFontsLoad(doc, card, () => drawAll("fonts"));
  if (fitsHeaders(spec)) redrawWhenFontsLoad(doc, card, fitPanes);

  // PNG export threading: the union of every pane's collapsed keys. Keys are stub-path tokens, so
  // a group value shared across panes maps to the same key in each — the export applies the union
  // uniformly (a group collapsed in ANY pane exports collapsed in all panes that have it).
  appendTableFooter(
    card, doc, opts,
    () => buildTableDownloadActions(
      doc, spec, rows, opts.downloadName,
      spec.collapsible
        ? () => [...new Set(paneCollapse.flatMap((pc) => [...pc.collapsed]))]
        : undefined,
    ),
    collapsibleControl === "footer" ? collapseAllEl : undefined,
  );

  container.appendChild(card);
  stretchPanes(); // the card is measurable now; the first draw ran detached
  if (fitsHeaders(spec)) {
    for (const scroll of paneScrolls) {
      const table = scroll.querySelector("table");
      if (table) fitMarkedHeaders(table, measureText);
    }
  }
  queueMicrotask(() => report("mount", true)); // as the single table's

  let ro: ResizeObserver | undefined;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => {
      if (card.clientWidth > 0) drawAll("resize");
    });
    ro.observe(card);
  }
  const unwatchFit = watchFit(doc, card, paneScrolls, spec);

  return () => {
    disposed = true;
    ro?.disconnect();
    unwatchFit();
    tips?.dispose();
    card.remove();
  };
}
