// The explorer `controls` (series picker, x range, menus) in a card's control row. A menu and each
// end of a range are the inline title selector's widget (title-select.ts buildInlineSelect), so they
// look and behave as it does. The series picker is a button opening a panel of checkboxes.
import type { MenuControl, RangeControl, SeriesControl } from "../../spec/types.js";
import type { ViewState } from "../../spec/view-state.js";
import { resolveRange, resolveSeriesPicker, seriesPickColors, seriesPicks } from "../../spec/controls.js";
import { ownValue } from "../../spec/own-key.js";
import type { ControlRowCtx } from "./control-row.js";
import { buildInlineSelect } from "./title-select.js";

/** Draw the spec's `controls` into `row`; a pick calls `ctx.setState`. Each control is a
 *  `figure-control` group: its label, then its menu(s); a series picker is its button and panel. The
 *  range (a chart has at most one) is redrawn after a menu pick, since the menus' rows decide the
 *  years it offers, and the series picker after a menu or range pick, since the rows those leave
 *  decide the series it offers. Teardown closes every menu and the picker's panel. */
export function mountControlsUi(row: HTMLElement, ctx: ControlRowCtx): void {
  const destroyers: Array<() => void> = [];
  let redrawRange: (() => void) | undefined;
  let redrawSeries: (() => void) | undefined;
  const setFromMenu = (patch: Partial<ViewState>): void => {
    ctx.setState(patch);
    redrawRange?.();
    redrawSeries?.();
  };
  const rangeCtx: ControlRowCtx = {
    ...ctx,
    setState: (patch) => {
      ctx.setState(patch);
      redrawSeries?.();
    },
  };
  for (const c of ctx.spec.controls ?? []) {
    if (c.kind === "menu") row.appendChild(menuControl(c, ctx, setFromMenu, destroyers));
    else if (c.kind === "range") {
      const range = rangeControl(c, rangeCtx);
      redrawRange = range.redraw;
      destroyers.push(range.destroy);
      row.appendChild(range.el);
    } else if (c.kind === "series") {
      const picker = seriesControl(c, ctx);
      redrawSeries = picker.redraw;
      destroyers.push(picker.destroy);
      row.appendChild(picker.el);
    }
  }
  ctx.onDispose(() => {
    redrawRange = undefined;
    redrawSeries = undefined;
    for (const d of destroyers.splice(0)) d();
  });
}

type SetState = (patch: Partial<ViewState>) => void;

/** A `figure-control` group headed by `label`. */
function group(ctx: ControlRowCtx, id: string, label: string): HTMLElement {
  const g = ctx.doc.createElement("div");
  g.className = "figure-control";
  g.dataset.control = id;
  g.setAttribute("role", "group");
  g.setAttribute("aria-label", label);
  const l = ctx.doc.createElement("span");
  l.className = "figure-control-label";
  l.textContent = label;
  g.appendChild(l);
  return g;
}

function menuControl(c: MenuControl, ctx: ControlRowCtx, set: SetState, destroyers: Array<() => void>): HTMLElement {
  const g = group(ctx, c.id, c.label);
  const ids = c.options.map((o) => o.id);
  const picked = Object.hasOwn(ctx.state.controls ?? {}, c.id) ? ctx.state.controls![c.id] : undefined;
  const active =
    typeof picked === "string" && ids.includes(picked)
      ? picked
      : c.default != null && ids.includes(c.default)
        ? c.default
        : ids[0]!;
  const items = c.options.map((o) => ({ id: o.id, label: o.label }));
  const menu = buildInlineSelect(ctx.doc, items, active, (id) => set({ controls: { [c.id]: id } }));
  destroyers.push(menu.destroy);
  g.appendChild(menu.el);
  return g;
}

/** A range: a "From" and a "To" menu over the years and bounds resolveRange gives (the same rule
 *  applyControls draws by, so the menus show the span drawn). To lists only the years from From on,
 *  and picking a From past To moves To to it. The menus are empty while the rows give no year. */
function rangeControl(c: RangeControl, ctx: ControlRowCtx): { el: HTMLElement; redraw: () => void; destroy: () => void } {
  const g = group(ctx, c.id, c.label);
  const menus = ctx.doc.createElement("span");
  menus.className = "figure-control-range";
  g.appendChild(menus);

  const item = (y: number) => ({ id: String(y), label: String(y) });
  const caption = (text: string): HTMLElement => {
    const s = ctx.doc.createElement("span");
    s.className = "figure-control-range-label";
    s.textContent = text;
    return s;
  };
  let destroyers: Array<() => void> = [];
  const destroy = (): void => {
    for (const d of destroyers) d();
    destroyers = [];
  };
  // `focus`: the menu whose button takes the focus once redrawn, as the widget gives it back to its
  // own button after a pick.
  const draw = (focus?: "from" | "to"): void => {
    destroy();
    const range = resolveRange(ctx.spec, ctx.rows, ctx.state);
    menus.replaceChildren();
    if (!range) return;
    const { years, from, to } = range;
    const pick = (next: [number, number], side: "from" | "to"): void => {
      ctx.setState({ controls: { [c.id]: [String(next[0]), String(next[1])] } });
      draw(side);
    };
    const fromMenu = buildInlineSelect(ctx.doc, years.map(item), String(from), (id) => {
      const f = Number(id);
      pick([f, Math.max(f, to)], "from");
    });
    const toMenu = buildInlineSelect(ctx.doc, years.filter((y) => y >= from).map(item), String(to), (id) => {
      pick([from, Number(id)], "to");
    });
    destroyers = [fromMenu.destroy, toMenu.destroy];
    menus.append(caption("From"), fromMenu.el, caption("To"), toMenu.el);
    if (focus) (focus === "from" ? fromMenu : toMenu).el.querySelector<HTMLElement>(".inline-select")?.focus();
  };
  draw();
  return { el: g, redraw: () => draw(), destroy };
}

/** More series than this and the picker's panel opens with a text box that filters its list. */
const FILTER_FROM = 12;

let pickerSeq = 0;

/** A series picker: a button reading "<label>: <drawn> of <offered>" that opens a panel holding the
 *  presets and a Reset button (to `default`), a filter box (more than FILTER_FROM series), and a
 *  checkbox per series offered (resolveSeriesPicker, the rule applyControls draws by). A box changes
 *  the picks and the colour map (seriesPickColors: a new pick takes the first free palette slot, and
 *  the others keep theirs). With `max` series drawn, the unchecked boxes are disabled; with one, its
 *  box is. A preset draws those of its series offered (at most `max`), and is disabled when it names
 *  none. Escape or a press outside closes the panel. */
function seriesControl(c: SeriesControl, ctx: ControlRowCtx): { el: HTMLElement; redraw: () => void; destroy: () => void } {
  const { doc } = ctx;
  const g = doc.createElement("div");
  g.className = "figure-control figure-control-series";
  g.dataset.control = c.id;
  g.setAttribute("role", "group");
  g.setAttribute("aria-label", c.label);

  const panelId = `figure-series-panel-${++pickerSeq}`;
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = "inline-select figure-series-button";
  btn.setAttribute("aria-haspopup", "true");
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", panelId);
  const btnText = doc.createElement("span");
  btnText.className = "figure-series-button-text";
  const caret = doc.createElement("span");
  caret.className = "inline-select-caret";
  caret.setAttribute("aria-hidden", "true");
  caret.textContent = "\u25BE";
  btn.append(btnText, caret);

  const panel = doc.createElement("div");
  panel.className = "figure-series-panel";
  panel.id = panelId;
  panel.hidden = true;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", c.label);
  g.append(btn, panel);

  const label = (s: string): string => ownValue(ctx.spec.series_labels, s) ?? s;
  /** The picker as drawn now. */
  const now = () => resolveSeriesPicker(ctx.spec, ctx.rows, ctx.state);
  /** Draw `picks` (as given; the state's rule trims them), with their colours. */
  const pickSeries = (picks: string[]): void => {
    const cur = now();
    if (!cur) return;
    const next = seriesPicks(c, cur.series, picks);
    ctx.setState({
      controls: { [c.id]: next },
      seriesColors: seriesPickColors(ctx.spec, cur.series, next, cur.colors),
    });
    sync();
  };

  let boxes: Array<{ series: string; box: HTMLInputElement; row: HTMLElement }> = [];
  let presetBtns: Array<{ b: HTMLButtonElement; series: string[] }> = [];
  let cap: HTMLElement | undefined;
  let filter: HTMLInputElement | undefined;
  let offeredKey = "";

  /** Rebuild the panel's contents for the series offered now. */
  const build = (series: string[]): void => {
    panel.replaceChildren();
    offeredKey = JSON.stringify(series);
    const actions = doc.createElement("div");
    actions.className = "figure-series-actions";
    presetBtns = (c.presets ?? []).map((p) => {
      const b = doc.createElement("button");
      b.type = "button";
      b.className = "figure-series-preset";
      b.textContent = p.label;
      const offered = new Set(series);
      const its = [...new Set(p.series.filter((s) => offered.has(s)))].slice(0, c.max ?? 8);
      b.addEventListener("click", () => {
        if (its.length) pickSeries(its);
      });
      actions.appendChild(b);
      return { b, series: its };
    });
    const reset = doc.createElement("button");
    reset.type = "button";
    reset.className = "figure-series-reset";
    reset.textContent = "Reset";
    reset.addEventListener("click", () => pickSeries([...c.default]));
    actions.appendChild(reset);
    panel.appendChild(actions);

    filter = undefined;
    if (series.length > FILTER_FROM) {
      filter = doc.createElement("input");
      filter.type = "search";
      filter.className = "figure-series-filter";
      filter.placeholder = "Filter";
      filter.setAttribute("aria-label", `Filter ${c.label.toLowerCase()}`);
      filter.addEventListener("input", applyFilter);
      panel.appendChild(filter);
    }
    cap = doc.createElement("p");
    cap.className = "figure-series-cap";
    cap.textContent = `Up to ${c.max ?? 8} series`;
    cap.hidden = true;
    panel.appendChild(cap);

    const list = doc.createElement("div");
    list.className = "figure-series-list";
    boxes = series.map((s) => {
      const row = doc.createElement("label");
      row.className = "figure-series-option";
      const box = doc.createElement("input");
      box.type = "checkbox";
      box.value = s;
      const text = doc.createElement("span");
      text.textContent = label(s);
      row.append(box, text);
      box.addEventListener("change", () => {
        const cur = now();
        if (!cur) return;
        const want = new Set(cur.picks);
        if (box.checked) want.add(s);
        else want.delete(s);
        // At least one series: the last box stays checked (it is disabled too; this is the guard).
        if (!want.size) {
          box.checked = true;
          return;
        }
        // The series kept in their order, then the new one.
        pickSeries([...cur.picks.filter((p) => want.has(p)), ...(box.checked && !cur.picks.includes(s) ? [s] : [])]);
      });
      list.appendChild(row);
      return { series: s, box, row };
    });
    panel.appendChild(list);
  };

  function applyFilter(): void {
    const q = (filter?.value ?? "").trim().toLowerCase();
    for (const { series, row } of boxes) row.hidden = q !== "" && !label(series).toLowerCase().includes(q);
  }

  /** Bring the button, boxes, cap and presets to the state; rebuild the list when the series
   *  offered changed. */
  const sync = (): void => {
    const cur = now();
    g.hidden = !cur;
    if (!cur) return;
    if (JSON.stringify(cur.series) !== offeredKey) {
      build(cur.series);
      applyFilter();
    }
    const on = new Set(cur.picks);
    const full = cur.picks.length >= cur.max;
    for (const { series, box } of boxes) {
      box.checked = on.has(series);
      box.disabled = box.checked ? cur.picks.length === 1 : full;
    }
    if (cap) cap.hidden = !full;
    const key = JSON.stringify([...cur.picks].sort());
    for (const { b, series } of presetBtns) {
      b.disabled = !series.length;
      b.setAttribute("aria-pressed", String(series.length > 0 && JSON.stringify([...series].sort()) === key));
    }
    btnText.textContent = `${c.label}: ${cur.picks.length} of ${cur.series.length}`;
  };

  const outside = (e: Event): void => {
    if (!g.contains(e.target as Node)) close(false);
  };
  const close = (refocus = true): void => {
    if (panel.hidden) return;
    panel.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    doc.removeEventListener("pointerdown", outside, true);
    if (refocus) btn.focus();
  };
  const open = (): void => {
    panel.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    doc.addEventListener("pointerdown", outside, true);
    (filter ?? boxes.find((b) => !b.box.disabled)?.box)?.focus();
  };
  btn.addEventListener("click", () => (panel.hidden ? open() : close()));
  g.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });

  sync();
  return { el: g, redraw: sync, destroy: () => close(false) };
}
