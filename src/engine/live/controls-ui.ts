// The explorer `controls` (series picker, x range, menus) in a card's control row. A menu and each
// end of a range are the inline title selector's widget (title-select.ts buildInlineSelect), so they
// look and behave as it does.
import type { MenuControl, RangeControl } from "../../spec/types.js";
import type { ViewState } from "../../spec/view-state.js";
import { resolveRange } from "../../spec/controls.js";
import type { ControlRowCtx } from "./control-row.js";
import { buildInlineSelect } from "./title-select.js";

/** Draw the spec's `controls` into `row`; a pick calls `ctx.setState`. Each control is a
 *  `figure-control` group: its label, then its menu(s). `series` controls are not drawn here. The
 *  range (a chart has at most one) is redrawn after a menu pick, since the menus' rows decide the
 *  years it offers. Teardown closes every menu. */
export function mountControlsUi(row: HTMLElement, ctx: ControlRowCtx): void {
  const destroyers: Array<() => void> = [];
  let redrawRange: (() => void) | undefined;
  const setFromMenu = (patch: Partial<ViewState>): void => {
    ctx.setState(patch);
    redrawRange?.();
  };
  for (const c of ctx.spec.controls ?? []) {
    if (c.kind === "menu") row.appendChild(menuControl(c, ctx, setFromMenu, destroyers));
    else if (c.kind === "range") {
      const range = rangeControl(c, ctx);
      redrawRange = range.redraw;
      destroyers.push(range.destroy);
      row.appendChild(range.el);
    }
  }
  ctx.onDispose(() => {
    redrawRange = undefined;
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
