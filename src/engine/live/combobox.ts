// The explorer controls' menus (a `controls` menu in the row or in the title, and each end of a range)
// as an editable combobox: the WAI-ARIA 1.2 combobox pattern with list autocomplete and manual
// selection. A text field (`role="combobox"`) shows the value; typing filters a listbox under it.
// Only a committed value reaches the card, so the view state, the PNG export and the URL plumbing see
// what a select gave them. Title selectors (`title_selectors`) keep title-select.ts buildInlineSelect.
import type { InlineSelectItem } from "./title-select.js";

const SVG_NS = "http://www.w3.org/2000/svg";

/** The dropdown indicator of every control menu: a chevron 1em square, stroked in `currentColor`, so
 *  it takes the size and colour of the control's text wherever it sits (the row, the title, the
 *  series picker's button, the Presets menu). Decorative: aria-hidden. */
export function chevronSvg(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "control-chevron");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M2.5 4.25 6 7.75 9.5 4.25");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.appendChild(path);
  return svg;
}

/** A combobox as built (buildComboBox). */
export interface ComboBox {
  /** The widget: `span.inline-select-wrap.combo`, holding the field's box and the listbox. */
  el: HTMLElement;
  /** The text field, `role="combobox"`. */
  input: HTMLInputElement;
  /** Show `id` as the value without committing it (onSelect is not called). */
  setActive(id: string): void;
  /** Replace the options, showing `activeId`. Closes the list unless the options are unchanged. */
  setItems(items: InlineSelectItem[], activeId: string): void;
  /** Close the list and stop listening; a later blur commits nothing. */
  destroy(): void;
}

let comboSeq = 0;

/**
 * An editable combobox over `items`, showing `initialActiveId`, named `label` for a screen reader.
 *
 * - A click on the field (or its chevron), ArrowDown, or Alt+ArrowDown opens the list. Focus selects
 *   the field's text, so typing replaces it.
 * - Typing filters the list to the options whose label holds the text, ignoring case (`20` keeps the
 *   years holding 20). No option is made active by typing.
 * - ArrowDown/ArrowUp move the active option (aria-activedescendant, which alone carries
 *   `aria-selected="true"`), wrapping, and put its label in the field. Alt+ArrowUp closes the list.
 * - Enter, or the focus leaving the field, commits by id: the option a click or the arrows chose
 *   (while the field still shows its label), else the value shown if the text was not touched, else
 *   the option whose label equals the text (ignoring case and outer spaces; the current one first,
 *   then the first in order), else the one option the text still matches; anything else reverts to
 *   the value before. Escape reverts and closes. Labels need not be unique: ids are.
 * - `onSelect` is called with the option's id only when a commit changes the value.
 * - `fit`: "widest" (the row) makes the field as wide as its widest option, so the row does not
 *   shift; "text" (the title) as wide as the text it shows, so running title text has no gap.
 */
export function buildComboBox(
  doc: Document,
  items: InlineSelectItem[],
  initialActiveId: string,
  onSelect: (id: string) => void,
  label: string,
  fit: "widest" | "text" = "widest",
): ComboBox {
  const listId = `tbl-combo-${++comboSeq}`;
  const wrap = doc.createElement("span");
  wrap.className = "inline-select-wrap combo";
  const box = doc.createElement("span");
  box.className = "inline-select combo-box";
  const field = doc.createElement("span");
  field.className = "combo-field";
  const input = doc.createElement("input");
  input.type = "text";
  input.className = "combo-input";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-controls", listId);
  input.setAttribute("aria-label", label);
  input.setAttribute("autocomplete", "off");
  input.spellcheck = false;
  // The field's width is the sizers' (below); left at its default `size` (20), the input's own
  // width would set the grid cell's.
  input.size = 1;
  // The sizers, hidden in the field's one grid cell (an input does not size to its text): every label
  // (fit "widest"), or the text shown (fit "text").
  const sizers = doc.createElement("span");
  sizers.className = "combo-sizers";
  sizers.setAttribute("aria-hidden", "true");
  field.append(input, sizers);
  const toggle = doc.createElement("button");
  toggle.type = "button";
  toggle.className = "combo-toggle";
  toggle.tabIndex = -1;
  toggle.setAttribute("aria-label", label);
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", listId);
  toggle.appendChild(chevronSvg(doc));
  box.append(field, toggle);
  const list = doc.createElement("ul");
  list.className = "inline-select-popover combo-list";
  list.id = listId;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", label);
  list.hidden = true;
  wrap.append(box, list);

  let options: Array<{ item: InlineSelectItem; li: HTMLLIElement }> = [];
  let committed = initialActiveId;
  let itemsKey = "";
  /** The option aria-activedescendant names, or null. */
  let current: (typeof options)[number] | null = null;
  /** The option a click or the arrows chose, committed by id while the field shows its label. */
  let picked: (typeof options)[number] | null = null;
  /** Whether the text was typed since the last commit (the list then shows only its matches). */
  let typed = false;
  let destroyed = false;
  /** A press is focusing the field: it opens the list, and its mouseup must not undo the selection
   *  focus made. Cleared by that mouseup, or on focusout where the mouseup never arrives (a press
   *  released outside the window), so a later keyboard focus does not open the list. */
  let pointerFocus = false;

  const labelOf = (id: string): string => options.find((o) => o.item.id === id)?.item.label ?? "";
  const isOpen = (): boolean => !list.hidden;
  const visible = () => options.filter((o) => !o.li.hidden);

  /** Put `text` in the field, and size a "text"-fit field to it. */
  function setText(text: string): void {
    input.value = text;
    fitText();
  }
  function fitText(): void {
    if (fit === "text") sizers.firstElementChild!.textContent = input.value;
  }
  function showValue(): void {
    picked = null;
    setText(labelOf(committed));
    if (doc.activeElement === input) input.select();
  }
  function markCommitted(): void {
    for (const { item, li } of options) li.classList.toggle("is-active", item.id === committed);
  }
  function setCurrent(o: (typeof options)[number] | null): void {
    if (current) {
      current.li.classList.remove("is-current");
      current.li.setAttribute("aria-selected", "false");
    }
    current = o;
    if (!o) {
      input.removeAttribute("aria-activedescendant");
      return;
    }
    o.li.classList.add("is-current");
    o.li.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", o.li.id);
    if (typeof o.li.scrollIntoView === "function") o.li.scrollIntoView({ block: "nearest" });
  }
  function filter(text: string): void {
    const q = text.trim().toLowerCase();
    for (const { item, li } of options) li.hidden = q !== "" && !item.label.toLowerCase().includes(q);
  }
  function setExpanded(on: boolean): void {
    list.hidden = !on;
    input.setAttribute("aria-expanded", String(on));
    toggle.setAttribute("aria-expanded", String(on));
  }
  /** Open the list (all options unless text was typed); `toCommitted` makes the value's option active. */
  function open(toCommitted: boolean): void {
    filter(typed ? input.value : "");
    const shown = visible();
    if (!shown.length) return close();
    setExpanded(true);
    setCurrent(toCommitted ? (shown.find((o) => o.item.id === committed) ?? shown[0]!) : null);
  }
  function close(): void {
    setCurrent(null);
    setExpanded(false);
  }
  /** The id typed `text` commits: the option it names exactly (the current one first, then the first
   *  in order), else the one option it matches; else null. */
  function resolve(text: string): string | null {
    const q = text.trim().toLowerCase();
    if (!q) return null;
    const exact = options.filter((o) => o.item.label.toLowerCase() === q);
    if (exact.length) return (exact.find((o) => o.item.id === committed) ?? exact[0]!).item.id;
    const matches = options.filter((o) => o.item.label.toLowerCase().includes(q));
    return matches.length === 1 ? matches[0]!.item.id : null;
  }
  function revert(): void {
    typed = false;
    close();
    showValue();
  }
  function commit(): void {
    const id =
      picked && input.value === picked.item.label ? picked.item.id : !typed ? committed : resolve(input.value);
    typed = false;
    close();
    if (id == null || id === committed) return showValue();
    committed = id;
    markCommitted();
    showValue();
    // Last: the pick may redraw the header and destroy this widget.
    onSelect(id);
  }
  function step(by: 1 | -1): void {
    const shown = visible();
    if (!shown.length) return;
    const at = current ? shown.indexOf(current) : -1;
    const next =
      at < 0
        ? (shown.find((o) => o.item.id === committed) ?? (by > 0 ? shown[0]! : shown[shown.length - 1]!))
        : shown[(at + by + shown.length) % shown.length]!;
    setCurrent(next);
    picked = next;
    setText(next.item.label);
  }

  function build(next: InlineSelectItem[]): void {
    itemsKey = JSON.stringify(next.map((i) => [i.id, i.label]));
    setCurrent(null);
    picked = null;
    list.replaceChildren();
    sizers.replaceChildren();
    options = next.map((item, i) => {
      const li = doc.createElement("li");
      li.id = `${listId}-${i}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", "false");
      li.dataset.id = item.id;
      li.textContent = item.label;
      const option = { item, li };
      li.addEventListener("click", () => {
        if (destroyed) return;
        picked = option;
        setText(item.label);
        commit();
        if (!destroyed && input.isConnected) input.focus();
      });
      list.appendChild(li);
      return option;
    });
    for (const text of fit === "text" ? [""] : new Set(next.map((i) => i.label))) {
      const s = doc.createElement("span");
      s.className = "combo-sizer";
      s.textContent = text;
      sizers.appendChild(s);
    }
    markCommitted();
  }
  build(items);
  showValue();

  input.addEventListener("input", () => {
    typed = true;
    picked = null;
    fitText();
    filter(input.value);
    setCurrent(null);
    if (visible().length) setExpanded(true);
    else close();
  });
  input.addEventListener("keydown", (e) => {
    // An input method's own Enter or Escape (composing a character) is not the field's.
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (e.altKey) return e.key === "ArrowDown" ? (isOpen() ? undefined : open(false)) : close();
      if (!isOpen()) return open(true);
      step(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape") {
      if (!isOpen() && !typed && input.value === labelOf(committed)) return;
      // Handled here: a card-level Escape (a picker panel, the legend's pins) goes no further.
      e.preventDefault();
      e.stopPropagation();
      revert();
    }
  });
  input.addEventListener("focus", () => {
    input.select();
    // A press opens the list as it focuses the field, not on its click: the commit of the field the
    // focus left can move this one (a title field is as wide as its text) before the press ends.
    if (pointerFocus && !isOpen()) open(false);
  });
  input.addEventListener("mousedown", () => {
    if (doc.activeElement === input) return;
    pointerFocus = true;
    // Wherever the press ends (the field may have moved from under it).
    doc.addEventListener(
      "mouseup",
      (e) => {
        if (pointerFocus && e.target === input) e.preventDefault();
        pointerFocus = false;
      },
      { capture: true, once: true },
    );
  });
  input.addEventListener("click", () => {
    if (!isOpen()) open(false);
  });
  // On focusout, after blur: a header listening in the capture phase has then seen where the focus
  // is going (card-shell.ts refreshChrome) before this commit can rebuild it.
  input.addEventListener("focusout", () => {
    pointerFocus = false;
    if (!destroyed) commit();
  });
  // A press on the chevron or the list keeps the focus in the field.
  toggle.addEventListener("mousedown", (e) => e.preventDefault());
  list.addEventListener("mousedown", (e) => e.preventDefault());
  toggle.addEventListener("click", () => {
    if (isOpen()) return close();
    input.focus();
    open(false);
  });
  // A press on the box's padding works as one on the field.
  box.addEventListener("click", (e) => {
    if (e.target === input || toggle.contains(e.target as Node)) return;
    input.focus();
    if (!isOpen()) open(false);
  });

  return {
    el: wrap,
    input,
    setActive: (id) => {
      committed = id;
      markCommitted();
      if (!typed) showValue();
    },
    setItems: (next, activeId) => {
      if (JSON.stringify(next.map((i) => [i.id, i.label])) !== itemsKey) {
        close();
        typed = false;
        build(next);
      }
      committed = activeId;
      markCommitted();
      if (!typed) showValue();
    },
    destroy: () => {
      destroyed = true;
      close();
    },
  };
}
