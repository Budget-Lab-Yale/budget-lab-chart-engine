// @vitest-environment jsdom
import { afterAll, beforeAll, expect, it } from 'vitest';
import { renderFigure } from '../src/engine/index';
import { renderPane } from '../src/engine/pane';
import { buildExportSvg } from '../src/embed/export-png';
import type { ChartSpec } from '../src/spec/types';
import type { TidyRow } from '../src/data/index';
import { textBox } from './helpers/callout-geometry';

const realGetContext = HTMLCanvasElement.prototype.getContext;
beforeAll(() => { HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']; });
afterAll(() => { HTMLCanvasElement.prototype.getContext = realGetContext; });

const rows = ['P', 'Q'].flatMap((p) => ['North', 'South', 'East', 'West'].map((c) => ({ p, c, v: '12' }))) as unknown as TidyRow[];
const held = Array.from({ length: 6 }, (_, i) => ({ x: 20 + i * 0.1, label: `Label ${i}`, labelDx: 0 }));
const make = (markers: unknown[]): ChartSpec => ({
  chartType: 'bar', title: 't', orientation: 'horizontal', xAxisType: 'categorical', data: 'd.csv',
  columns: { x: 'c', value: 'v', facet: 'p' }, small_multiples: { mode: 'shared' },
  yAxisPolicy: { min: 0, max: 40 }, annotations: { xAxis: markers },
}) as unknown as ChartSpec;
// Plot generates stylesheet/clip IDs afresh; no geometry or marker identity is normalized.
const stable = (svg: Element): string => svg.outerHTML.replace(/plot-clip-\d+|plot-[0-9a-f]+/g, 'plot-id');
const page = (s: ChartSpec, heightFromModel = false) => renderFigure(s, rows, { gridWidth: 728, height: 120, heightFromModel, document });

it('an undrawn automatic marker cannot cap the six authored labels at a fixed height', () => {
  const before = page(make(held));
  const after = page(make([...held, { x: 'absent', label: 'Undrawn' }]));
  expect(before.panes).toHaveLength(2);
  for (const [i, p] of before.panes.entries()) {
    expect(p.svg!.getAttribute('data-margin-top')).toBe('72');
    const label = [...p.svg!.querySelectorAll('text')].find((t) => t.textContent === 'Label 0');
    expect(label).toBeTruthy();
    expect(textBox(label!).y0).toBeCloseTo(1.5, 5);
    expect(stable(after.panes[i]!.svg!)).toBe(stable(p.svg!));
  }
});

for (const [name, extra] of [
  ['nonnumeric', { x: 'absent', label: 'Undrawn' }],
  ['nonfinite', { x: 'Infinity', label: 'Undrawn' }],
  ['another facet', { x: 20, label: 'Undrawn', facet: 'R' }],
] as const) {
  for (const automatic of [false, true]) {
    it(`${name}: adding an undrawn marker preserves page/export bytes (${automatic ? 'shared' : 'authored'} stack)`, () => {
      const markers = automatic ? [...held, { x: 35, label: 'Drawn' }] : held;
      const before = make(markers);
      const after = make([...markers, extra]);
      for (const natural of [false, true]) {
        const a = page(before, natural);
        const b = page(after, natural);
        expect(b.panes.map((p) => stable(p.svg!))).toEqual(a.panes.map((p) => stable(p.svg!)));
      }
      for (const options of [undefined, { frame: { width: 728, height: 360, fitRows: true } }]) {
        expect(stable(buildExportSvg(after, rows, options))).toBe(stable(buildExportSvg(before, rows, options)));
      }
      for (const paneFacetValue of ['P', 'Q']) {
        const opts = { width: 354, height: 120, pane: true, paneFacetValue, document };
        const local = rows.filter((r) => r.p === paneFacetValue);
        const a = renderPane(before, local, opts);
        const b = renderPane(after, local, opts);
        expect(b.markerRoom).toEqual(a.markerRoom);
      }
    });
  }
}

it('a block-scoped marker with no rows cannot activate the fixed-height cap', () => {
  // Grouped horizontal bars use fy rows; an absent internal block has no line or label.
  const groupedRows = rows.flatMap((r) => [{ ...r, s: 'A' }, { ...r, s: 'B' }]) as TidyRow[];
  const before = { ...make(held), columns: { x: 'c', value: 'v', facet: 'p', series: 's' } };
  const after = { ...before, annotations: { xAxis: [...held, { x: 20, label: 'Undrawn', _block: 'absent' }] } } as unknown as ChartSpec;
  const opts = { gridWidth: 728, height: 120, document };
  expect(renderFigure(after, groupedRows, opts).panes.map((p) => stable(p.svg!))).toEqual(renderFigure(before, groupedRows, opts).panes.map((p) => stable(p.svg!)));
  expect(stable(buildExportSvg(after, groupedRows))).toBe(stable(buildExportSvg(before, groupedRows)));
});

for (const [name, marker] of [
  ['empty label', { x: 20, label: '' }],
  ['legend-only label', { x: 20, label: 'Legend key', legend: true }],
] as const) {
  it(`${name}: removing an offset cannot make an undrawn label activate the cap`, () => {
    // Keep the drawn rule (and legend key) in both controls. Only label eligibility changes.
    const before = make([...held, { ...marker, labelDx: 0 }]);
    const after = make([...held, marker]);
    expect(page(after).panes.map((p) => stable(p.svg!))).toEqual(page(before).panes.map((p) => stable(p.svg!)));
    expect(stable(buildExportSvg(after, rows))).toBe(stable(buildExportSvg(before, rows)));
    const opts = { width: 354, height: 120, pane: true, paneFacetValue: 'P', document };
    const local = rows.filter((r) => r.p === 'P');
    expect(renderPane(after, local, opts).markerRoom).toEqual(renderPane(make(held), local, opts).markerRoom);
  });
}

for (const x of [-900, 900]) {
  it(`a marker outside a pinned numeric x axis (${x}) leaves drawn labels byte-identical`, () => {
    const numericRows = rows.map((r, i) => ({ ...r, c: String(i % 4) })) as TidyRow[];
    const before = { ...make([{ x: 1, label: 'Drawn' }]), orientation: 'vertical', xAxisType: 'numeric', chartType: 'line', xAxisPolicy: { min: 0, max: 3 } } as ChartSpec;
    const after = { ...before, annotations: { xAxis: [...before.annotations!.xAxis!, { x, label: 'Undrawn' }] } };
    const opts = { gridWidth: 728, height: 120, document };
    expect(renderFigure(after, numericRows, opts).panes.map((p) => stable(p.svg!))).toEqual(renderFigure(before, numericRows, opts).panes.map((p) => stable(p.svg!)));
    expect(stable(buildExportSvg(after, numericRows))).toBe(stable(buildExportSvg(before, numericRows)));
  });
}
