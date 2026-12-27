// Render a TableModel + TableLayout as a semantic HTML <table> element.
// The document argument lets callers pass any DOM (browser or jsdom) without importing globals.
import type { TableModel, BodyRow, RowGroup, Cell } from "./model";
import { isBoldStyle, isItalicStyle } from "./model";
import type { TableLayout } from "./layout";
import { INDENT_STEP, columnAlignOf, isTreeTopParent, normalizeMaxLines, wrapWithMarker } from "./layout";

// Base left padding on stub cells, matching the CSS `.tbl-table tbody th` padding and the SVG
// renderer's PAD_X — so the corner, group headers, and row labels share one left edge.
const STUB_BASE_PAD = 8;
import type { KeyEntry, TableSpec } from "../spec/table-types";
import { ownValue } from "../spec/own-key";
import { KEY_SAMPLE_TEXT, keyFillOf, keySampleLabel } from "./notes-key";
import { appendRichHtml, richToPlain, richWidth } from "./richtext";

// The model row each rendered data <tr> was built from. `data-row` is the display label, which
// repeats across groups (and `row_labels` can map two raw labels to one), so it is not an identity.
const bodyRows = new WeakMap<Element, BodyRow>();

// A leaf header with a marker under header_max_lines: its label, marker and line cap, for
// fitMarkedHeaders. The -webkit-line-clamp would hide a marker that follows clamped text.
const markedHeaders = new WeakMap<Element, { label: string; maxLines: number }>();

/** Lay out each marked, clamped leaf header of `table` (header_footnotes under header_max_lines) at
 *  its cell's width now: the lines wrapWithMarker gives (as the PNG layout does), one per line, then
 *  the marker, which so always shows after them (after the ellipsis of a clamped label). A cell with
 *  no width yet (detached, hidden) keeps the label as rendered. Live only; run after every draw and
 *  resize, and when the fonts load. */
export function fitMarkedHeaders(table: HTMLTableElement, measure: (s: string, fontPx: number, weight: number) => number): void {
  const view = table.ownerDocument.defaultView;
  if (!view) return;
  for (const th of Array.from(table.querySelectorAll("thead th"))) {
    const m = markedHeaders.get(th);
    const inner = th.querySelector(".tbl-table-header-clamp");
    const sup = inner?.querySelector(":scope > sup:not(.tbl-math)");
    if (!m || !inner || !sup) continue;
    const cs = view.getComputedStyle(th);
    const avail = (th as HTMLElement).clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    if (!(avail > 0)) continue;
    const px = parseFloat(cs.fontSize) || 12;
    const weight = parseFloat(cs.fontWeight) || 700;
    const markW = measure(sup.textContent ?? "", px * 0.7, weight);
    const lines = wrapWithMarker(m.label, markW, avail, m.maxLines, (s, followed) => richWidth(s, px, weight, measure, followed));
    inner.replaceChildren();
    lines.forEach((ln, i) => {
      if (i > 0) inner.appendChild(table.ownerDocument.createElement("br"));
      appendRichHtml(inner, ln, table.ownerDocument);
    });
    inner.appendChild(sup);
    inner.classList.add("is-fitted");
  }
}

/** The model row a data <tr> produced by renderTableHtml was rendered from (undefined otherwise). */
export function bodyRowOf(tr: Element): BodyRow | undefined {
  return bodyRows.get(tr);
}

/** Fill the live footnote list: one line per footnote, a <sup> marker then the text, with math and
 *  `\\` breaks rendered as the rest of the table renders them (the PNG draws the same footnote with
 *  renderFootnoteLinesSvg). A footnote with neither keeps its single text node. With `idPrefix` each
 *  line gets the id `noteId(idPrefix, marker)`, the target of linkFootnoteMarkers' links. */
export function fillFootnoteListHtml(
  block: HTMLElement,
  footnotes: Iterable<{ marker: string; text: string }>,
  doc: Document,
  idPrefix?: string,
): void {
  block.replaceChildren();
  for (const fn of footnotes) {
    const line = doc.createElement("div");
    if (idPrefix != null) line.id = noteId(idPrefix, fn.marker);
    const sup = doc.createElement("sup");
    sup.textContent = fn.marker;
    line.appendChild(sup);
    appendRichHtml(line, ` ${fn.text}`, doc);
    block.appendChild(line);
  }
}

/** Put the notes key first in a footnote block (after fillFootnoteListHtml, which empties it): a
 *  `div.tbl-table-key`, a two-column grid (styles.ts), holding per entry its sample
 *  (`span.tbl-table-key-sample`, centred in the key column: a mark, a style's "123" with the cell's
 *  style class, or a fill's swatch) then its text (`span.tbl-table-key-text`). One per table: a
 *  multi-pane table's goes in the figure-level block, under the last pane.
 *  A style or fill sample is read as its name ("Italic", "Light red fill"). Nothing for no entries.
 *  The PNG draws the same lines with renderKeyLinesSvg. */
export function fillNotesKeyHtml(block: HTMLElement, entries: readonly KeyEntry[], doc: Document): void {
  if (entries.length === 0) return;
  const key = doc.createElement("div");
  key.className = "tbl-table-key";
  for (const e of entries) {
    const sample = doc.createElement("span");
    sample.className = "tbl-table-key-sample";
    if ("mark" in e) {
      sample.classList.add("is-mark");
      appendRichHtml(sample, e.mark, doc);
    } else {
      sample.classList.add(`is-cell-${e.style}`);
      sample.setAttribute("role", "img");
      sample.setAttribute("aria-label", keySampleLabel(e)!);
      if (keyFillOf(e) != null) {
        const swatch = doc.createElement("span");
        swatch.className = "tbl-table-key-swatch";
        sample.appendChild(swatch);
      } else if (e.style === "underline") {
        const span = doc.createElement("span");
        span.className = "tbl-table-cell-underline";
        span.textContent = KEY_SAMPLE_TEXT;
        sample.appendChild(span);
      } else {
        sample.textContent = KEY_SAMPLE_TEXT;
      }
    }
    const text = doc.createElement("span");
    text.className = "tbl-table-key-text";
    appendRichHtml(text, e.text, doc);
    key.append(sample, text);
  }
  block.insertBefore(key, block.firstChild);
}

/** The id of a footnote list line: `<prefix>-note-<marker>`. */
export function noteId(prefix: string, marker: string): string {
  return `${prefix}-note-${marker}`;
}

/** Turn each footnote marker in `table` (a `<sup>` with no class: a cell's, a column header's, a row
 *  label's or the corner's) into links to its notes. A marker run such as `1,3` or `1 a` keeps its
 *  text; each marker `idOf` knows becomes `<a href="#id" aria-label="Note m">m</a>`, and one it does
 *  not know stays text. A marker inside a `<button>` (a sortable column's header) is left as text, as a
 *  link cannot sit in a button. Live only: the PNG draws markers as text. */
export function linkFootnoteMarkers(table: HTMLTableElement, idOf: (marker: string) => string | undefined): void {
  const doc = table.ownerDocument;
  for (const sup of Array.from(table.querySelectorAll("sup:not([class])"))) {
    if (sup.closest("button") || sup.childElementCount > 0) continue;
    const text = sup.textContent ?? "";
    const parts = text.split(/([\s,]+)/);
    if (!parts.some((m) => m !== "" && idOf(m) != null)) continue;
    sup.replaceChildren();
    for (const part of parts) {
      const id = part === "" ? undefined : idOf(part);
      if (id == null) {
        if (part !== "") sup.appendChild(doc.createTextNode(part));
        continue;
      }
      const a = doc.createElement("a");
      a.href = `#${encodeURIComponent(id)}`;
      a.setAttribute("aria-label", `Note ${part}`);
      a.textContent = part;
      sup.appendChild(a);
    }
  }
}

/** A footnote marker as a cell draws it: a bare `<sup>` (styled by `.tbl-table sup`). */
function markerSup(doc: Document, marker: string): HTMLElement {
  const sup = doc.createElement("sup");
  sup.textContent = marker;
  return sup;
}

/** The visually hidden `<caption>` naming a table, first in it. Nothing for empty text. */
export function captionTable(table: HTMLTableElement, text: string): void {
  if (!text) return;
  const doc = table.ownerDocument;
  const cap = doc.createElement("caption");
  cap.className = "tbl-visually-hidden";
  cap.textContent = text;
  table.insertBefore(cap, table.firstChild);
}

/**
 * Build a semantic HTML <table> from a TableModel + TableLayout.
 * - <colgroup> sets per-column widths from layout (table-layout:fixed).
 * - <thead> emits one <tr> per header tier; stub corner spans all tiers.
 * - <tbody> emits group rows (.tbl-table-group) and data rows in model order.
 * - Data row labels use <th scope="row">; numeric cells use <td class="is-num" data-col=key>.
 * - Rows carry data-row; group rows carry data-level.
 * - Sublabels render as <span class="tbl-table-sublabel"> inside the leaf header cell.
 */
export function renderTableHtml(
  model: TableModel,
  layout: TableLayout,
  doc: Document,
  spec?: TableSpec,
  opts?: { flexDataCols?: boolean },
): HTMLTableElement {
  const { leaves, headerRows, body } = model;
  const { stubWidth, colW } = layout;
  const headerMaxLines = normalizeMaxLines(spec?.header_max_lines);
  const stubNowrap = spec?.stub_nowrap === true;
  // Stub wraps only when explicitly opted in (and not also forced nowrap); otherwise it stays on
  // one line and is clipped to the column when capped narrower than the label.
  const stubWrap = spec?.stub_wrap === true && !stubNowrap;
  // Flexible data columns: leave the data <col>s width-less so they absorb the card width. Used
  // ONLY for multi-pane (so all panes share the pinned stub and align). stub_wrap no longer drives
  // this — otherwise its data columns would shrink below their content and headers would overlap;
  // instead the data columns keep their computed widths and the table scrolls horizontally.
  const flexData = opts?.flexDataCols === true;
  // pane_column_width: every data column keeps its laid-out width even when flexing, so a
  // multi-pane table wider than the card scrolls instead of squeezing every column into an equal
  // share. All of them, not only those column_width names: under table-layout:fixed a width-less
  // <col> beside px ones gets only what is left, which is nothing once the named ones overflow.
  const keepDataWidths = !flexData || spec?.pane_column_width === true;
  // Per-leaf data-cell wrapping (column_wrap): true wraps all data columns, or a per-leaf-value map
  // wraps only the named ones. Keyed by leaf VALUE (mirrors column_width / layout's colWrapEnabled).
  const columnWrap = spec?.column_wrap;
  const colWrapEnabled = (leafValue: string): boolean =>
    columnWrap === true || (typeof columnWrap === "object" && ownValue(columnWrap, leafValue) === true);

  const table = doc.createElement("table");
  table.className = "tbl-table";
  table.style.tableLayout = "fixed";
  // By default the table fills the card (CSS width:100%): under table-layout:fixed the column px
  // act as ratios, so a table narrower than the card stretches to fill it (the normal look). For
  // stub_wrap that stretching would re-widen the stub and defeat the wrap, so there we pin the stub
  // column to its exact width and leave the data columns flexible — the stub stays narrow (labels
  // wrap) while the data columns absorb any extra width and the table still fills the card.

  // ---- <colgroup> ----
  const colgroup = doc.createElement("colgroup");

  // Stub column — always pinned to its computed width.
  const stubCol = doc.createElement("col");
  stubCol.style.width = `${stubWidth}px`;
  colgroup.appendChild(stubCol);

  // One <col> per leaf. With stub_wrap the data columns are left flexible (no width) so the freed
  // space flows to them rather than re-widening the pinned stub.
  leaves.forEach((_, i) => {
    const col = doc.createElement("col");
    if (keepDataWidths) col.style.width = `${colW[i]}px`;
    colgroup.appendChild(col);
  });
  table.appendChild(colgroup);

  // ---- <thead> ----
  const thead = doc.createElement("thead");
  const tierCount = headerRows.length;
  const totalCols = 1 + leaves.length; // stub + leaves

  headerRows.forEach((tierCells, tierIdx) => {
    const tr = doc.createElement("tr");

    // First tier: emit stub corner cell spanning all tiers
    if (tierIdx === 0) {
      const cornerTh = doc.createElement("th");
      cornerTh.rowSpan = tierCount;
      cornerTh.className = "tbl-table-stub-header";
      cornerTh.classList.add("is-header-bottom");
      appendRichHtml(cornerTh, model.stubHeader, doc);
      if (spec?.corner_footnote) cornerTh.appendChild(markerSup(doc, spec.corner_footnote));
      tr.appendChild(cornerTh);
    }

    // Emit each header cell
    tierCells.forEach((hCell) => {
      const th = doc.createElement("th");
      th.scope = "col";
      th.colSpan = hCell.colSpan;
      th.rowSpan = hCell.rowSpan;
      if (tierIdx + hCell.rowSpan === tierCount) th.classList.add("is-header-bottom");
      // A leaf header over a text column left-aligns to match its (left-aligned) cells.
      const leafForCell = hCell.leafKey != null ? leaves.find((l) => l.key === hCell.leafKey) : undefined;
      if (leafForCell?.isText) th.classList.add("is-text");
      // column_align: the leaf header follows its column's cells.
      const headAlign = leafForCell ? columnAlignOf(spec, leafForCell.lastValue) : undefined;
      if (headAlign) th.classList.add(`is-align-${headAlign}`);

      // Banner cells (spanning >1 column) get flanking rules. The flex layout that draws the
      // rules MUST live on an inner wrapper, not the <th> itself — `display:flex` on a table
      // cell drops its `table-cell` box and breaks colspan/column alignment.
      // When spanner_rules === false, render banners as plain centered text (no is-spanner hook).
      // Leaf-header line clamp: cap the label to N lines. Like the spanner flex, the
      // -webkit-box/-line-clamp MUST live on an inner wrapper, not the <th> — applying it to the
      // table cell drops its `table-cell` box and breaks column alignment.
      const spannerRules = spec?.spanner_rules !== false;
      const clamp = headerMaxLines != null && hCell.leafKey != null;
      // header_footnotes: a leaf header's marker follows its label (inside a clamp, so it stays on
      // the label's last line).
      const headMarker = leafForCell ? ownValue(spec?.header_footnotes, leafForCell.lastValue) : undefined;
      if (hCell.colSpan > 1 && spannerRules) {
        th.classList.add("is-spanner");
        const inner = doc.createElement("span");
        inner.className = "tbl-table-spanner";
        appendRichHtml(inner, hCell.text, doc);
        th.appendChild(inner);
      } else if (clamp) {
        const inner = doc.createElement("span");
        inner.className = "tbl-table-header-clamp";
        inner.style.setProperty("--tbl-header-lines", String(headerMaxLines));
        appendRichHtml(inner, hCell.text, doc);
        if (headMarker) {
          inner.appendChild(markerSup(doc, headMarker));
          markedHeaders.set(th, { label: hCell.text, maxLines: headerMaxLines! });
        }
        th.appendChild(inner);
      } else {
        appendRichHtml(th, hCell.text, doc);
        if (headMarker) th.appendChild(markerSup(doc, headMarker));
      }

      // If this is a leaf-bottom cell (has leafKey) and the leaf has a sublabel, append it
      if (hCell.leafKey != null) {
        const leaf = leaves.find((l) => l.key === hCell.leafKey);
        if (leaf?.sublabel != null) {
          const span = doc.createElement("span");
          span.className = "tbl-table-sublabel";
          appendRichHtml(span, leaf.sublabel, doc);
          th.appendChild(span);
        }
      }

      tr.appendChild(th);
    });

    thead.appendChild(tr);
  });
  table.appendChild(thead);

  // ---- <tbody> ----
  const tbody = doc.createElement("tbody");

  body.forEach((entry) => {
    if (entry.kind === "group") {
      const group: RowGroup = entry.group;
      const tr = doc.createElement("tr");
      tr.className = "tbl-table-group";
      tr.setAttribute("data-level", String(group.level));
      // Always emitted (cheap, useful): the collapse-set identity for this group and its
      // ancestors, consumed by mount.ts's collapse/expand wiring regardless of spec.collapsible.
      tr.setAttribute("data-group-key", group.key);
      tr.setAttribute("data-group-parents", group.parents.join(" "));

      const th = doc.createElement("th");
      th.colSpan = totalCols;
      // Wrap the label (+ note) in a sticky-left inner block so the group title stays anchored at
      // the left edge during horizontal scroll (it labels the pinned rows) instead of scrolling
      // off and clipping under the sticky first column.
      const inner = doc.createElement("div");
      inner.className = "tbl-table-group-inner";
      if (stubNowrap) inner.classList.add("is-nowrap");
      // A nested heading indents one step per level, as the PNG draws it (render-svg.ts). The step goes
      // on the inner block, not the cell: the cell's 8px CSS padding is the base, and the block (caret
      // and note included) then keeps its indent when it pins under sticky.firstColumn. Level 0 gets no
      // inline style, so its markup is as before.
      if (group.level > 0) inner.style.paddingLeft = `${group.level * INDENT_STEP}px`;

      if (spec?.collapsible) {
        // Collapsible: the label (+ caret) becomes a real toggle button, keyboard/aria operable.
        // The note (if any) stays OUTSIDE the button — it's explanatory text, not part of the
        // clickable label.
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "tbl-table-group-toggle";
        btn.setAttribute("aria-expanded", group.collapsed ? "false" : "true");
        const caret = doc.createElement("span");
        caret.className = "tbl-table-caret";
        caret.setAttribute("aria-hidden", "true");
        btn.appendChild(caret);
        const labelSpan = doc.createElement("span");
        labelSpan.className = "tbl-table-group-label";
        appendRichHtml(labelSpan, group.label, doc);
        btn.appendChild(labelSpan);
        inner.appendChild(btn);
      } else {
        appendRichHtml(inner, group.label, doc);
      }

      if (group.note != null) {
        const noteDiv = doc.createElement("div");
        noteDiv.className = "tbl-table-group-note";
        appendRichHtml(noteDiv, group.note, doc);
        inner.appendChild(noteDiv);
      }

      th.appendChild(inner);
      tr.appendChild(th);
      tbody.appendChild(tr);
    } else {
      const row: BodyRow = entry.row;
      const tr = doc.createElement("tr");
      tr.setAttribute("data-row", row.label);
      bodyRows.set(tr, row);
      // Always emitted: ancestor group tokens, consumed by mount.ts's collapse/expand wiring
      // regardless of spec.collapsible (cheap; matches the group <tr>'s data-group-parents).
      tr.setAttribute("data-group-parents", row.groupTokens.join(" "));
      // Row-tree structure (stub_depth), styled in styles.ts and drawn the same in the PNG
      // (render-svg): a top-level parent as a group heading, a nested parent semibold.
      if (row.tree?.parent) tr.classList.add(isTreeTopParent(row) ? "tbl-tree-top-parent" : "tbl-tree-parent");
      if (row.tree?.heading) tr.classList.add("tbl-tree-heading");
      // row_styles: on the label and every value cell (styles.ts), drawn the same in the PNG.
      const styleClasses = [
        ...(isBoldStyle(row) ? ["is-style-bold"] : []),
        ...(isItalicStyle(row) ? ["is-style-italic"] : []),
      ];

      // Stub label cell
      const stubTh = doc.createElement("th");
      stubTh.scope = "row";
      stubTh.className = "tbl-table-stub";
      stubTh.classList.add(stubWrap ? "is-wrap" : "is-nowrap");
      // Whole-row emphasis (emphasis_rows): the stub gets the same bold + subtle-bg treatment as
      // the row's value cells, so the row reads as one unit. emphasis_column stays per-cell (does
      // not set row.emphasis — see model.ts), so it never reaches here.
      if (row.emphasis) stubTh.classList.add("is-emphasis");
      if (styleClasses.length) stubTh.classList.add(...styleClasses);
      // Keep the cell's base 8px left padding (matches the corner + group headers) and ADD the
      // nesting indent on top — setting paddingLeft to just the indent would drop the base padding
      // for level-0 rows, leaving them flush at the cell edge while the corner sits at 8px.
      stubTh.style.paddingLeft = `${STUB_BASE_PAD + row.level * INDENT_STEP}px`;

      // Row label. Only a deliberately-narrow fixed stub_width clips (via an inner overflow:hidden
      // block) — auto-sized / stub_min_width columns are sized to fit, so clipping them would cut
      // text on sub-pixel measurement differences. Mirrors the SVG, which also clips only for a
      // fixed stub_width.
      // row_footnotes, keyed by the raw label: the marker follows the label (inside a clip).
      const rowMarker = ownValue(spec?.row_footnotes, row.stubPath[row.stubPath.length - 1] ?? "");
      if (!stubWrap && spec?.stub_width != null) {
        const clip = doc.createElement("span");
        clip.className = "tbl-table-stub-clip";
        appendRichHtml(clip, row.label, doc);
        if (rowMarker) clip.appendChild(markerSup(doc, rowMarker));
        stubTh.appendChild(clip);
      } else {
        appendRichHtml(stubTh, row.label, doc);
        if (rowMarker) stubTh.appendChild(markerSup(doc, rowMarker));
      }

      tr.appendChild(stubTh);

      // One <td> per leaf cell
      row.cells.forEach((cell, i) => {
        const td = doc.createElement("td");
        // Text cells are left-aligned and wrap (is-text); numeric cells are centered tabular (is-num).
        td.className = cell.isText ? "is-text" : "is-num";
        // column_wrap: force this column's body cells to wrap within their fixed width (is-wrap
        // mirrors the stub's .is-wrap). Harmless on is-text cells (already wrapping).
        if (colWrapEnabled(leaves[i]!.lastValue)) td.classList.add("is-wrap");
        const align = columnAlignOf(spec, leaves[i]!.lastValue);
        if (align) td.classList.add(`is-align-${align}`);
        td.setAttribute("data-col", leaves[i]!.key);

        // Sign class
        if (cell.signClass != null) {
          td.classList.add(`is-${cell.signClass}`);
        }
        // Emphasis
        if (cell.emphasis) {
          td.classList.add("is-emphasis");
        }
        if (styleClasses.length) td.classList.add(...styleClasses);
        applyCellExtras(td, cell);

        // Cell text, with footnote superscript if present
        appendRichHtml(td, cell.text, doc);
        underlineCellText(td, cell, doc);
        if (cell.footnote != null) {
          const sup = doc.createElement("sup");
          sup.textContent = cell.footnote;
          td.appendChild(sup);
        }

        tr.appendChild(td);
      });

      tbody.appendChild(tr);
    }
  });
  table.appendChild(tbody);

  return table;
}

/** A value cell's `cell_style_column` classes and `cell_hover_column` text: the hover text as the
 *  cell's `title`, and focusable so a keyboard reaches it. Its `aria-label`, which replaces the cell's
 *  content as its accessible name, reads the value, then its footnote marker, then the hover text:
 *  "450, note a, FY2009 book: 2,677,235". */
function applyCellExtras(td: HTMLTableCellElement, cell: Cell): void {
  for (const s of cell.styles ?? []) td.classList.add(`is-cell-${s}`);
  if (cell.hover == null) return;
  td.title = cell.hover;
  const note = cell.footnote == null ? [] : [`${/[\s,]/.test(cell.footnote) ? "notes" : "note"} ${cell.footnote}`];
  td.setAttribute("aria-label", [richToPlain(cell.text), ...note, cell.hover].join(", "));
  td.tabIndex = 0;
}

/** An underlined cell draws its line under the figure only: the text moves into a span (styles.ts),
 *  so the footnote marker appended after it is not underlined, as the PNG draws it (render-svg). */
function underlineCellText(td: HTMLTableCellElement, cell: Cell, doc: Document): void {
  if (!cell.styles?.includes("underline")) return;
  const span = doc.createElement("span");
  span.className = "tbl-table-cell-underline";
  span.append(...Array.from(td.childNodes));
  td.appendChild(span);
}
