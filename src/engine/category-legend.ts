// `category_legend: true`: the key a category row and the bars of its category share. The row sits in
// the legend's annotation dimension (its key on `data-annotation`), and each bar of a keyed category
// carries the same key through the mark builder's tagging entry, so hovering or pinning the row
// lights up exactly those bars. Kept apart from legend-items.ts so the bar and waterfall builders can
// import it without pulling the legend module into the marks' module graph.
import type { ChartSpec } from "../spec/types";
import { ownValue } from "../spec/own-key";
import { categoryText } from "../spec/section-key";
import { resolveColor } from "./palette";

/** The legend key of a `category_legend` row, and the `data-annotation` the bars it names carry.
 *  Distinct from every annotation key (`__annotation:` prefix) and lives in its own dimension from
 *  the series keys, so no series name can collide with it. */
export function categoryLegendKey(category: string): string {
  return `category:${category}`;
}

/** The category a bar of `category` (an `_xc`, possibly a section key) is keyed under, or
 *  undefined when `category_colors` gives it no colour. */
function keyedCategory(spec: ChartSpec, category: string | undefined): string | undefined {
  if (category == null) return undefined;
  const name = categoryText(category);
  return resolveColor(ownValue(spec.category_colors, name)) != null ? name : undefined;
}

/** The `annotationOrder` a bar builder's rect tagging entry spreads in, given each rect's category
 *  in the order Plot emits the rects. Empty (so the entry, and the render, are unchanged) unless the
 *  spec sets `category_legend: true` with `category_colors`. A rect of a category with no colour
 *  holds an undefined slot and carries no key. */
export function categoryLegendTagging(
  spec: ChartSpec,
  rectCategories: ReadonlyArray<string | undefined>,
): { annotationOrder?: Array<string | undefined> } {
  if (spec.category_legend !== true || !spec.category_colors) return {};
  return {
    annotationOrder: rectCategories.map((c) => {
      const name = keyedCategory(spec, c);
      return name == null ? undefined : categoryLegendKey(name);
    }),
  };
}
