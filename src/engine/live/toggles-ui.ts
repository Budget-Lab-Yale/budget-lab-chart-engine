// The `annotation_toggles` checkboxes in a card's control row: one per group, in group order, each a
// `<button role="checkbox">` (keyboard operable as a button is: Tab to it, Space or Enter flips it)
// whose text is the group's `label`. Screen only: the PNG export draws no checkboxes, only the
// annotations and note sentences they leave (applyToggles, under the state handed to it).
import type { ControlRowCtx } from "./control-row.js";
import { ownValue } from "../../spec/own-key.js";

/** Draw the spec's `annotation_toggles` into `row`; a change calls `ctx.setState`. */
export function mountTogglesUi(row: HTMLElement, ctx: ControlRowCtx): void {
  const groups = ctx.spec.annotation_toggles;
  if (!groups?.length) return;
  const { doc } = ctx;
  const wrap = doc.createElement("div");
  wrap.className = "tbl-toggles";
  const isChecked = (id: string, fallback: boolean | undefined): boolean =>
    ownValue(ctx.state.toggles, id) ?? fallback ?? true;
  for (const g of groups) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "tbl-toggle";
    btn.setAttribute("role", "checkbox");
    btn.dataset.toggle = g.id;
    btn.setAttribute("aria-checked", String(isChecked(g.id, g.default)));
    const mark = doc.createElement("span");
    mark.className = "tbl-toggle-box";
    mark.setAttribute("aria-hidden", "true");
    const label = doc.createElement("span");
    label.className = "tbl-toggle-label";
    label.textContent = g.label;
    btn.append(mark, label);
    btn.addEventListener("click", () => {
      ctx.setState({ toggles: { [g.id]: !isChecked(g.id, g.default) } });
      // From the state, so a torn-down mount (whose setState is a no-op) leaves the box as drawn.
      btn.setAttribute("aria-checked", String(isChecked(g.id, g.default)));
    });
    wrap.appendChild(btn);
  }
  row.appendChild(wrap);
}
