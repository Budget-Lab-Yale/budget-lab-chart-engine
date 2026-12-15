// The explorer `controls` (series picker, x range, menus) in a card's control row, and the menus
// placed in the title. A menu and each end of a range are an editable combobox (combobox.ts). The
// series picker is a button opening a panel of checkboxes.
import type { ChartSpec, MenuControl, RangeControl, SeriesControl } from "../../spec/types.js";
import type { ViewState } from "../../spec/view-state.js";
import {
  activeMenuId, defaultSeriesColors, resolveRange, resolveSeriesPicker, seriesPickColors, seriesPicks, titleMenus,
} from "../../spec/controls.js";
import { ownValue } from "../../spec/own-key.js";
import type { ControlRowCtx } from "./control-row.js";
import type { TitleMenu } from "./title-select.js";
import { buildComboBox, chevronSvg, type ComboBox } from "./combobox.js";

/** The spec's `placement: "title"` menus as the header's title draws them (TitleSelectorWiring.menus):
 *  per control id, its label, its options' labels, the option active under `state`, and `pick`,
 *  called with the control id and the option id picked. undefined when the spec has none. */
export function titleMenuWiring(
  spec: ChartSpec,
  state: ViewState,
  pick: (id: string, option: string) => void,
): Record<string, TitleMenu> | undefined {
  const menus = titleMenus(spec);
  if (!menus.length) return undefined;
  // Entries, so a control id `__proto__` is an ordinary key.
  return Object.fromEntries(
    menus.map((c): [string, TitleMenu] => [
      c.id,
      {
        label: c.label,
        items: c.options.map((o) => ({ id: o.id, label: o.label })),
        active: activeMenuId(c, state) ?? "",
        onSelect: (option) => pick(c.id, option),
      },
    ]),
  );
}

/** Draw the spec's `controls` into `row`, less the menus placed in the title; a pick calls
 *  `ctx.setState`. Each control is a `figure-control` group: its label, then its menu(s); a series
 *  picker is its button and panel. The range (a chart has at most one) is redrawn after a menu pick,
 *  since the menus' rows decide the years it offers, and the series picker after a menu or range
 *  pick, since the rows those leave decide the series it offers. Teardown closes every menu and the
 *  picker's panel. Returns that redraw, for a title menu's pick to call after setting the state. */
export function mountControlsUi(row: HTMLElement, ctx: ControlRowCtx): () => void {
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
    if (c.kind === "menu") {
      if (c.placement !== "title") row.appendChild(menuControl(c, ctx, setFromMenu, destroyers));
    } else if (c.kind === "range") {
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
  return () => {
    redrawRange?.();
    redrawSeries?.();
  };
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
  const items = c.options.map((o) => ({ id: o.id, label: o.label }));
  const menu = buildComboBox(ctx.doc, items, activeMenuId(c, ctx.state)!, (id) => set({ controls: { [c.id]: id } }), c.label);
  destroyers.push(menu.destroy);
  g.appendChild(menu.el);
  return g;
}

/** A range: a "From" and a "To" combobox over the years and bounds resolveRange gives (the same rule
 *  applyControls draws by, so they show the span drawn). To lists only the years from From on, and
 *  picking a From past To moves To to it. A redraw updates both in place, so the focus stays where it
 *  is (a From committed by Tab leaves the focus on To). Empty while the rows give no year. */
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
  let boxes: { from: ComboBox; to: ComboBox } | undefined;
  const destroy = (): void => {
    boxes?.from.destroy();
    boxes?.to.destroy();
    boxes = undefined;
  };
  const now = () => resolveRange(ctx.spec, ctx.rows, ctx.state);
  const pick = (next: [number, number]): void => {
    ctx.setState({ controls: { [c.id]: [String(next[0]), String(next[1])] } });
    draw();
  };
  const draw = (): void => {
    const range = now();
    if (!range) {
      destroy();
      menus.replaceChildren();
      return;
    }
    const { years, from, to } = range;
    const fromItems = years.map(item);
    const toItems = years.filter((y) => y >= from).map(item);
    if (boxes) {
      boxes.from.setItems(fromItems, String(from));
      boxes.to.setItems(toItems, String(to));
      return;
    }
    // The picks read the range as it is then, not as it was drawn.
    const fromBox = buildComboBox(ctx.doc, fromItems, String(from), (id) => {
      const f = Number(id);
      pick([f, Math.max(f, now()?.to ?? f)]);
    }, `${c.label} from`);
    const toBox = buildComboBox(ctx.doc, toItems, String(to), (id) => {
      pick([now()?.from ?? Number(id), Number(id)]);
    }, `${c.label} to`);
    boxes = { from: fromBox, to: toBox };
    menus.append(caption("From"), fromBox.el, caption("To"), toBox.el);
  };
  draw();
  return { el: g, redraw: () => draw(), destroy };
}

/** More series than this and the picker's panel opens with a text box that filters its list. */
const FILTER_FROM = 12;

let pickerSeq = 0;

/** A series picker: a button reading "<label>: <drawn> of <offered>" that opens a panel holding a
 *  toolbar (Select all, Clear, and a Presets menu when the control has presets), a filter box (more
 *  than FILTER_FROM series), and a checkbox per series offered (resolveSeriesPicker, the rule
 *  applyControls draws by). A box changes the picks and the colour map (seriesPickColors: a new pick
 *  takes the first free palette slot, or grey past the palette, and the others keep theirs); picks a
 *  menu or the range hides stay in the state, with their colours, and are drawn again when the rows
 *  offer them, unless the last box drawn is unchecked, which leaves no picks. With `max` series drawn,
 *  the unchecked boxes are disabled and a polite live region says so. Select all draws every series
 *  offered (the first `max`); Clear draws none. The Presets menu lists "Default" (`default` and its
 *  colours, as the card first drew them) and then each preset, which draws exactly those of its series
 *  offered (at most `max`) and is disabled when it names none; the item matching the picks is marked.
 *  Escape, a press outside, or the focus leaving the picker closes the panel. */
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
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", panelId);
  const btnText = doc.createElement("span");
  btnText.className = "figure-series-button-text";
  btn.append(btnText, caretEl(doc));

  const panel = doc.createElement("div");
  panel.className = "figure-series-panel";
  panel.id = panelId;
  panel.hidden = true;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", c.label);
  // Focusable, so a press on its padding or a label keeps the focus inside (see the focusout below).
  panel.tabIndex = -1;
  g.append(btn, panel);

  const max = c.max ?? Infinity;
  const label = (s: string): string => ownValue(ctx.spec.series_labels, s) ?? s;
  /** The picker as drawn now. */
  const now = () => resolveSeriesPicker(ctx.spec, ctx.rows, ctx.state);
  /** Draw `picks` (as given; the state's rule trims them), with their colours. `how`: a box (and
   *  Select all) keeps the picks the rows do not offer now (hidden by a menu or the range) after the
   *  ones drawn, with their colours, unless none is left drawn; a preset draws exactly its series;
   *  Reset ("Default") restores `default` and its colours; Clear leaves no picks. */
  const pickSeries = (picks: string[], how: "box" | "preset" | "reset" | "clear"): void => {
    const cur = now();
    if (!cur) return;
    if (how === "clear") {
      ctx.setState({ controls: { [c.id]: [] }, seriesColors: {} });
      sync();
      return;
    }
    const next = seriesPicks(c, cur.series, picks);
    const offered = new Set(cur.series);
    const raw = ownValue(ctx.state.controls ?? {}, c.id);
    const hidden =
      how === "box" && next.length && Array.isArray(raw)
        ? [...new Set(raw.filter((s): s is string => typeof s === "string" && !offered.has(s)))]
        : [];
    const prior = ctx.state.seriesColors ?? defaultSeriesColors(ctx.spec, c, cur.series);
    const hiddenColors = hidden.flatMap((s): Array<[string, string]> => {
      const v = ownValue(prior, s);
      return typeof v === "string" ? [[s, v]] : [];
    });
    const colors =
      how === "reset" ? defaultSeriesColors(ctx.spec, c, cur.series) : seriesPickColors(ctx.spec, cur.series, next, cur.colors);
    ctx.setState({
      controls: { [c.id]: how === "reset" ? [...c.default] : [...next, ...hidden] },
      // Entries, so a series named `__proto__` is an ordinary key.
      seriesColors: Object.fromEntries([...hiddenColors, ...Object.entries(colors)]),
    });
    sync();
  };

  const actionButton = (className: string, text: string, onClick: () => void): HTMLButtonElement => {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = className;
    b.textContent = text;
    b.addEventListener("click", onClick);
    return b;
  };

  let boxes: Array<{ series: string; box: HTMLInputElement; row: HTMLElement }> = [];
  let presetItems: Array<{ li: HTMLElement; series: string[] | null }> = [];
  let presetsMenu: { el: HTMLElement; close: (refocus: boolean) => void } | undefined;
  let cap: HTMLElement | undefined;
  let filter: HTMLInputElement | undefined;
  let offeredKey = "";

  /** Rebuild the panel's contents for the series offered now. */
  const build = (series: string[]): void => {
    presetsMenu?.close(false);
    panel.replaceChildren();
    offeredKey = JSON.stringify(series);
    const actions = doc.createElement("div");
    actions.className = "figure-series-actions";
    actions.append(
      actionButton("figure-series-all", "Select all", () => pickSeries(now()?.series.slice(0, max) ?? [], "box")),
      actionButton("figure-series-clear", "Clear", () => pickSeries([], "clear")),
    );
    presetsMenu = undefined;
    presetItems = [];
    if (c.presets?.length) {
      const offered = new Set(series);
      // "Default" (series: null) first, then each preset's series offered, at most `max`.
      const entries = [
        { label: "Default", series: null as string[] | null },
        ...c.presets.map((p) => ({ label: p.label, series: [...new Set(p.series.filter((s) => offered.has(s)))].slice(0, max) })),
      ];
      const menu = actionMenu(doc, "Presets", entries.map((e) => e.label), (i) => {
        const e = entries[i]!;
        if (!e.series) pickSeries([...c.default], "reset");
        else if (e.series.length) pickSeries(e.series, "preset");
      });
      menu.el.classList.add("figure-series-presets");
      presetsMenu = menu;
      presetItems = entries.map((e, i) => ({ li: menu.items[i]!, series: e.series }));
      actions.appendChild(menu.el);
    }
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
    // A polite live region: present throughout, its text set only while the picks are full, so a
    // screen reader announces the cap when it is reached.
    cap = doc.createElement("p");
    cap.className = "figure-series-cap";
    cap.setAttribute("role", "status");
    cap.setAttribute("aria-live", "polite");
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
        // The series kept in their order, then the new one.
        pickSeries([...cur.picks.filter((p) => want.has(p)), ...(box.checked && !cur.picks.includes(s) ? [s] : [])], "box");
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
      box.disabled = !box.checked && full;
    }
    if (cap) cap.textContent = full ? `Up to ${cur.max} series` : "";
    const key = JSON.stringify([...cur.picks].sort());
    const defaults = seriesPicks(c, cur.series, undefined);
    for (const { li, series } of presetItems) {
      const its = series ?? defaults;
      const active = its.length > 0 && JSON.stringify([...its].sort()) === key;
      li.setAttribute("aria-disabled", String(series != null && !series.length));
      li.setAttribute("aria-checked", String(active));
      li.classList.toggle("is-active", active);
    }
    btnText.textContent = `${c.label}: ${cur.picks.length} of ${cur.series.length}`;
  };

  const outside = (e: Event): void => {
    if (!g.contains(e.target as Node)) close(false);
  };
  const close = (refocus = true): void => {
    if (panel.hidden) return;
    presetsMenu?.close(false);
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
  g.addEventListener("focusout", (e) => {
    const to = (e as FocusEvent).relatedTarget as Node | null;
    if (!to || !g.contains(to)) close(false);
  });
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

/** The dropdown indicator of the series picker's button and the Presets menu: the control menus'
 *  chevron (combobox.ts chevronSvg). */
function caretEl(doc: Document): HTMLElement {
  const caret = doc.createElement("span");
  caret.className = "inline-select-caret control-caret";
  caret.setAttribute("aria-hidden", "true");
  caret.appendChild(chevronSvg(doc));
  return caret;
}

/** A menu of actions in the inline title selector's look (title-select.ts buildInlineSelect, whose
 *  classes it takes): a button reading `text` with a caret, opening a list of `labels`. Choosing an
 *  item (a click, Enter or Space) calls `onPick` with its index and closes the list; an item with
 *  `aria-disabled="true"` does nothing. ArrowUp/ArrowDown move between items, wrapping; Escape closes
 *  the list (and goes no further) and gives the focus back to the button. Unlike a selector, the
 *  button's text never changes. */
function actionMenu(
  doc: Document,
  text: string,
  labels: string[],
  onPick: (index: number) => void,
): { el: HTMLElement; items: HTMLElement[]; close: (refocus: boolean) => void } {
  const wrap = doc.createElement("span");
  wrap.className = "inline-select-wrap";
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = "inline-select";
  btn.setAttribute("aria-haspopup", "menu");
  btn.setAttribute("aria-expanded", "false");
  const textEl = doc.createElement("span");
  textEl.className = "inline-select-label";
  textEl.textContent = text;
  btn.append(textEl, caretEl(doc));
  const list = doc.createElement("ul");
  list.className = "inline-select-popover";
  list.setAttribute("role", "menu");
  list.setAttribute("aria-label", text);
  list.hidden = true;
  wrap.append(btn, list);

  const close = (refocus: boolean): void => {
    if (list.hidden) return;
    list.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (refocus) btn.focus();
  };
  const pick = (i: number): void => {
    if (items[i]!.getAttribute("aria-disabled") === "true") return;
    close(true);
    onPick(i);
  };
  const items = labels.map((l, i) => {
    const li = doc.createElement("li");
    li.setAttribute("role", "menuitemradio");
    li.tabIndex = -1;
    li.textContent = l;
    li.addEventListener("click", () => pick(i));
    list.appendChild(li);
    return li;
  });
  btn.addEventListener("click", () => {
    if (!list.hidden) return close(true);
    list.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    (items.find((li) => li.classList.contains("is-active")) ?? items[0])?.focus();
  });
  wrap.addEventListener("keydown", (e) => {
    if (list.hidden) return;
    const at = items.indexOf(doc.activeElement as HTMLLIElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const from = at >= 0 ? at : e.key === "ArrowDown" ? -1 : 0;
      items[(from + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if ((e.key === "Enter" || e.key === " ") && at >= 0) {
      e.preventDefault();
      pick(at);
    }
  });
  // A press or Tab elsewhere (in the panel or out of it) closes the list.
  wrap.addEventListener("focusout", (e) => {
    const to = (e as FocusEvent).relatedTarget as Node | null;
    if (!to || !wrap.contains(to)) close(false);
  });
  return { el: wrap, items, close };
}
