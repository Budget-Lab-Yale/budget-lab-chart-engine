// The explorer `controls` (series picker, x range, menus) in a card's control row. A menu and each
// end of a range are the inline title selector's widget (title-select.ts buildInlineSelect), so they
// look and behave as it does.
import type { MenuControl, RangeControl } from "../../spec/types.js";
import { rangeYears } from "../../spec/controls.js";
import type { ControlRowCtx } from "./control-row.js";
import { buildInlineSelect } from "./title-select.js";

/** Draw the spec's `controls` into `row`; a pick calls `ctx.setState`. Each control is a
 *  `figure-control` group: its label, then its menu(s). `series` controls are not drawn here. */
export function mountControlsUi(row: HTMLElement, ctx: ControlRowCtx): void {
  for (const c of ctx.spec.controls ?? []) {
    if (c.kind === "menu") row.appendChild(menuControl(c, ctx));
    else if (c.kind === "range") {
      const el = rangeControl(c, ctx);
      if (el) row.appendChild(el);
    }
  }
}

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

function menuControl(c: MenuControl, ctx: ControlRowCtx): HTMLElement {
  const g = group(ctx, c.id, c.label);
  const ids = c.options.map((o) => o.id);
  const picked = ctx.state.controls?.[c.id];
  const active =
    typeof picked === "string" && ids.includes(picked)
      ? picked
      : c.default != null && ids.includes(c.default)
        ? c.default
        : ids[0]!;
  const items = c.options.map((o) => ({ id: o.id, label: o.label }));
  g.appendChild(buildInlineSelect(ctx.doc, items, active, (id) => ctx.setState({ controls: { [c.id]: id } })).el);
  return g;
}

/** A range: a "From" and a "To" menu over the x years of the host's rows. To lists only the years
 *  from From on, and picking a From past To moves To to it. Null when the rows have no x year. */
function rangeControl(c: RangeControl, ctx: ControlRowCtx): HTMLElement | null {
  const years = rangeYears(ctx.spec, ctx.rows);
  if (!years.length) return null;
  const g = group(ctx, c.id, c.label);
  const menus = ctx.doc.createElement("span");
  menus.className = "figure-control-range";
  g.appendChild(menus);

  const initial = ctx.state.controls?.[c.id] ?? c.default;
  const bound = (v: unknown, fallback: number): number => {
    const n = Number(v);
    return years.includes(n) ? n : fallback;
  };
  let from = years[0]!;
  let to = years[years.length - 1]!;
  if (Array.isArray(initial) && initial.length === 2) {
    from = bound(initial[0], from);
    to = bound(initial[1], to);
    if (to < from) [from, to] = [to, from];
  }

  const item = (y: number) => ({ id: String(y), label: String(y) });
  const caption = (text: string): HTMLElement => {
    const s = ctx.doc.createElement("span");
    s.className = "figure-control-range-label";
    s.textContent = text;
    return s;
  };
  let destroyers: Array<() => void> = [];
  // `focus`: the menu ("from" or "to") whose button takes the focus once redrawn, as the widget gives
  // it back to its own button after a pick.
  const draw = (focus?: "from" | "to"): void => {
    for (const d of destroyers) d();
    menus.replaceChildren();
    const fromMenu = buildInlineSelect(ctx.doc, years.map(item), String(from), (id) => {
      from = Number(id);
      if (to < from) to = from;
      commit("from");
    });
    const toMenu = buildInlineSelect(ctx.doc, years.filter((y) => y >= from).map(item), String(to), (id) => {
      to = Number(id);
      commit("to");
    });
    destroyers = [fromMenu.destroy, toMenu.destroy];
    menus.append(caption("From"), fromMenu.el, caption("To"), toMenu.el);
    if (focus) (focus === "from" ? fromMenu : toMenu).el.querySelector<HTMLElement>(".inline-select")?.focus();
  };
  // Redrawn after the state is set: the To menu's years follow From.
  const commit = (focus: "from" | "to"): void => {
    ctx.setState({ controls: { [c.id]: [String(from), String(to)] } });
    draw(focus);
  };
  draw();
  return g;
}
