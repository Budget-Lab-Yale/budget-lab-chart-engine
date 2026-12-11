// `annotation_toggles`: checkbox groups that show or hide the `bands[]`, `xAxis[]` and `points[]`
// entries whose `toggle` names them. Pure and DOM-free; must not import src/engine/*
// (module-graph rule).
import type { ChartSpec } from "./types";
import type { ViewState } from "./view-state";
import { ownValue } from "./own-key";

/** The lists whose entries the chart draws, with the path an error names each by: as
 *  resolveAnnotations (spec/annotations.ts) picks them, so a legacy `xAxisPolicy` list that an
 *  `annotations` list overrides is not among them. */
function drawnLists(spec: ChartSpec): Array<{ path: string; list: ReadonlyArray<{ toggle?: string }> | undefined }> {
  const a = spec.annotations;
  return [
    a?.xAxis ? { path: "annotations.xAxis", list: a.xAxis } : { path: "xAxisPolicy.markers", list: spec.xAxisPolicy?.markers },
    a?.bands ? { path: "annotations.bands", list: a.bands } : { path: "xAxisPolicy.bands", list: spec.xAxisPolicy?.bands },
    { path: "annotations.points", list: a?.points },
  ];
}

/** Cross-field rules for `annotation_toggles` and each annotation's `toggle`, run by validateSpec
 *  after the schema check. Every error, in order; none when the spec passes. */
export function validateAnnotationToggles(spec: ChartSpec): string[] {
  const errors: string[] = [];
  const groups = spec.annotation_toggles;
  const lists = drawnLists(spec);
  const ids = (groups ?? []).map((g) => g.id);

  if (groups) {
    groups.forEach((g, i) => {
      const first = ids.indexOf(g.id);
      if (first !== i) {
        errors.push(`annotation_toggles[${i}].id ${JSON.stringify(g.id)} repeats annotation_toggles[${first}].id — each group needs its own id`);
      }
    });
  }

  const have = ids.length
    ? ` (have: ${[...new Set(ids)].map((id) => JSON.stringify(id)).join(", ")})`
    : " — add one to annotation_toggles";
  const named = new Set<string>();
  for (const { path, list } of lists) {
    list?.forEach((entry, i) => {
      if (entry.toggle == null) return;
      named.add(entry.toggle);
      if (!ids.includes(entry.toggle)) {
        errors.push(`${path}[${i}].toggle ${JSON.stringify(entry.toggle)} names no annotation_toggles group${have}`);
      }
    });
  }

  if (groups) {
    if (!lists.some(({ list }) => list?.length)) {
      errors.push("annotation_toggles needs annotations to show or hide — this chart has no bands, xAxis or points entries");
    } else {
      groups.forEach((g, i) => {
        if (ids.indexOf(g.id) === i && !named.has(g.id)) {
          errors.push(`annotation_toggles[${i}] ${JSON.stringify(g.id)} is named by no bands, xAxis or points entry — tag one with toggle: ${g.id}, or remove the group`);
        }
      });
    }
  }
  return errors;
}

/** The spec drawn under `state.toggles`: every `bands`, `xAxis` and `points` entry (and legacy
 *  `xAxisPolicy.markers` / `.bands` entry) whose `toggle` names an unchecked group is removed, and
 *  each checked group's `note` is added to `note` as a sentence after its text, in group order. A
 *  group absent from `state.toggles` takes its `default` (true when unset); an entry whose `toggle`
 *  names no group is kept. The legacy lists are filtered as well as `annotations`, so whichever one
 *  resolveAnnotations (spec/annotations.ts) draws, it draws filtered. Reads `state.toggles` only.
 *  Returns `spec` itself when nothing changes. */
export function applyToggles(spec: ChartSpec, state: ViewState): ChartSpec {
  const groups = spec.annotation_toggles;
  if (!groups?.length) return spec;
  // ownValue: an id such as "constructor" or "__proto__" must not read an Object.prototype member.
  const checked = new Map(groups.map((g) => [g.id, ownValue(state.toggles, g.id) ?? g.default ?? true]));
  const hidden = (e: { toggle?: string }): boolean => e.toggle != null && checked.get(e.toggle) === false;
  /** `list` less its hidden entries, or `list` itself when none is hidden. */
  const keep = <T extends { toggle?: string }>(list: T[] | undefined): T[] | undefined =>
    list?.some(hidden) ? list.filter((e) => !hidden(e)) : list;

  let out = spec;
  const a = spec.annotations;
  if (a) {
    const xAxis = keep(a.xAxis);
    const bands = keep(a.bands);
    const points = keep(a.points);
    if (xAxis !== a.xAxis || bands !== a.bands || points !== a.points) {
      out = { ...out, annotations: { ...a, ...(xAxis && { xAxis }), ...(bands && { bands }), ...(points && { points }) } };
    }
  }
  const p = spec.xAxisPolicy;
  if (p) {
    const markers = keep(p.markers);
    const bands = keep(p.bands);
    if (markers !== p.markers || bands !== p.bands) {
      out = { ...out, xAxisPolicy: { ...p, ...(markers && { markers }), ...(bands && { bands }) } };
    }
  }
  const sentences = groups.filter((g) => checked.get(g.id) && g.note).map((g) => g.note!.trim()).filter(Boolean);
  if (sentences.length) {
    const own = spec.note?.trim();
    out = { ...out, note: [...(own ? [own] : []), ...sentences].join(" ") };
  }
  return out;
}
