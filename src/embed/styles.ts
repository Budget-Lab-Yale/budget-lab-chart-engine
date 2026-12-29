// Chart-relevant CSS ported from the AI Labor Market Tracker's styles.css.
// Includes only the rules required to render the MVP classes:
//   figure-card, figure-title, figure-subtitle, figure-canvas, figure-legend-slot,
//   figure-meta / figure-meta-text / figure-note / figure-source / figure-source-prefix / figure-link,
//   tbl-legend / tbl-legend-item / tbl-legend-swatch / tbl-legend-reset /
//   tbl-legend-reset-icon / .is-pinned / .is-hovered, tbl-dimmed,
//   tbl-tooltip / tbl-tooltip-head / tbl-tooltip-row / tbl-tooltip-swatch /
//   tbl-tooltip-label / tbl-tooltip-value,
//   inline-select-wrap / inline-select / inline-select-caret / inline-select-popover (title
//   selector widget), figure-controls / figure-control (explorer controls),
//   combo / combo-box / combo-input / combo-toggle / combo-list (explorer menus' combobox),
//   control-chevron / control-caret (the control menus' dropdown indicator),
//   tbl-toggles / tbl-toggle / tbl-toggle-swatch / tbl-toggle-label (annotation_toggles chips).
// Base font/color variables and body defaults are included so the standalone HTML
// renders correctly without any external stylesheet.
// Intentionally omitted: scroll wrapper, y-axis overlay, downloads,
// tabs, sidebar, current-update cards, outer shell/header, responsive breakpoints.

import { TOKENS_CSS } from "../theme/tokens";
import { TBL } from "../engine/theme";
import { ICON_BOX } from "../engine/icon";
import { CROSSHAIR_HIT_CLASSES } from "../engine/hover-classes";
import { CELL_FILLS, CELL_SIGN_ON_FILL, CELL_UNDERLINE } from "../table/cell-styles";
import { KEY_COLUMN_MIN, KEY_GAP, KEY_LINE, KEY_ROW_GAP, KEY_SWATCH, KEY_SWATCH_DROP } from "../table/notes-key";

/** The click-to-select cursor rule's targets: the marks plus every hover overlay, from the one
 *  list crosshair.ts appends (a hand-kept list here had dropped two of the four). */
const SELECTABLE_CURSOR_SELECTOR = [".figure-canvas", ".figure-grid"]
  .flatMap((scope) =>
    ["[data-series]", ...CROSSHAIR_HIT_CLASSES.map((c) => `.${c}`)].map(
      (target) => `.figure-card.is-selectable ${scope} svg ${target}`,
    ),
  )
  .join(",\n");

// Color custom properties (--tbl-navy, --tbl-text-*, etc.) come from TOKENS_CSS, generated
// verbatim from the Style-Guide palette so the HTML/CSS matches the SVG side exactly. Only
// the font stack + Figtree weight scale (not in colors.json) are defined here.
const RULES = `
/* =========================================================================
 * Typography â€” Figtree weight scale and font variables.
 * ========================================================================= */
:root {
  --tbl-font-sans: 'Figtree', system-ui, -apple-system, 'Segoe UI', Arial, sans-serif;
  --tbl-font-sans-compact: 'Figtree', system-ui, -apple-system, 'Segoe UI', Arial, sans-serif;

  /* Figtree weight scale */
  --tw-body:   500;
  --tw-medium: 600;
  --tw-semi:   700;
  --tw-bold:   800;
}

* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: var(--tbl-font-sans);
  font-weight: var(--tw-body);
  color: var(--tbl-text-body);
  /* Transparent so the chart inherits the host page's background when embedded in an iframe
     (e.g. publications with non-white backgrounds). Standalone, the browser default (white)
     shows through, so the gallery view is visually unchanged. */
  background: transparent;
  line-height: 1.5;
}

/* =========================================================================
 * Figure card
 * ========================================================================= */
.figure-card {
  margin-bottom: 28px;
  /* Query container so narrow-width rules (e.g. stacking the download buttons) respond to
     the CHART CARD's own width, not the page viewport — correct for an embed of any size,
     unlike a viewport media query, which would key on the host page's layout instead. */
  container-type: inline-size;
}
.figure-card:last-child { margin-bottom: 0; }

/* Eyebrow above the title (e.g. "Figure 1"). Ported from the tracker's figure-supertitle. */
.figure-supertitle {
  font: var(--tw-body) 11px/1.2 var(--tbl-font-sans);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--tbl-text-muted);
  margin: 0 0 8px;
}

.figure-title {
  margin: 0 0 4px;
  font-size: 18px;
  font-weight: var(--tw-bold);
  color: var(--tbl-navy);
  line-height: 1.25;
  letter-spacing: -0.005em;
}

.figure-subtitle {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: var(--tw-semi);
  color: var(--tbl-text-muted);
}

/* Inline title selector (spec title_selectors): a button+popover widget embedded in the title
   text. Ported verbatim (design + rules) from the AI Labor Market Tracker's
   .inline-select-wrap/.inline-select/.inline-select-caret/.inline-select-popover (styles.css
   L392-479) — the industry-picker control. Looks like the surrounding title text (same font,
   weight, color, size); a thin outline + caret signal interactivity. */
.inline-select-wrap {
  position: relative;
  display: inline-block;
}
.inline-select {
  appearance: none;
  background: transparent;
  border: 1px solid var(--tbl-border);
  border-radius: 4px;
  /* Inherit type from the surrounding .figure-title so the only visible difference is the
     outline (and, when the active option resolves a color, the label tint). */
  font: inherit;
  color: inherit;
  letter-spacing: inherit;
  padding: 0 6px 0 8px;
  margin: 0 1px;
  cursor: pointer;
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  line-height: 1.15;
  transition: border-color 0.12s, background 0.12s;
}
.inline-select:hover,
.inline-select:focus-visible {
  border-color: var(--tbl-navy);
  background: var(--tbl-bg-subtle);
  outline: none;
}
.inline-select[aria-expanded="true"] {
  border-color: var(--tbl-navy);
  background: var(--tbl-bg-subtle);
}
.inline-select-caret {
  font-size: 0.7em;
  color: var(--tbl-text-muted);
  margin-left: 2px;
}

/* Popover listbox under the inline-select button. */
.inline-select-popover {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  margin: 0;
  padding: 4px 0;
  list-style: none;
  background: var(--tbl-bg);
  border: 1px solid var(--tbl-border);
  border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
  z-index: 100;
  min-width: 100%;
  max-width: 360px;
  font-family: var(--tbl-font-sans);
  font-size: 14px;
  font-weight: var(--tw-body);
  letter-spacing: normal;
  color: var(--tbl-text-body);
  white-space: nowrap;
}
.inline-select-popover li {
  padding: 6px 14px;
  cursor: pointer;
  outline: none;
}
.inline-select-popover li:hover,
.inline-select-popover li:focus {
  background: var(--tbl-bg-subtle);
  color: var(--tbl-text-heading);
}
.inline-select-popover li.is-active {
  color: var(--tbl-navy);
  font-weight: var(--tw-semi);
}

/* The control row (live/control-row.ts): the explorer controls (live/controls-ui.ts), then the
   annotation_toggles chips (live/toggles-ui.ts) on a line of their own. Every selector is a 28px box
   with a 1px border and a 6px radius, set in Figtree 13px, headed by a muted semibold label; the row
   wraps between them. The chips take the legend rows' type and height, as they stand for legend rows,
   and wrap among themselves. Screen only. */
.figure-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  margin: 0 0 10px;
  font-family: var(--tbl-font-sans);
}
.figure-control {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--tbl-text-heading);
}
.figure-control-label,
.figure-control-range-label {
  font-size: 13px;
  font-weight: var(--tw-semi);
  color: var(--tbl-text-muted);
}
.figure-controls .inline-select {
  box-sizing: border-box;
  height: 28px;
  margin: 0;
  padding: 0 10px;
  border: 1px solid var(--tbl-border);
  border-radius: 6px;
  background: var(--tbl-bg);
  font: var(--tw-body) 13px/1 var(--tbl-font-sans);
  letter-spacing: normal;
  color: var(--tbl-text-heading);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.12s, background 0.12s, color 0.12s;
}
.figure-controls .inline-select-caret {
  margin-left: 0;
}
/* The control menus' dropdown indicator (live/combobox.ts chevronSvg): 1em square and stroked in
   currentColor, so it takes the size and colour of the control's text. */
.control-chevron {
  display: block;
  flex: none;
  width: 1em;
  height: 1em;
}
.control-caret {
  display: inline-flex;
  align-items: center;
  align-self: center;
  font-size: inherit;
  color: inherit;
  margin: 0;
}
/* The combobox (live/combobox.ts): the box holds a text field and the chevron. The field is as wide as
   its widest option: every label sits hidden in the field's one grid cell. */
.inline-select.combo-box {
  cursor: text;
}
.combo-field {
  display: inline-grid;
}
.combo-field > .combo-input,
.combo-sizers {
  grid-area: 1 / 1;
}
.combo-sizers {
  display: grid;
  height: 0;
  visibility: hidden;
  pointer-events: none;
}
.combo-sizer {
  grid-area: 1 / 1;
  white-space: pre;
}
.combo-input {
  appearance: none;
  width: 100%;
  min-width: 2ch;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  line-height: 1.2;
  letter-spacing: inherit;
  color: inherit;
  caret-color: currentColor;
  text-overflow: clip;
  cursor: text;
  outline: none;
}
.combo-toggle {
  appearance: none;
  align-self: center;
  display: inline-flex;
  align-items: center;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.combo-box:focus-within {
  border-color: var(--tbl-navy);
  background: var(--tbl-bg-subtle);
}
.combo-list {
  max-height: 280px;
  overflow-y: auto;
}
/* The option aria-activedescendant names (the focus stays in the field). */
.inline-select-popover li.is-current {
  background: var(--tbl-bg-subtle);
  color: var(--tbl-text-heading);
}
/* The chips, on their own line: a switch per group, its legend swatch then its label, in the legend
   row's type (12px/1.2, body weight and colour) and height. Padding is the legend row's less the 1px
   border, so a chip's swatch and label sit where a legend row's do. On: a solid light border. Off: a
   dashed border, the swatch faded to grey and the label muted. */
.tbl-toggles {
  flex: 1 0 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 4px;
}
.tbl-toggle {
  appearance: none;
  box-sizing: border-box;
  margin: 0;
  padding: 3px 7px 2px 5px;
  border: 1px solid var(--tbl-grey-50);
  border-radius: 4px;
  background: transparent;
  font: var(--tw-body) 12px/1.2 var(--tbl-font-sans-compact, var(--tbl-font-sans));
  letter-spacing: normal;
  color: var(--tbl-text-body);
  display: inline-flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.12s, background 0.12s, color 0.12s;
}
.tbl-toggle[aria-checked="false"] {
  border-style: dashed;
  color: var(--tbl-text-muted);
}
.tbl-toggle-swatch {
  flex: none;
  display: inline-flex;
  align-items: center;
  min-width: ${ICON_BOX}px;
  height: ${ICON_BOX}px;
}
.tbl-toggle-swatch svg {
  display: block;
}
.tbl-toggle[aria-checked="false"] .tbl-toggle-swatch {
  opacity: 0.4;
  filter: grayscale(1);
}
/* Hover and keyboard focus, after the chip states so they win over them (same specificity): hover
   borders the box in navy on the subtle ground; focus also rings it, 2px outside the box (a text
   field shows its focus however it came, so a combobox rings while it holds the focus). */
.figure-controls .inline-select:hover,
.figure-controls .inline-select[aria-expanded="true"],
.tbl-toggle:hover {
  border-color: var(--tbl-navy);
  background: var(--tbl-bg-subtle);
}
.tbl-toggle:hover {
  color: var(--tbl-text-heading);
}
.figure-controls .inline-select:focus-visible,
.figure-controls .combo-box:focus-within,
.tbl-toggle:focus-visible {
  border-color: var(--tbl-navy);
  outline: 2px solid var(--tbl-navy);
  outline-offset: 2px;
}

.figure-control-range {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
}
/* The series picker (live/controls-ui.ts seriesControl): an inline-select button and a panel of
   a toolbar (Select all, Clear, a Presets menu), a filter box and one checkbox per series, opening
   under it. */
.figure-control-series {
  position: relative;
}
.figure-series-panel {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 100;
  box-sizing: border-box;
  width: max-content;
  min-width: 220px;
  max-width: 320px;
  padding: 8px 0 6px;
  background: var(--tbl-bg);
  border: 1px solid var(--tbl-border);
  border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
  font-family: var(--tbl-font-sans);
  font-size: 14px;
  font-weight: var(--tw-body);
  color: var(--tbl-text-body);
}
.figure-series-panel[hidden] {
  display: none;
}
/* Focusable only so that a press inside keeps the focus in the picker; no ring of its own. */
.figure-series-panel:focus {
  outline: none;
}
/* One line however many presets there are: they live in the Presets menu, not as buttons. */
.figure-series-actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px;
  padding: 0 10px 6px;
  white-space: nowrap;
}
.figure-series-all,
.figure-series-clear {
  appearance: none;
  background: transparent;
  border: 1px solid var(--tbl-border);
  border-radius: 4px;
  padding: 2px 8px;
  font: inherit;
  font-size: 13px;
  line-height: 1.15;
  color: inherit;
  cursor: pointer;
}
.figure-series-all:hover,
.figure-series-all:focus-visible,
.figure-series-clear:hover,
.figure-series-clear:focus-visible {
  border-color: var(--tbl-navy);
  background: var(--tbl-bg-subtle);
  outline: none;
}
/* The Presets menu: the inline-select widget at the toolbar's size, pushed to its right end. */
.figure-series-presets {
  margin-left: auto;
  font-size: 13px;
}
/* The panel sits inside .figure-controls, so the row's menu box (28px, 6px radius, 13px/1 type)
   reaches this button too: undo it here so Presets sizes like Select all and Clear beside it. */
.figure-controls .figure-series-presets > .inline-select,
.figure-series-presets > .inline-select {
  height: auto;
  margin: 0;
  padding: 2px 6px 2px 8px;
  border-radius: 4px;
  font: inherit;
  font-size: 13px;
  line-height: 1.15;
  gap: 4px;
}
.figure-series-presets .inline-select-popover {
  left: auto;
  right: 0;
}
.figure-series-presets .inline-select-popover li[aria-disabled="true"] {
  color: var(--tbl-text-muted);
  opacity: 0.6;
  cursor: default;
}
.figure-series-filter {
  box-sizing: border-box;
  display: block;
  width: calc(100% - 20px);
  margin: 0 10px 6px;
  padding: 3px 6px;
  font: inherit;
  border: 1px solid var(--tbl-border);
  border-radius: 4px;
}
.figure-series-cap {
  margin: 0 10px 4px;
  font-size: 12px;
  color: var(--tbl-text-muted);
}
/* An empty live region stays in the layout tree (so it is announced when filled) but takes no room. */
.figure-series-cap:empty {
  margin: 0;
}
.figure-series-list {
  max-height: 280px;
  overflow-y: auto;
}
.figure-series-option {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 12px;
  cursor: pointer;
}
.figure-series-option[hidden] {
  display: none;
}
.figure-series-option:hover {
  background: var(--tbl-bg-subtle);
  color: var(--tbl-text-heading);
}
.figure-series-option input {
  margin: 0;
  accent-color: var(--tbl-navy);
}
.figure-series-option input:disabled:not(:checked) + span {
  color: var(--tbl-text-muted);
}

/* =========================================================================
 * Legend slot + canvas
 * ========================================================================= */
.figure-legend-slot { width: 100%; }

/* Right-legend layout: flex row containing the scroll wrapper (left) and the vertical
   legend column (right). The chart area gets a reduced width so the legend column has
   space — no layout feedback loop because the width computation is based on the OUTER
   card element, not this flex child. */
.figure-body--legend-right {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 16px;
}
/* The canvas scroll wrapper stretches to fill the remaining flex space. */
.figure-body--legend-right .figure-canvas-scroll {
  flex: 1 1 0;
  min-width: 0;
}
/* Right legend column: fixed width matching LEGEND_COLUMN_WIDTH in render-live.ts (160px).
   Centered vertically on the chart area. ~22px row gaps per Style-Guide §8.2. */
.figure-legend-slot--right {
  flex: 0 0 160px;
  width: 160px;
  align-self: center;
}
/* Vertical legend: items stacked in a column with consistent row spacing. Items stretch
   to the column width and left-align their contents, so every swatch sits on a common
   left edge (Fix #D). */
.tbl-legend--vertical {
  flex-direction: column;
  align-items: stretch;
  gap: 0 0;
  row-gap: 4px;
  margin: 0;
  min-height: 0;
}
.tbl-legend--vertical .tbl-legend-item {
  justify-content: flex-start;
  text-align: left;
  width: 100%;
}
/* Reset button left-aligned at the bottom of the vertical legend (no trailing right
   margin pushing it off the common left edge). */
.tbl-legend--vertical .tbl-legend-reset {
  margin: 2px 0 0 0;
  align-self: flex-start;
}
/* The vertical (right) legend is vertically centered on the chart, so the reset button
   appearing/disappearing must NOT change the column height (that would re-center and shift
   every row). Reserve its slot always: keep it in flow but invisible until pinned (overrides
   the global display:none for the hidden state). */
.tbl-legend--vertical .tbl-legend-reset[hidden] {
  display: inline-flex;
  visibility: hidden;
}

/* Small-multiples PER-PANE grid: a responsive CSS grid of mini-chart cells. The live layer
   sets --figure-cols (reflowed by container width) and re-renders each pane's SVG at the
   matching pane width. Each cell stacks a pane title above its mini-SVG. */
.figure-grid {
  display: grid;
  grid-template-columns: repeat(var(--figure-cols, 2), minmax(0, 1fr));
  gap: 18px 16px;
  width: 100%;
}
/* Horizontal-bar and variable-width figures never reflow their panes to extra rows; when they
   don't fit, this wrapper scrolls horizontally instead (the grid takes its natural width). */
.figure-grid-scroll {
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.figure-grid-scroll > .figure-grid {
  width: max-content;
}
.figure-pane {
  min-width: 0;
}
.figure-pane-title {
  font-size: 11px;
  font-weight: 700;
  color: var(--tbl-text-heading);
  margin: 0 0 2px 0;
}
/* A pane's line under its title (small_multiples.pane_subtitles): the tick labels' size, in the note's weight
   and colour. */
.figure-pane-subtitle {
  font-size: ${TBL.size.axis}px;
  font-weight: var(--tw-body);
  color: var(--tbl-text-muted);
  margin: 0 0 2px 0;
}
.figure-pane svg {
  display: block;
  max-width: 100%;
}
/* Horizontal panes (columns.facet on a horizontal bar or stack): one row of panes, 20px apart
   (HPANE_GAP, horizontal-panes.ts, which renderFigure leaves between their px columns). Each title is
   section-header type, indented by the live mount to its pane's plot edge. */
.figure-grid--hpanes {
  column-gap: 20px;
  /* Every pane's svg is one height, so bottom-aligned cells start every plot at the same y however
     many lines a title wraps to: the rows stay level across panes. */
  align-items: end;
}
.figure-pane-title--hpane {
  font-size: 13px;
  font-weight: 700;
  color: var(--tbl-text-heading);
}

/* Scroll wrapper isolates horizontal overflow to the chart region, so the title/subtitle/
   source above and below keep wrapping to the card width. */
.figure-canvas-scroll {
  width: 100%;
  position: relative;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.figure-canvas {
  width: 100%;
  position: relative;
}
/* Native px: the SVG is re-rendered at the container width and keeps that exact width; below
   the min width it overflows into the scroll wrapper rather than being CSS-scaled down. */
.figure-canvas svg {
  display: block;
  max-width: none;
}

/* Sticky y-axis overlay — floating value labels pinned at the left during horizontal scroll
   (the controller translateX's it by scrollLeft). */
.figure-y-axis-overlay {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2;
  pointer-events: none;
}
.figure-y-axis-overlay span {
  position: absolute;
  left: 0;
  background: rgba(255, 255, 255, 0.8);
  padding: 1px 4px;
  border-radius: 6px;
  font: var(--tw-body) 10.5px/1 var(--tbl-font-sans);
  color: var(--tbl-text-axis);
  white-space: nowrap;
}

/* X-axis title — sticky + centered in the visible viewport regardless of horizontal scroll. */
/* X- and y-axis titles share one type treatment (12px semibold, axis color); they differ only
 * in placement — x centered below the plot, y left-aligned above it. The negative top margin on
 * the x-title absorbs the SVG's bottom whitespace below the tick labels so the title sits close
 * to them (not floating well below). */
.figure-x-axis-title {
  position: sticky;
  left: 0;
  margin: -3px 0 0;
  font: var(--tw-semi) 12px/1.3 var(--tbl-font-sans);
  color: var(--tbl-text-axis);
  text-align: center;
}
/* A numeric x-axis reserves less room below its tick labels than the two-row temporal axis the
   default margin was tuned for (x-adapter.ts: 22px vs 38px), so its title would sit on the tick
   row. Keyed to the AXIS type via the card's x-<xAxisType> class — not the chart type — so a
   histogram, a scatter, a numeric-x line and their faceted figures all get the same gap. */
.x-numeric .figure-x-axis-title {
  margin-top: 8px;
}
.figure-y-axis-title {
  margin: 0 0 4px;
  font: var(--tw-semi) 12px/1.3 var(--tbl-font-sans);
  color: var(--tbl-text-axis);
  text-align: left;
}

/* =========================================================================
 * Meta / source line
 * ========================================================================= */
.figure-meta {
  margin-top: 10px;
  font-size: 12px;
  color: var(--tbl-text-muted);
  line-height: 1.45;
  display: flex;
  align-items: flex-start;
  gap: 16px;
}
.figure-meta-text { flex: 1 1 auto; min-width: 0; }
.figure-meta .figure-note { margin: 0 0 4px; }
.figure-meta .figure-source { margin: 0; }
.figure-meta .figure-source-prefix { font-weight: var(--tw-semi); }
/* Inline [text](url) links in note/source. Colour is INHERITED so the source line stays quiet
   chrome; the underline is what marks it as a link, so the affordance never depends on colour alone
   (WCAG 1.4.1). A new class name, so this matches nothing the engine rendered before. */
.figure-meta .figure-link { color: inherit; text-decoration: underline; }

/* =========================================================================
 * Legend
 * ========================================================================= */
.tbl-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 4px;
  margin: 0 0 8px;
  padding: 0;
  /* Reserve the reset button's height (22px) so the row doesn't grow â€” and shove the
     chart down ~1px â€” when the reset toggles in on the first pin. */
  min-height: 22px;
}
.tbl-legend-item {
  appearance: none;
  background: transparent;
  border: none;
  padding: 4px 8px 3px 6px;
  margin: 0;
  font: var(--tw-body) 12px/1.2 var(--tbl-font-sans-compact, var(--tbl-font-sans));
  color: var(--tbl-text-body);
  display: inline-flex;
  align-items: center;
  gap: 7px;
  /* A button centres its text, so the lines of a label that wraps would each start somewhere else. */
  text-align: left;
  cursor: pointer;
  border-radius: 4px;
  box-shadow: inset 0 -2px 0 transparent;
  transition: background 0.12s, color 0.12s, box-shadow 0.12s;
}
.tbl-legend-item:hover,
.tbl-legend-item:focus-visible {
  background: var(--tbl-bg-subtle);
  color: var(--tbl-text-heading);
  outline: none;
}
.tbl-legend-item.is-pinned {
  color: var(--tbl-text-heading);
  background: var(--tbl-bg-subtle);
  box-shadow: inset 0 -1px 0 var(--legend-color, var(--tbl-navy));
}
/* Driven from the CHART side: hovering a rug block marks its annotation row, so the reciprocity is
   visible in the legend and not only in the plot. Matches the :hover treatment, since it is the
   same state arrived at from the other direction. */
.tbl-legend-item.is-hovered {
  background: var(--tbl-bg-subtle);
  color: var(--tbl-text-heading);
}
.tbl-legend-swatch {
  /* ONE box for every icon. The drawing inside is SVG (engine/icon.ts), so no shape geometry lives
     here — that is what stops a chip, a dot and a line disagreeing about their size, which they did
     in eleven different ways. Width may be overridden inline for a banded chip, the one icon that is
     legitimately wider than the box. Interpolated from ICON_BOX, not typed here: the box was written
     out by hand in both this rule and the tooltip's, and a hand-written copy can drift from the
     drawing it is meant to hold. */
  width: ${ICON_BOX}px;
  height: ${ICON_BOX}px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  line-height: 0;
  /* Middle-align to the text, then lift 1px: a 12-13px label's optical centre sits about a pixel
     above its line-box centre, so a box aligned purely to the middle reads as sitting low. The old
     legend did this inside ONE of its six builders (translate(9,7)); it belongs here, once. */
  vertical-align: middle;
  position: relative;
  top: -1px;
}
/* Two-group (color + shape) point legend: groups STACK on separate lines (color row, then
   shape row), each group an inline cluster of swatches. */
.tbl-legend--grouped {
  flex-direction: column;
  align-items: flex-start;
  gap: 2px 0;
}
.tbl-legend-group {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 4px;
}
.tbl-legend-group-title {
  font: var(--tw-semi, 600) 11px/1.2 var(--tbl-font-sans-compact, var(--tbl-font-sans));
  color: var(--tbl-text-muted, var(--tbl-text-axis));
  text-transform: none;
  margin-right: 2px;
  white-space: nowrap;
}
/* Shape-legend rows are non-interactive in v1: plain markers + labels, no hover affordance. */
.tbl-legend-item.is-static {
  cursor: default;
  padding: 4px 8px 3px 6px;
}
.tbl-legend-item.is-static:hover {
  background: transparent;
  color: var(--tbl-text-body);
}

/* =========================================================================
 * Legend reset button
 * ========================================================================= */
.tbl-legend-reset {
  appearance: none;
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 1px solid var(--tbl-border);
  background: var(--tbl-bg);
  color: var(--tbl-text-muted);
  margin: 0 6px 0 0;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.12s, color 0.12s, border-color 0.12s;
  font-family: 'Segoe UI Symbol', 'Apple Symbols', 'Noto Sans Symbols', system-ui, sans-serif;
  font-size: 16px;
  line-height: 1;
  text-align: center;
}
.tbl-legend-reset-icon {
  display: block;
  transform: translateY(-2px);
  line-height: 1;
}
.tbl-legend-reset[hidden] { display: none; }
.tbl-legend-reset:hover,
.tbl-legend-reset:focus-visible {
  background: var(--tbl-navy);
  color: #fff;
  border-color: var(--tbl-navy);
  outline: none;
}

/* =========================================================================
 * Hover-to-dim
 * ========================================================================= */
/* Applies to line <path data-series> AND bar/stacked <rect data-series>. Scoped to the chart
   regions — the single-chart canvas AND the per-pane small-multiples grid — so dimming works
   for figures too (the grid svgs live in .figure-grid, not .figure-canvas). */
.figure-canvas svg [data-series],
.figure-grid svg [data-series] {
  transition: opacity 120ms linear;
}
.figure-canvas svg .tbl-dimmed,
.figure-grid svg .tbl-dimmed {
  opacity: 0.15;
}

/* =========================================================================
 * Click-to-select cursor — only on interactive (has-legend) charts.
 * render-live adds .is-selectable to the card when it wires chart clicks to the
 * legend's pin toggle. The transparent crosshair hit-overlay sits ON TOP of the
 * marks, so its cursor wins where they overlap; give it the same pointer cursor so the
 * affordance is consistent across the whole plot when selection is on.
 * ========================================================================= */
${SELECTABLE_CURSOR_SELECTOR} {
  cursor: pointer;
}

/* =========================================================================
 * Crosshair tooltip â€” frosted glass
 * ========================================================================= */
.tbl-tooltip {
  position: fixed;
  pointer-events: none;
  opacity: 0;
  background: rgba(255, 255, 255, 0.5);
  color: var(--tbl-text-heading, #1A1A2E);
  font: var(--tw-body) 12px/1.35 var(--tbl-font-sans);
  padding: 8px 10px;
  border-radius: 6px;
  /* Shared by the card border and the Total-row divider (--total-rule-above/-below below): a
     hairline that has to read against an ARBITRARY, possibly dark/saturated chart backdrop
     through this card's translucent background — not tuned for a fixed opaque ground the way
     --tbl-gridline is. One token so the two cannot drift apart. */
  --tbl-tooltip-rule: rgba(200, 205, 215, 0.7);
  border: 1px solid var(--tbl-tooltip-rule);
  /* The card WRAPS its rows, and max-width below is the width it wraps AT. These two declarations
     are one fix and neither works alone (#41).

     white-space was nowrap, which contradicted the cap: the box stopped at 320px while the line
     did not, so it ran out through the right border and the row's value was painted outside the
     card and clipped. A scatter card falling back to its axis titles lost the 2.59 it existed to
     report.

     overflow-wrap covers the case white-space alone does not. Normal wrapping only breaks at an
     existing space or hyphen, so ONE long unbroken label -- a bare identifier, a URL, an
     unhyphenated compound -- offers no break opportunity and clips exactly as before. anywhere,
     not break-word: only anywhere lets those mid-word opportunities count toward min-content, so
     the card is sized from the width it can actually wrap to. The table cells further down
     (td.is-text, td.is-wrap, th.tbl-table-stub.is-wrap) deliberately use break-word instead --
     they are sized by table layout against column_width/stub_min_width, where shrinking
     min-content to one character is the wrong answer. Do not harmonise the two.

     The label-to-value separator is the other half of this: a non-breaking space, so a wrap never
     strands the number on a line without its label. See LABEL_VALUE_GAP in crosshair.ts.

     No backticks in this comment: the whole stylesheet is one template literal. */
  white-space: normal;
  overflow-wrap: anywhere;
  z-index: 9999;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.10);
  -webkit-backdrop-filter: blur(20px) saturate(160%);
          backdrop-filter: blur(20px) saturate(160%);
  transition: opacity 80ms linear;
  max-width: 320px;
}
.tbl-tooltip-head {
  margin-bottom: 4px;
  font-weight: var(--tw-bold);
}
.tbl-tooltip-label { font-weight: var(--tw-body); }
.tbl-tooltip-value { font-weight: var(--tw-bold); }
.tbl-tooltip-row {
  display: flex;
  /* center, NOT flex-start, now that a row can be two lines tall (#41): the swatch keys the
     whole row, so it belongs against the row's middle -- which is what the LEGEND already
     does with its own multi-line labels, and the card's key and the legend's are one
     drawing. flex-start was the alternative considered and rejected from the render: it puts
     the swatch on the label's first line but also lifts it about a pixel on every
     SINGLE-line row of every published chart, for nothing. */
  align-items: center;
  gap: 6px;
  margin-bottom: 2px;
}
.tbl-tooltip-row:last-child { margin-bottom: 0; }
/* barStack.total.bold: the VALUE is already bold (.tbl-tooltip-value below) — this overrides the
   LABEL, which .tbl-tooltip-label otherwise pins to --tw-body, so the row reads as bold overall. */
.tbl-tooltip-row--total-bold .tbl-tooltip-label { font-weight: var(--tw-bold); }
/* barStack.total.divider: the rule's SIDE flips with total.position, so it always separates the
   Total row from the series rows rather than from the category header. "last" (default) sits
   below the series rows, so the rule reads ABOVE it; "first" sits above them, so it reads BELOW.
   Reads --tbl-tooltip-rule (defined on .tbl-tooltip above), NOT --tbl-gridline: --tbl-gridline
   (#F0F0F0) is a fixed OPAQUE colour tuned for a gridline over an opaque white plot area, so its
   contrast against THIS card depends on how close that fixed luminance happens to land to
   whatever bar colour shows through the card's translucent background — over one bar it read as
   invisible (reported by screenshot, not by computed style, which can't tell you this at all).
   --tbl-tooltip-rule is itself translucent, so it blends with the backdrop the same way the
   card's own outer border already does, rather than landing at one fixed absolute luminance. */
.tbl-tooltip-row--total-rule-above {
  border-top: 1px solid var(--tbl-tooltip-rule);
  margin-top: 4px;
  padding-top: 4px;
}
/* overlays[].tooltip rows sit below the observed series (and below their Total, where there
   is one): a fitted or asserted line is a third kind of claim, so the block gets the same separator
   device the Total row uses. Only the FIRST such row carries the rule -- consecutive overlay rows
   are one block, not several. */
.tbl-tooltip-row--overlay-first {
  border-top: 1px solid var(--tbl-tooltip-rule);
  margin-top: 3px;
  padding-top: 3px;
}
/* treemap.tooltip_note: a free-text note closing the card, set off by the same rule device and token
   as the Total divider and the overlay block (--tbl-tooltip-rule, visible over a dark backdrop --
   test/tooltip-divider-visibility.test.ts). Regular weight: it is a note, not a value. It wraps
   with the card (white-space and overflow-wrap are inherited from .tbl-tooltip). */
.tbl-tooltip-note {
  border-top: 1px solid var(--tbl-tooltip-rule);
  margin-top: 4px;
  padding-top: 4px;
  font-weight: var(--tw-body);
}
.tbl-tooltip-row--total-rule-below {
  border-bottom: 1px solid var(--tbl-tooltip-rule);
  margin-bottom: 4px;
  padding-bottom: 4px;
}
.tbl-tooltip-swatch {
  /* The SAME box as the legend's, for the same reason: a tooltip key and its legend key are one
     drawing at one size. Before this a plain square was 11px beside a hatched one at 14px. Both
     rules read ICON_BOX, so the CSS cannot drift from the drawing. */
  width: ${ICON_BOX}px;
  height: ${ICON_BOX}px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  line-height: 0;
  margin-right: 5px;
  /* Middle-align to the text, then lift 1px: a 12-13px label's optical centre sits about a pixel
     above its line-box centre, so a box aligned purely to the middle reads as sitting low. The old
     legend did this inside ONE of its six builders (translate(9,7)); it belongs here, once. */
  vertical-align: middle;
  position: relative;
  top: -1px;
}

/* =========================================================================
 * Figure header — flex row with title-text left, logo right
 * ========================================================================= */
.figure-header {
  margin-bottom: 0;
}
/* Title row: the title fills the width and pushes the logo to the right; baseline alignment
   lets the logo sit on the title's first-line baseline. The eyebrow sits above this row and
   the subtitle below it (both full width). */
.figure-titlebar {
  position: relative;
}
.figure-titlebar .figure-title {
  /* Reserve space on the right for the absolutely-positioned logo (130px + ~16px gap) so
     the title text wraps before it. */
  padding-right: 146px;
}
/* No logo (screenChrome.logo or the spec's chrome.logo false): the title is the titlebar's last
   child and takes the full width. */
.figure-titlebar .figure-title:last-child {
  padding-right: 0;
}

/* =========================================================================
 * Logo
 * ========================================================================= */
.figure-logo {
  position: absolute;
  right: 0;
  /* Lift the logo so its wordmark baseline (~0.87 down the 4:1 box ≈ 28.3px at 130px wide)
     lands on the title's first-line baseline (~17px below the titlebar top for the 18px/1.25
     title): top = 17 − 28.3 ≈ −11.3px. Absolute + inside the relative titlebar, so it adds
     no row height (no eyebrow gap) and its bottom (≈21px) stays within the title's first line
     — nothing overflows downward, so no Firefox clip. */
  top: -11.3px;
  width: 130px;
}
.figure-logo svg {
  display: block;
  width: 100%;
  height: auto;
}

/* =========================================================================
 * Download buttons — ported from tracker styles.css
 * ========================================================================= */
.figure-downloads {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.figure-download-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font: var(--tw-medium) 12px/1 var(--tbl-font-sans);
  color: var(--tbl-text-muted);
  background: transparent;
  border: 1px solid var(--tbl-border);
  border-radius: 4px;
  padding: 4px 8px;
  cursor: pointer;
  white-space: nowrap;
}
.figure-download-btn:hover,
.figure-download-btn:focus-visible {
  border-color: var(--tbl-navy);
  color: #fff;
  background: var(--tbl-navy);
  outline: none;
}
.figure-download-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.figure-download-btn svg { display: block; flex-shrink: 0; }

/* =========================================================================
 * Responsive — stack the Data/Image buttons when the chart card itself is narrow.
 * Container query (keyed on the card width), so it's correct regardless of the embed's
 * page context.
 * ========================================================================= */
@container (max-width: 520px) {
  .figure-downloads { flex-direction: column; }
}

/* =========================================================================
 * Table — .tbl-table (figure type "table")
 * Uses --tbl-* tokens throughout; no hardcoded hex values.
 * ========================================================================= */

/* ---- Table element ---- */
/* Cells are transparent, like the chart (see the body rule): an embedded table takes the host
   page's background. Only deliberate tints fill a cell (emphasis, hover), plus the pinned first
   column while the table overflows (see Sticky first column). The PNG export is unaffected: it
   re-renders onto its own white ground (createExportRoot). */
.tbl-table {
  font-family: var(--tbl-font-sans);
  font-weight: var(--tw-body);
  font-size: 13px;
  color: var(--tbl-text-body);
  border-collapse: collapse;
  table-layout: fixed;
  width: 100%;
}

/* ---- Multi-pane: stacked sub-tables, each with its own subheading ---- */
.tbl-pane { margin-top: 20px; }
.tbl-pane:first-of-type { margin-top: 8px; }
.tbl-pane-title {
  font-family: var(--tbl-font-sans);
  font-weight: var(--tw-bold);
  color: var(--tbl-text-heading);
  font-size: 15px;
  margin: 0 0 8px;
}
/* A pane's subtitle (pane_subtitles): the figure subtitle's weight and colour, at its 13px (below
   the pane title's 15px). Under a title it closes up to 4px, as the figure subtitle sits under the
   figure title; the export draws it to match (export-table-png.ts PANE_SUBTITLE_*). */
.tbl-table-pane-subtitle {
  font-family: var(--tbl-font-sans);
  font-weight: var(--tw-semi);
  color: var(--tbl-text-muted);
  font-size: 13px;
  margin: 0 0 8px;
}
.tbl-pane-title + .tbl-table-pane-subtitle { margin-top: -4px; }

/* ---- Column sizing via colgroup/col ---- */
.tbl-table col { }

/* ---- Header ---- */
.tbl-table thead th {
  font-weight: var(--tw-bold);
  color: var(--tbl-text-heading);
  font-size: 12px;
  padding: 6px 8px;
  background: transparent;
  text-align: center;
  vertical-align: bottom;
  white-space: nowrap;
}

/* Header→body separator: every header cell whose bottom edge is the header base, so the rule
   stays continuous across rowspanning cells (stub corner, blank-group data columns). */
.tbl-table thead th.is-header-bottom {
  border-bottom: 1px solid var(--tbl-axis-stroke);
}

/* Banner tiers (non-leaf header rows): centered. Inter-tier rules are OFF by default; they are
   drawn only when the table has .tbl-table--header-tier-rules (spec header_tier_rules: true). */
.tbl-table thead tr:not(:last-child) th {
  vertical-align: middle;
}
.tbl-table.tbl-table--header-tier-rules thead tr:not(:last-child) th {
  border-bottom: 1px solid var(--tbl-border);
}

/* Leaf headers (last header row): bottom-aligned, centered (inherits text-align:center). */
.tbl-table thead tr:last-child th {
  vertical-align: bottom;
}

/* Leaf-header line clamp (header_max_lines): wrap the label to N lines, ellipsis-free overflow
   hidden. The clamp lives on an INNER span (not the th) so the webkit-box display does not drop
   the table cell box and break column alignment. --tbl-header-lines is set per-span. */
.tbl-table thead th .tbl-table-header-clamp {
  white-space: normal;
  display: -webkit-box;
  -webkit-line-clamp: var(--tbl-header-lines, 2);
  -webkit-box-orient: vertical;
  overflow: hidden;
}
/* A header with a footnote marker under the clamp, laid out by the mount (fitMarkedHeaders): its
   lines are set, one per <br>, with the marker after the last, so nothing may wrap again. */
.tbl-table thead th .tbl-table-header-clamp.is-fitted {
  white-space: nowrap;
}

/* Banner cells (colSpan > 1): centered label flanked by hairline rules extending to the cell's
   edges, showing the columns the banner governs. Leaf headers (colSpan 1) are unaffected. */
.tbl-table thead th.is-spanner { text-align: center; }
.tbl-table thead th.is-spanner > .tbl-table-spanner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.tbl-table thead th.is-spanner > .tbl-table-spanner::before,
.tbl-table thead th.is-spanner > .tbl-table-spanner::after {
  content: "";
  flex: 1 1 auto;
  border-top: 1px solid var(--tbl-border);
}

/* Stub cell in header (corner) — left-aligned. The corner <th> carries class
   tbl-table-stub-header in the rendered HTML. */
.tbl-table thead th.tbl-table-stub-header {
  text-align: left;
}

/* ---- Table notes B: the corner caption and the cell hover card ---- */
/* With a set stub_width the stub is not sized to the corner. A label that would run past the column
   into the data columns wraps inside it instead (mount.ts adds is-wrap when layoutTable wrapped it
   for the PNG, as cornerLines), and a word wider than the column breaks inside it. */
.tbl-table thead th.tbl-table-stub-header.is-wrap {
  white-space: normal;
  overflow-wrap: anywhere;
}
/* cell_hover_column on a tap or keyboard focus (mount.ts attachCellTips): the chart hover card's
   look (.tbl-tooltip), shown while open. */
.tbl-tooltip.tbl-table-cell-tip {
  opacity: 1;
}
.tbl-tooltip.tbl-table-cell-tip[hidden] {
  display: none;
}

/* Leaf header over a text column — left-aligned to match its left-aligned cells. */
.tbl-table thead th.is-text {
  text-align: left;
}

/* Sortable leaf header (spec sort): mount.ts moves the label into a native button so the th keeps
   its columnheader role and aria-sort. The button must not change how the label looks: inherited
   type and alignment come from the th, and it fills the cell's content box like the bare label
   did (a block-level button still shrinks to fit its text, hence the explicit width). */
.tbl-table thead th .tbl-table-sort-btn {
  all: unset;
  display: block;
  width: 100%;
  cursor: pointer;
}
.tbl-table thead th .tbl-table-sort-btn:focus-visible {
  outline: 2px solid var(--tbl-navy);
  outline-offset: 2px;
}

/* ---- Sub-label: displayed on its own line below the leaf header text ---- */
.tbl-table-sublabel {
  display: block;
  font-size: 10px;
  font-weight: var(--tw-body);
  color: var(--tbl-text-muted);
  margin-top: 2px;
  white-space: nowrap;
}

/* ---- Body ---- */
.tbl-table tbody td,
.tbl-table tbody th {
  padding: 5px 8px;
  border-bottom: 1px solid var(--tbl-gridline);
  font-size: 13px;
  background: transparent;
  /* Base of the sticky stacking ladder: scrolling body cells sit below the sticky thead (z 2)
     and the pinned first column (z 3) / header corner (z 4). */
  position: relative;
  z-index: 0;
}

/* Numeric cells: centered by default, tabular figures, on one line with their footnote marker run,
   as the PNG draws them (the column's auto width counts the marker; td.is-wrap below overrides). */
td.is-num {
  text-align: center;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* Text cells: left-aligned, wrapping (for prose values like notes/descriptions). */
td.is-text {
  text-align: left;
  white-space: normal;
  overflow-wrap: break-word;
}

/* column_wrap: force a data column's body cells to wrap within their (fixed) width, regardless of
   whether the column is text- or number-typed. Mirrors the stub's .is-wrap. */
td.is-wrap {
  white-space: normal;
  overflow-wrap: break-word;
}

/* column_align: an author-set alignment for a data column's cells and its leaf header, whatever the
   cell type. Specificity (0,2,2) beats td.is-num / td.is-text and, by source order, th.is-text. */
.tbl-table tbody td.is-align-left, .tbl-table thead th.is-align-left { text-align: left; }
.tbl-table tbody td.is-align-center, .tbl-table thead th.is-align-center { text-align: center; }
.tbl-table tbody td.is-align-right, .tbl-table thead th.is-align-right { text-align: right; }

/* Stub (row label) cells: left-aligned. */
th.tbl-table-stub {
  text-align: left;
  font-weight: var(--tw-body);
  color: var(--tbl-text-body);
}

/* Stub on one line. By default the column is sized to the longest label so nothing is clipped;
   when capped narrower (stub_max_width / stub_width) the label is clipped to the column. The clip
   lives on an inner block (table cells don't honor overflow) — see .tbl-table-stub-clip. */
th.tbl-table-stub.is-nowrap,
.tbl-table-group-inner.is-nowrap {
  white-space: nowrap;
}
/* stub_wrap: allow the row label to wrap onto multiple lines within the (capped) column. */
th.tbl-table-stub.is-wrap {
  white-space: normal;
  overflow-wrap: break-word;
}
/* Inner clip box for a non-wrapping stub label (table cells ignore overflow, so the cell content
   is wrapped in this block which does clip). */
.tbl-table-stub.is-nowrap > .tbl-table-stub-clip {
  display: block;
  overflow: hidden;
  white-space: nowrap;
}

/* ---- Row groups ---- */
/* Group heading: bold, no fill. A single hairline rule ABOVE the heading separates groups;
   extra top padding gives breathing room (the rule + space does the grouping, not a fill band). */
tr.tbl-table-group th,
tr.tbl-table-group td {
  text-align: left;
  font-weight: var(--tw-bold);
  color: var(--tbl-text-heading);
  border-top: 1px solid var(--tbl-border);
  padding-top: 14px;
  padding-bottom: 3px;
}
/* The first group has no rows above it, so its top rule is redundant — drop it. */
.tbl-table tbody tr.tbl-table-group:first-child th,
.tbl-table tbody tr.tbl-table-group:first-child td {
  border-top: none;
  padding-top: 4px;
}
/* ---- Row trees (stub_depth) ---- */
/* A top-level parent reads as a group heading (label and values): bold, heading colour, the hairline
   rule and the gap above, none as the first body row. A nested parent is semibold in body colour.
   Leaves and memos keep the body style. The PNG draws the same (render-svg.ts). */
.tbl-table tbody tr.tbl-tree-top-parent th,
.tbl-table tbody tr.tbl-tree-top-parent td {
  font-weight: var(--tw-bold);
  color: var(--tbl-text-heading);
  border-top: 1px solid var(--tbl-border);
  padding-top: 14px;
}
.tbl-table tbody tr.tbl-tree-top-parent:first-child th,
.tbl-table tbody tr.tbl-tree-top-parent:first-child td {
  border-top: none;
  padding-top: 4px;
}
.tbl-table tbody tr.tbl-tree-parent th,
.tbl-table tbody tr.tbl-tree-parent td {
  font-weight: var(--tw-semi);
  color: var(--tbl-text-body);
}
/* The rules above outrank sign colouring and emphasis, which apply on a parent as on any row. */
.tbl-table tbody tr.tbl-tree-top-parent td.is-pos,
.tbl-table tbody tr.tbl-tree-parent td.is-pos { color: var(--tbl-cat4); }
.tbl-table tbody tr.tbl-tree-top-parent td.is-neg,
.tbl-table tbody tr.tbl-tree-parent td.is-neg { color: var(--tbl-cat5); }
.tbl-table tbody tr.tbl-tree-parent .is-emphasis { font-weight: var(--tw-bold); }

/* ---- Row styles (row_styles) ---- */
/* A whole row, label and values, bold and/or italic, with no tint. Specificity (0,2,3) ties the
   row-tree rules above and wins by source order, and beats th.tbl-table-stub. Colour is untouched,
   so sign colouring and a top-level parent's heading colour hold. The PNG draws the same. */
.tbl-table tbody tr th.is-style-bold,
.tbl-table tbody tr td.is-style-bold { font-weight: var(--tw-bold); }
.tbl-table tbody tr th.is-style-italic,
.tbl-table tbody tr td.is-style-italic { font-style: italic; }

/* ---- Cell styles (cell_style_column) ---- */
/* One value cell italic, underlined (the figure, not its footnote marker: render-html.ts wraps it)
   or filled with one of three engine tints. A fill is !important at a higher specificity than
   .is-emphasis and the row and column hover tints, so it holds through all three. Colour, weight and
   alignment are untouched. The PNG draws the same (render-svg.ts). */
.tbl-table tbody tr td.is-cell-italic { font-style: italic; }
.tbl-table tbody tr td.is-cell-underline > .tbl-table-cell-underline {
  text-decoration-line: underline;
  text-decoration-style: solid;
  text-decoration-thickness: ${CELL_UNDERLINE.thickness}px;
  text-underline-offset: ${CELL_UNDERLINE.offset}px;
}
${(Object.keys(CELL_FILLS) as Array<keyof typeof CELL_FILLS>).map((k) =>
  `.tbl-table tbody tr td.is-cell-${k} { background: ${CELL_FILLS[k].fill} !important; }`).join("\n")}
/* Sign colouring on a fill: the darker tier of the hue that holds 4.5:1 there (cell-styles.ts).
   Specificity (0,3,3) ties the row-tree parent sign rules; it wins by coming after them, so keep it below them. Unfilled cells keep cat4 / cat5. */
${(Object.keys(CELL_SIGN_ON_FILL) as Array<keyof typeof CELL_SIGN_ON_FILL>).flatMap((k) => (["pos", "neg"] as const).map((s) =>
  `.tbl-table tbody tr td.is-cell-${k}.is-${s} { color: ${CELL_SIGN_ON_FILL[k][s]}; }`)).join("\n")}

/* Keep the group title anchored at the left during horizontal scroll (it labels the pinned
   rows), instead of scrolling off and clipping under the sticky first column. Gated on the SAME
   sticky-first flag as the row stubs, so the two behave consistently — without it, a group title
   would pin while its row labels scrolled, which reads as a bug. */
.tbl-table--sticky-first .tbl-table-group-inner {
  position: sticky;
  /* Pin at the cell's 8px left padding — its natural rest position — so it does NOT visibly shift
     left before sticking, and stays aligned with the stub label text (also indented 8px). */
  left: 8px;
  display: inline-block;
}

/* ---- Collapsible row groups ---- */
/* The group label becomes a real <button> (keyboard/aria operable) with a caret inline-left.
   No button chrome: it inherits the group heading's font/color so a collapsible table's group
   headers look identical to a plain one, plus the caret affordance. */
.tbl-table-group-toggle {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: transparent;
  border: none;
  padding: 0;
  margin: 0;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.tbl-table-group-toggle:focus-visible {
  outline: 2px solid var(--tbl-navy);
  outline-offset: 2px;
}
/* Caret: a small CSS triangle. Points RIGHT when collapsed; rotates to point DOWN when the
   group is expanded (aria-expanded is the source of truth; mount.ts also mirrors it onto an
   is-collapsed class). */
.tbl-table-caret {
  flex-shrink: 0;
  width: 0;
  height: 0;
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
  border-left: 5px solid currentColor;
  transform: rotate(0deg);
  transition: transform 0.12s ease;
}
.tbl-table-group-toggle[aria-expanded="true"] .tbl-table-caret {
  transform: rotate(90deg);
}
/* Rows hidden by a collapsed group use the hidden attribute; enforce display:none in case a
   display rule elsewhere would otherwise resurrect them. */
.tbl-table tr[hidden] { display: none; }
/* Expand/collapse-all control. Marker class .tbl-table-collapse-all is always present (tests/tools
   find the control by it). Placement chrome is added by the caller: in the footer action row it
   takes .figure-download-btn; in the stub-header corner (default) it takes the compact corner
   chrome below — a small muted text button seated at the bottom-left of the corner cell (the
   corner <th>'s vertical-align:bottom + text-align:left do the seating, so on a multi-tier header
   it aligns to the leaf header row), beside the carets it toggles. */
.tbl-table-collapse-all-corner {
  appearance: none;
  display: inline-block;
  font: var(--tw-medium) 11px/1 var(--tbl-font-sans);
  color: var(--tbl-text-muted);
  background: transparent;
  border: 1px solid var(--tbl-border);
  border-radius: 4px;
  padding: 2px 6px;
  margin-top: 4px;
  cursor: pointer;
  white-space: nowrap;
}
.tbl-table-collapse-all-corner:hover,
.tbl-table-collapse-all-corner:focus-visible {
  border-color: var(--tbl-navy);
  color: #fff;
  background: var(--tbl-navy);
  outline: none;
}

/* Group note: italic, muted, smaller — sits directly under the heading, no rule, no fill. */
tr.tbl-table-group-note th,
tr.tbl-table-group-note td,
.tbl-table-group-note {
  text-align: left;
  font-style: italic;
  font-weight: var(--tw-body);
  font-size: 11px;
  color: var(--tbl-text-muted);
  padding-top: 0;
  padding-bottom: 6px;
}

/* ---- Emphasis ---- */
.is-emphasis {
  font-weight: var(--tw-bold);
  background: var(--tbl-bg-subtle) !important;
}
/* th.tbl-table-stub (0,1,1) otherwise outranks .is-emphasis (0,1,0) on font-weight (its background
   already wins via !important), so a whole-row-emphasized stub needs its own higher-specificity
   bold rule to match the row's value cells. */
th.tbl-table-stub.is-emphasis {
  font-weight: var(--tw-bold);
}

/* ---- Positive / negative coloring ---- */
/* Use categorical green (cat4) and red (cat5) tokens — muted base tones. */
td.is-pos {
  color: var(--tbl-cat4);  /* green */
}
td.is-neg {
  color: var(--tbl-cat5);  /* red */
}

/* ---- Row hover (CSS only — no JS needed) ---- */
.tbl-table tbody tr:hover td,
.tbl-table tbody tr:hover th {
  background: var(--tbl-bg-subtle);
}

/* ---- Column hover (JS toggles .is-col-hover on [data-col=k] cells) ---- */
/* Same subtle grey as the row hover so the crosshair reads gently, not as a bold blue band. */
.tbl-table .is-col-hover {
  background: var(--tbl-bg-subtle) !important;
}

/* ---- Sticky first column ---- */
/* Enabled when .tbl-table--sticky-first is present on the table element. The pinned stub column
   and its header corner are positioned (sticky) so they paint ABOVE the static, scrolling header
   + body cells — column headers are clipped by the pinned column at the same moment their data
   cells slide under it:
     body cells         z 0  (set above)
     sticky stub column z 3  (body stub cells + leaf-tier stub <th>)
     header corner      z 4  (the rowspanning corner, pinned left). */
.tbl-table--sticky-first td:first-child,
.tbl-table--sticky-first th.tbl-table-stub {
  position: sticky;
  left: 0;
  z-index: 3;
  background: var(--tbl-pin-bg);
}
/* The header corner is pinned at the left and must sit above the scrolling thead so header cells
   disappear under it in lockstep with their data column. */
.tbl-table--sticky-first thead th.tbl-table-stub-header {
  position: sticky;
  left: 0;
  z-index: 4;
  background: var(--tbl-pin-bg);
}
/* The pinned cells are opaque so scrolling cells pass BEHIND them, but only where that can happen:
   mount.ts adds .tbl-table--fits when the table fits its scroll box (nothing can scroll), and the
   pinned column is then transparent like every other cell. Opaque is the default, so a table whose
   fit is not yet measured never shows scrolled text through the pin. Set through a custom property
   rather than a higher-specificity background rule so the hover and emphasis tints still win. */
.tbl-table--sticky-first { --tbl-pin-bg: var(--tbl-bg); }
.tbl-table--sticky-first.tbl-table--fits { --tbl-pin-bg: transparent; }

/* ---- Disable the sticky first column at phone widths ---- */
/* Below ~420px a pinned stub eats too much of the viewport, leaving the data columns cramped and
   illegible. Drop the horizontal pin (left:auto neutralizes the sticky constraint) so the whole
   table scrolls freely. */
@media (max-width: 419px) {
  .tbl-table--sticky-first td:first-child,
  .tbl-table--sticky-first th.tbl-table-stub,
  .tbl-table--sticky-first thead th.tbl-table-stub-header,
  .tbl-table--sticky-first .tbl-table-group-inner {
    left: auto;
  }
  /* Not pinned, so nothing passes behind: transparent even while the table overflows. */
  .tbl-table--sticky-first { --tbl-pin-bg: transparent; }
}

/* ---- Footnote definition list ---- */
/* Rendered after the table by mount.ts when the spec has footnotes. Small + muted, one line per
   footnote (a leading <sup> marker, then the text). */
.tbl-table-footnotes {
  margin-top: 8px;
  font-size: 11px;
  line-height: 1.4;
  color: var(--tbl-text-muted);
}

/* ---- Notes key (key) ---- */
/* First in a footnote block (render-html.ts fillNotesKeyHtml), one per table: a two-column grid,
   per entry its sample centred in a key column as wide as the widest sample (at least
   KEY_COLUMN_MIN), then its text in the list's type and ink, every text at one left edge. Rows are
   KEY_ROW_GAP apart and each sample is centred on its row. The PNG draws the same geometry
   (render-svg.ts renderKeyLinesSvg): a mark in body ink, a style's "123" in that style, a fill's
   swatch. */
.tbl-table-key {
  display: grid;
  grid-template-columns: minmax(${KEY_COLUMN_MIN}px, max-content) minmax(0, 1fr);
  column-gap: ${KEY_GAP}px;
  row-gap: ${KEY_ROW_GAP}px;
  align-items: center;
  line-height: ${KEY_LINE}px;
}
.tbl-table-key:not(:last-child) { margin-bottom: 8px; }
.tbl-table-key-sample { justify-self: center; color: var(--tbl-text-body); }
.tbl-table-key-sample.is-cell-italic { font-style: italic; }
.tbl-table-key-sample.is-cell-underline > .tbl-table-cell-underline {
  text-decoration-line: underline;
  text-decoration-style: solid;
  text-decoration-thickness: ${CELL_UNDERLINE.thickness}px;
  text-underline-offset: ${CELL_UNDERLINE.offset}px;
}
.tbl-table-key-swatch {
  display: inline-block;
  width: ${KEY_SWATCH}px;
  height: ${KEY_SWATCH}px;
  vertical-align: -${KEY_SWATCH_DROP}px;
}
${(Object.keys(CELL_FILLS) as Array<keyof typeof CELL_FILLS>).map((k) =>
  `.tbl-table-key-sample.is-cell-${k} > .tbl-table-key-swatch { background: ${CELL_FILLS[k].fill}; }`).join("\n")}

/* ---- Footnote superscript ---- */
.tbl-table sup {
  font-size: 0.7em;
  vertical-align: super;
  line-height: 0;
  color: var(--tbl-text-muted);
}
/* A marker linked to its note (mount.ts) looks as the plain marker did. */
.tbl-table sup > a {
  color: inherit;
  text-decoration: none;
}
.tbl-table sup > a:hover { text-decoration: underline; }
/* A body cell's footnote marker never breaks inside itself ("15, 18"): it moves to a new line whole
   with the cell's last word, as the layout wraps the PNG's lines and floors the column (layout.ts). */
.tbl-table tbody td > sup:not(.tbl-math) { white-space: nowrap; }

/* The <caption> naming each table, for assistive technology only: the title above prints it. It
   stays in flow, 1px tall with a -1px margin, so it takes no room: taken out of flow (absolute or
   fixed), it moved the first body row of a border-collapse table by half a pixel in Chromium. Its
   text wraps and contain: inline-size gives it no intrinsic width, so a long title cannot widen the
   table (a caption's min-content width is a floor on the table's). */
.tbl-visually-hidden {
  height: 1px;
  margin: 0 0 -1px;
  padding: 0;
  border: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  contain: inline-size;
}

/* ---- Inline math: sub/superscripts + stacked sub+super ---- */
/* Math scripts (from \( … \) markup) inherit the cell's text color — overriding the muted
   footnote <sup> styling above — and use a slightly smaller size. */
/* The footnote list renders math too and sits outside the <table>, so it gets the same rules. */
.tbl-table sup.tbl-math,
.tbl-table sub.tbl-math,
.tbl-table-footnotes sup.tbl-math,
.tbl-table-footnotes sub.tbl-math {
  font-size: 0.72em;
  line-height: 0;
  color: inherit;
}
.tbl-table sup.tbl-math, .tbl-table-footnotes sup.tbl-math { vertical-align: super; }
.tbl-table sub.tbl-math, .tbl-table-footnotes sub.tbl-math { vertical-align: sub; }
/* Stacked sub+super (e.g. \theta_1^K → θ with K above, 1 below): a tight inline column placed
   right after the base glyph, sized down like a script and left-aligned so digits/letters of
   different widths share a common left edge. */
.tbl-table .tbl-msubsup,
.tbl-table-footnotes .tbl-msubsup {
  display: inline-flex;
  flex-direction: column;
  /* Center the two-line stack on the text's midline so the super sits at cap height and the
     sub just below the baseline (rather than the whole stack dropping below it). */
  vertical-align: middle;
  line-height: 1;
  font-size: 0.72em;
  text-align: left;
}
`;

/** Self-contained chart CSS: the Style-Guide color tokens (generated) followed by the
 * font scale + chart-chrome rules. */
export const CHART_CSS: string = `${TOKENS_CSS}\n${RULES}`;
