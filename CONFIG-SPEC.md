# Figure config specification

The authoritative list of fields the engine accepts in a figure config. This page mirrors the
contract in `src/spec/` (`types.ts` + `schema.ts`); the schema is strict
(`additionalProperties: false` at every level), so an unknown or mistyped field **fails
validation** rather than being silently ignored. Defaults are applied implicitly — **only declare
what differs**.

Two figure types, one file each:

- **`chart.yaml`** — a `ChartSpec`: line, area, bar, stacked-bar, scatter, dot-plot, waterfall,
  histogram, dumbbell, timeline, and treemap charts, and state maps.
- **`table.yaml`** — a `TableSpec`: a formatted, interactive data table.

Validate with `tbl-chart validate <file>` (schema + data cross-reference). Consuming repos
(e.g. budget-lab-charts) add their own collection-level config — `article.yaml` / `tracker.yaml`,
figure-number maps, catalog — which is **not** part of the engine and is documented there.

---

## `chart.yaml`

### Required

| field | type | notes |
|---|---|---|
| `chartType` | enum | `line` \| `area` \| `bar` \| `stacked` \| `scatter` \| `dotplot` \| `waterfall` \| `histogram` \| `dumbbell` \| `timeline` \| `treemap` \| `statemap`. |
| `title` | string | Card title above the chart. Rendered verbatim. |
| `xAxisType` | enum | `numeric` \| `temporal` \| `quarterly` \| `categorical`. Not required on `chartType: statemap`. Determines how the x column is parsed (see [CSV format](#csv-format)). A `temporal` or `quarterly` axis picks its tick spacing from the span of the data, then steps it up — quarterly, half-yearly, then 1, 2, 5, 10, 20, 50, 100 years and so on — while adjacent labels would overlap at the width the chart is drawn, down to a single tick, so a narrow pane or a phone-width card thins its ticks rather than overprinting them. In small multiples every pane fits its ticks to the narrowest pane's width, so panes over the same range draw the same ticks whatever their `pane_widths`. A `numeric` axis' last tick label, when it would run past the chart's right edge centred on its tick, ends at that edge instead. A `categorical` axis whose categories are all years, a bare `YYYY` or `FY` and a year (`FY2025`), never tilts its labels: once the widest label plus 4px no longer fits the distance between adjacent categories as drawn (a bar's band step; a categorical line's points, which span the axis, sit further apart), they stay flat and every k-th label is shown, counting from the first, with k the smallest step at which the shown labels clear by 4px; the last label is shown too, in place of the one before it, unless only the first would be left beside it. The same on screen and in the PNG export. A line break in a category (a quoted CSV cell that spans lines) breaks its label there, on every chart type that labels its categories along the x-axis: each line is drawn below the axis, which makes room for it. Where labels are too wide for the distance between categories and wrap, a label whose own lines still fit keeps them and any other is split in two afresh; where they tilt, a label keeps its lines, except that one whose lines would run into the next label's is drawn on one line, with a space for each break, if that line fits below the axis and inside the chart's sides. The room below a tilted axis stops at 120px, so a longer label runs past it. On a horizontal chart the lines stand beside the row. |
| `data` | string \| object | Usually just `data.csv` (see [Data](#data)). |

> There is **no `eyebrow`** field — the figure number is a property of the article a chart is
> embedded in, supplied at embed time (`--eyebrow`), not a spec field.

Axis constraints: `bar` and `stacked` require `xAxisType: categorical`, in both orientations — bars
sit on a band scale, and on a numeric axis that band domain is the numeric domain's two **endpoints**,
so only a chart whose entire x set is those two values (i.e. exactly two rows) draws every bar and
every other shape silently loses the rows in between; a horizontal one draws no bars at all, and a
date axis draws every bar but doubles the x-axis and paints a warning glyph into the figure. All of
it is a validation error rather than a misdraw, including the two-row case that would render
correctly — see [the note below](#why-bar-and-stacked-refuse-a-continuous-axis). For values over
years, ages or percentiles, declare the x values as categories and use `x_order` to fix their order,
or use `chartType: line`. `scatter` requires `xAxisType: numeric`; `dotplot` requires
`xAxisType: categorical`; `histogram` requires `xAxisType: numeric` or `xAxisType: temporal` (a
histogram bins a continuous axis — it has no categorical or quarterly form); `dumbbell` requires
`xAxisType: categorical` (the categorical axis; `orientation` flips it — there is no `yAxisType`);
`waterfall` requires `xAxisType: categorical` **and** is vertical only — `orientation: horizontal`
is a validation error there (the running cumulative reads down the value axis); `timeline` requires
`xAxisType: temporal` and has no value axis — see [Timeline options](#timeline-options); `treemap`
requires `xAxisType: categorical` and has no axes at all — see [Treemap options](#treemap-options);
`statemap` has no axes and needs no `xAxisType` — see [State map](#state-map-charttype-statemap).
[`overlays`](#overlay-lines) additionally requires a non-categorical x-axis and a **vertical**
chart, which together leave it unavailable on `bar` and `stacked`; a `timeline`, a `treemap` or a
`statemap` rejects it outright.

### Column mapping

`columns:` maps your CSV column names onto the engine's roles. The whole block is optional; absent,
it defaults to `x: time`, `value: value`, `series: series` (a timeline has no value role, and its
`label` defaults to `label`).

| field | type | notes |
|---|---|---|
| `columns.x` | string | Column holding the x value. Default `"time"`. On a treemap, the tile's name, shown as written. |
| `columns.category` | string | A synonym for `columns.x`, named for the dumbbell's categorical axis but read on every chart type except `timeline` and `treemap`, which reject it (a `statemap` rejects `columns` altogether). Wins when both are set. |
| `columns.value` | string | Column holding the numeric y value. Default `"value"`. On a treemap, the tile's size: a number ≥ 0 in every row. |
| `columns.series` | string | Column identifying series. **Omit for a single-series chart.** Default `"series"` if present. On a treemap, the tile's group (optional, one level). |
| `columns.facet` | string | Column whose distinct values split small-multiples panes. On a horizontal `bar` or `stacked` chart it makes [horizontal panes](#horizontal-panes), with or without `small_multiples`. Rejected on a horizontal `dumbbell`, which has no panes: group its rows with `columns.section` instead (see [Small multiples](#small-multiples)). |
| `columns.kind` | string | **Waterfall steps.** Column naming each row's step kind: `delta`, `total`, `skip` or `branch`; any other value is a validation error. An empty cell, or no `kind` column, is a `delta`. A **`delta`** draws a bar from the running total by its value and moves the running total. A **`total`** with a value rebases the running total to that value and draws a bar from zero to it; a `total` with a blank value draws a bar from zero to the running total and leaves it unchanged. A **`skip`** draws no bar, holds its category slot, and leaves the running total unchanged. A **`branch`** draws a bar from the running total by its value, like a delta, but does **not** move the running total: the next step builds from the same total, and the connector leaves the branch at the running total. An unfilled outlined box from zero to the branch's level is drawn over its slot. `test/waterfall-branch.test.ts` and `test/scales.test.ts` gate each kind. |
| `columns.shape` | string | Point charts only: column driving the marker **shape** (a second encoding channel, independent of color). |
| `columns.point_label` | string | **`scatter` only** (validation rejects it on every other chart type): column naming each OBSERVATION — a year, a state, a firm. It encodes nothing; it is appended verbatim to the hover card's header, after the series and any shape token (`Observed · Compressive · 2004`), so a reader can tell which point they are on. Rendered exactly as the cell holds it — no number or date formatting, and `tooltip_decimals` does not apply. A blank cell contributes no token. There is deliberately no `point_labels` display map: the cell already IS the label. Pointing it at the **series** or **shape** column is collapsed to nothing rather than repeating a token the header already carries. Hover-only, like every tooltip field — a PNG export has no hover state, so the label does not appear in a download. |
| `columns.section` | string | Horizontal `bar`, `stacked` and `dumbbell` charts only (validation rejects it on any other chart type and on a vertical chart): column grouping categories into labeled **sections** along the category axis (e.g. Durable goods / Nondurable goods / Services). A row is identified by section + category, so the same label may appear in more than one section. See [Section axis](#section-axis-horizontal-charts). |
| `columns.x0` / `columns.x1` | string | Histograms only: columns holding each row's bin **lower**/**upper** edge, for **pre-binned** input. Map both to switch the histogram to pre-binned mode; mapping only one is a validation error. See [Histogram](#histogram-options). |
| `columns.end` | string | **Timeline only** — like the three rows below, a validation error on every other chart type. The span's end date, in the [date grammar](#dates). A blank cell makes the row a point event, and `ongoing` (any case) an open-ended span. Any other text, an impossible calendar date (`2026-13-01`), or an end before its start is a validation error naming the row. See [Timeline options](#timeline-options). |
| `columns.label` | string | **Timeline only.** The event's headline. Default `"label"`. A blank cell is a validation error. |
| `columns.description` | string | **Timeline only.** Optional supporting text for the event. |
| `columns.date_label` | string | **Timeline only.** Text that replaces the formatted date for that row (`FY2030`, `Spring 2027`). |

### Text

| field | type | notes |
|---|---|---|
| `subtitle` | string | Below the title (conventionally naming the units). **Display text only** — it does not affect number formatting; use `value_prefix`/`value_suffix` for that (`value_format` on a treemap). `axis_units` prints the value axis in a unit without its word, so name the unit here (`Billions of dollars`); the hover values print their own unit word (`data_units`, `tooltip_units`). |
| `source` | string | Source line below the chart. Supports inline links: `[text](url)` renders the text as a link on screen. **The URL needs an explicit `http://`, `https://` or `mailto:` scheme** — anything else (including a bare `www.` or a relative path) is not a link and renders as the literal characters you typed, silently. Nothing else from Markdown is supported, there is no escape syntax, and any incomplete construct is literal text, so existing lines are untouched. A URL longer than 2048 characters is not a link either — the parser stops looking there, which is what keeps a malformed line from being expensive to parse. In a **PNG export** the link text is underlined but not clickable and the URL is not shown — a raster image cannot carry a link target. |
| `note` | string | Note line below the chart, above the source. Supports inline links: `[text](url)` renders the text as a link on screen. **The URL needs an explicit `http://`, `https://` or `mailto:` scheme** — anything else (including a bare `www.` or a relative path) is not a link and renders as the literal characters you typed, silently. Nothing else from Markdown is supported, there is no escape syntax, and any incomplete construct is literal text, so existing lines are untouched. A URL longer than 2048 characters is not a link either — the parser stops looking there, which is what keeps a malformed line from being expensive to parse. In a **PNG export** the link text is underlined but not clickable and the URL is not shown — a raster image cannot carry a link target. |
| `x_axis_title` | string | Caption below the x-axis. |
| `y_axis_title` | string | Short caption above the y-axis (left-aligned, horizontal). |
| `tooltip_decimals` | integer | Decimal places for every hover **value**, independent of the axis ticks — the tooltip card where one is drawn, and the coordinated cursor's value pills where those replace it, so a multi-pane figure honours it too. Default 2, with three exceptions: a waterfall, `tooltip_units` and a treemap. A **waterfall** ignores it wherever its hover is the value pill — a standalone waterfall, and each pane of a coordinated small-multiples figure: the pill takes the precision of the running-total labels (`valueLabels.decimals`, else the fewest decimals the data needs, at most 2), counted in the data's own units, so the two agree. Under `axis_units` the labels count theirs in the axis unit instead while the pill keeps the data's, so the two can differ: with `data_units: trillion` and `axis_units: billion`, a running total of `4.70` is labelled `$4,700` and its pill reads `$4.70 trillion`. A waterfall pane that hovers with a card instead (`small_multiples.coordinated_cursor: false`, or a figure that resolves to a single pane) formats the card with `tooltip_decimals` as usual. Under `tooltip_units` it sets the decimals of a value printed with a unit word (default 1 there), on a waterfall's pills too, and under `tooltip_units: auto` those of a value below a million, printed without a word (default 0 there: `95226.4` reads `95,226`); a waterfall's pills keep the running-total precision there, counted in the data's own units. Under `data_units` without `tooltip_units` the value keeps these decimals, default 2, and is followed by the unit word: `1.5` reads `$1.50 billion` under `data_units: billion`, `$1.5 billion` at `tooltip_decimals: 1`. A validation error together with `tooltip_significant_digits`. On a **treemap** it sets the hover card's Value row and defaults to `value_format.decimals`, else 0. |
| `tooltip_series_name` | boolean | **`scatter` only** (validation rejects it elsewhere): set `false` to drop the **series token** from the hover card's header, leaving the shape and `columns.point_label` tokens — so `Observed · 2004` reads `2004`. Use it where the series exists to colour the marks and `point_label` already says which observation the reader is on. Rejected on other chart types because their cards use the series name as a ROW label against a value: suppressing it there would leave a list of unlabelled numbers, which is a different thing entirely. Pairs with `series_legend` but is independent of it — either surface can name the series without the other. Default true. |
| `tooltip_section` | boolean | **Sectioned charts only** (`columns.section`; validation rejects it on a chart without sections): set `true` to put the hovered row's section in the hover card's header, before the category: `+ Corporate · Before response`, each half through `section_labels` / `x_labels`. Use it where a category label repeats across sections and the card alone would not say which one it is. Applies wherever the chart hovers with a card: a horizontal dumbbell, and a horizontal stack that hovers with its card (`barStack.hover: tooltip`, or a net dot). Where the chart hovers with value pills instead (a horizontal `bar`, and a stack in pills mode) it is accepted and does nothing. Card header only: the pills, the coordinated cursor's echo and the `onHover` payload (which already carries `section`) are unchanged. Live only, like every hover. Default false. |
| `tooltip_x_label` / `tooltip_y_label` | string | **`scatter` only** (validation rejects them elsewhere): the row labels for the x and y value rows in the hover card, defaulting to `x_axis_title` / `y_axis_title` (and, absent those, the literal `"x"` / `"Value"`). Use them when the axis has room for a full title and the card does not — the card is read repeatedly in a narrow floating box, so a long axis title wraps onto two or three lines there and the card grows taller than the region it is describing. (Before 1.14.0 it did not wrap: the line ran out through the card's right border and the value was clipped, which is what these fields were introduced to work around.) The axis title itself is untouched. Hover-only, like every tooltip field, so absent from a PNG export. Rejected on other chart types because their cards label rows by SERIES, not by axis. |
| `tooltip_x_format` | string | d3 `timeFormat` pattern for the tooltip's **x** value. `xAxisType: temporal` or `quarterly` only — rejected on `numeric`/`categorical`. Default (absent): `"%b %Y"` on temporal, `YYYYQ#` on quarterly, matching the axis ticks — except that an **annual** temporal series (every x cell on 1 January, the natural spelling being a bare `YYYY`) defaults to `"%Y"`, because the year alone identifies the point and the axis prints it bare for a year-cadence span. That test is on the DATA, not the tick cadence: a monthly series across eighty years also gets decade (or coarser) ticks, and there the month is the only thing telling adjacent points apart. Set it when the data is finer than the ticks: on a **daily** series every point in a month otherwise shares one tooltip label, so hovering cannot tell you which day you are on. `"%b %-d, %Y"` → `Jul 23, 2026`. **Faceted figures too:** a multi-pane figure's coordinated cursor replaces each pane's card, and its x echo is drawn with this pattern on one line, on the hovered pane. It is drawn there even where the pane has no x-axis tick to annotate — a temporal axis ticks on whole months, so a **daily** multi-pane line draws none (unless `x_ticks` places some), and the echo is anchored just below the plot instead. Where there ARE tick rows the echo sits on them, and since your format can be wider than the tick it lands on, the tick labels its pill covers are hidden for as long as it shows and restored when the cursor leaves — ticks the pill does not reach stay put, so the axis keeps its context. Absent the field that echo keeps its axis-matching form instead: `%b` over `%Y`, one line per tick row — or, on an **annual** series, the bare year on one line, by the same every-point-on-1-January rule as the card — and nothing at all on a sub-month span without `x_ticks`, since there is no tick row to mirror. `test/hover-claims-defaults.test.ts` gates each of these cases at default settings, the annual one in both spellings (`YYYY` and `YYYY-01-01`). |
| `tooltip_units` | enum | `auto` \| `thousand` \| `million` \| `billion` \| `trillion`: print hover values with a unit word. `auto` prints a value of a million or more in the largest of `million`, `billion` and `trillion` it reaches: with `value_prefix: "$"`, `641732000000` reads `$641.7 billion` and `-1200000000000` reads `-$1.2 trillion` (the minus sign before the prefix). An amount that rounds up to the next word reads in it: `999999999` is `1.0 billion`. Below a million `auto` prints the value's digits, grouped with commas, at `tooltip_decimals` decimals, else none: `95226.4` reads `$95,226` (`$95,226.40` at `tooltip_decimals: 2`). A fixed unit divides every value by it and appends the word, grouping the integer part: under `million`, `1717857000000` reads `$1,717,857.0 million`. A value printed with a unit word takes `tooltip_decimals` decimals, else 1; `tooltip_significant_digits` replaces either. With `data_units` the value is first scaled to base units: `0.21` under `data_units: trillion` reads `$210.0 billion` under `auto` and `$210,000.0 million` under `million`. Under this field the digits are grouped whether or not `thousands_separator` is set. `value_prefix` and `value_suffix` wrap the result as they wrap a number (`$1.0 million total`), so drop a unit word such as `" billion"` from the suffix. Reaches every hover value: the hover card of a `line`, `area`, `bar`, `stacked` (its Total row included), `waterfall`, `dotplot`, `dumbbell` and `histogram`, and its `overlays[].tooltip` rows; the scatter card's y row; the value pills (a bar's, a stack's segments, a waterfall's signed delta or total, a legend-highlighted series'); the coordinated cursor's values on each small-multiples pane; and a `statemap`'s hover card, tile labels for screen readers and the `{value}` of its `map.labels` callouts. A waterfall's pills take the unit decimals from a million up, not the running-total labels' precision; below a million under `auto` they keep that precision, counted in the data's own units whatever `axis_units` says. Otherwise hover-only: axis ticks and value labels are unchanged (`axis_units` sets their unit), and so is the PNG export, except a `statemap`'s `map.labels` callouts, which print the same on screen and in the PNG export. Absent: values print as numbers. A validation error on a `treemap` (which formats with `value_format`) and a `timeline`. |
| `tooltip_significant_digits` | integer | 1 to 6: round every hover value to this many significant digits, after any `tooltip_units` scaling. With `tooltip_units: auto` and `value_prefix: "$"`, `641732000000` reads `$642 billion` at 3 and `1500000000` reads `$1.50 billion`. No decimal zero is added past them, and integer digits past them print as zeros: `1234.5678` reads `1230` at 3. Without `tooltip_units` the value is grouped only under `thousands_separator` (`1,230`), and under `data_units` is followed by the unit word (`0.21` under `data_units: trillion` reads `$0.2 trillion` at 1). It reaches every value `tooltip_units` reaches, and on a waterfall's pills it replaces the running-total labels' precision. A validation error together with `tooltip_decimals`, and on a `treemap` and a `timeline`. Hover-only, as `tooltip_units` is. |
| `tooltip_pill_names` | boolean | Set `true` to have a hover value pill name what it shows: on a horizontal `bar` or `stacked` it names its category (`Alpha: 10.00`), on a `bar` or `stacked` of more than one series its series, through `series_labels` (`Apples: 10.00`), and on a horizontal one of several series both (`Alpha, Apples: 10.00`), on a standalone chart and on every small-multiples pane. A single-series vertical bar's pill, a `waterfall`'s pills and the legend-gesture pills stay the value alone. Default false: every pill is the value alone. Accepted, and does nothing, on any other chart type; a validation error on a `treemap`, a `timeline` and a `statemap`. Hover-only. |
| `tooltip_hide_empty` | boolean | Set `true` to leave out a hover card that would have no row: hovering an x or category where every series' value is blank (a break row under a dashed marker, say) then draws the guide or band highlight and no card, and the `tooltip` hook is not called for it. On a `line` or `area` an `overlays[].tooltip` row with a value there is a row, and the card shows. Default false: such a card shows its header (the x or category) alone. Reaches the card of a `line` or `area` (temporal or categorical x), and of a `bar`, `stacked` or `waterfall` that hovers with one. A validation error on a `treemap`, a `timeline` and a `statemap`. Hover-only. |
| `no_hover_series` | string[] | Series that are drawn as usual but never hovered: no row in the hover card, no value pill (the hover's or a legend-highlighted series'), no dot or pill from the coordinated cursor on a small-multiples pane, and no entry in what `onHover` reports. A `scatter` point of a listed series shows no card. A Total is still the drawn stack's, listed series included: a stack's or a stacked `area`'s card Total row (shown wherever two or more series are drawn there, even if only one row is listed above it) and the `total` the `tooltip` hook receives, and a net-dot stack's legend Total pill. Where every value at an x or category is in listed series, a temporal `line` or `area`, and a `bar` or `stacked` that hovers with a card, still hover it: the guide or highlight draws there and the card has no row, so it shows its header alone (under `tooltip_hide_empty`, no card). A `bar` or `stacked` that hovers with value pills draws no shade, category echo or pill there. Each name is a series value in the data, as in `series_order`; a name the data lacks is a validation error. A validation error on a `treemap` and a `timeline`. Hover-only: the PNG export is unchanged. |

### Value units

| field | type | notes |
|---|---|---|
| `value_prefix` | string | Text placed **before** every rendered value — axis ticks, value labels, tooltips. Concatenated literally, so include any space you want (`"$"` vs `"USD "`). On a negative value it sits **after** the minus sign: `-$5`. A validation error on a treemap, which formats values with `value_format` instead. |
| `value_suffix` | string | Text placed **after** every rendered value. Concatenated literally, so include any leading space you want (`" pp"`, `" billion"`); `"%"` normally wants none. A line break in it (`"\nbillion"`), or in `value_prefix`, prints each value on several lines. On a horizontal chart value ticks grow away from the rows, below or above, and the chart grows by the same height. On a vertical one a value tick's last line stands where a one-line tick does, just over its gridline, and the others go above it; the top margin grows by as much and the chart's height does not. On a vertical `bar`, `stacked`, `waterfall` or `histogram` whose value ticks are wide enough to reach over the first bar, the left margin grows until the bar starts past them, unless that would leave the plot under half its width or a `tickLabel` hook is set; then the ticks stay over the bars. On a `line`, `area`, `scatter`, `dotplot` or vertical `dumbbell` the same happens where a value tick would cover a mark of the data or come within 4px of it: a line, a dot, a dumbbell's connector or the top edge of an area's band (not its fill, nor shading, a confidence band or an overlay). The marks then start past the widest of the ticks that do; a wider tick that does not is left out of account. A figure's panes that draw ticks take one margin, at which every pane's bars start past its own ticks; where that would leave any of their plots under half its width, none of them takes it. A stack's net total and a waterfall's level grow away from the bar, and the axis runs on to hold them, a figure's shared axis by as much as the pane that needs most; where `yAxisPolicy.max` sets that end, a vertical chart's top margin grows instead. Where `yAxisPolicy.min` sets the lower end, it stays there, and a waterfall's level that then lies on the category names brings a warning (`valueLabels.show`, **Room**). A horizontal stack's rows are spaced for its totals; in a height too small for that, each total prints on one line. A net total beside a horizontal stack, of one line or several, that would be cut at the right edge of the chart is kept inside it: the axis runs on, or, where `yAxisPolicy.max` sets its end, the right margin grows, to at most half the plot's width; one that is cut even so has the totals left out (`valueLabels.show`, **Room**). That leaves out a stack that itself runs past the axis' end, and a reversed axis. A validation error on a treemap, as `value_prefix` is. |
| `thousands_separator` | boolean | Group every value the chart prints with a comma every three integer digits: `2,000`, `-$1,234.5`, `1,000.5` (decimals and affixes as without it), on screen and in the PNG export. That is the **value-axis tick labels**, on a vertical value axis and on a horizontal chart's value axis; the **hover values**: the hover card, the value pills (a bar's, a waterfall's delta or total), the coordinated cursor's values on a small-multiples figure, and the scatter card's y row; the **value labels**: stacked segment and net labels, a waterfall's running totals, and a dumbbell's `gap_annotation`; and the `{value}` token of a `yAxis` or `points` label, through its `value_format` or, with none, the ticks' format at its own decimals (see the `{value}` token below), on the frame and on a `yAxis` label's legend row, and of an `xAxis` label on a horizontal `bar`, `stacked` or `dumbbell`, where x is the value axis, through its `value_format` or, with none, its raw `x` (`2500` reads `2,500`); and a `statemap`'s legend and hover values. Numeric x values are not affected: the x-axis ticks and the scatter card's x row group already, and an `xAxis` label's `{value}` on a vertical chart prints as without the option. A `tickLabel` hook still replaces the tick text. Default false, where these values print `2000`, except hover values under `tooltip_units`, and under `axis_units` the value-axis tick labels, the stacked and waterfall value labels, the `{value}` token without a `value_format` and a `statemap`'s legend, which are grouped either way. A validation error on a `timeline` and a `treemap`, which have no value axis. |
| `data_units` | enum | `thousand` \| `million` \| `billion` \| `trillion`: what the data's numbers count, so `0.21` under `data_units: trillion` is 0.21 trillion. It changes hover values only. Without `tooltip_units` each prints as it would without this field (its decimals, `tooltip_significant_digits`, `thousands_separator`) followed by the unit word, inside `value_prefix` and `value_suffix`: with `value_prefix: "$"` a waterfall's pills read `$4.70 trillion` and `+$0.21 trillion`. With `tooltip_units` the value is first scaled to base units, and `tooltip_units` applies to that: `+$210.0 billion` under `auto`, `+$210,000.0 million` under `million`. It reaches every value `tooltip_units` reaches, a `statemap`'s hover card, tile labels for screen readers and `{value}` callouts included. Axis ticks, value labels and a `statemap`'s legend are unchanged by it alone, on screen and in the PNG export; under `axis_units` they are divided from the base units it gives. Absent: the numbers count ones. A validation error on a `treemap` and a `timeline`. |
| `axis_units` | enum | `thousand` \| `million` \| `billion` \| `trillion`: print the value axis in this unit. Each value-axis tick label (on a vertical value axis and on a horizontal chart's value axis) is the value in base units, after `data_units`, divided by the unit, its digits grouped with commas whether or not `thousands_separator` is set, and no unit word; `value_prefix` and `value_suffix` still wrap it. With `value_prefix: "$"`, a chart in dollars reads its 1.5 and 2 trillion ticks as `$1,500` and `$2,000` under `billion`. The ticks show the fewest decimals they need in the unit, at least `axis_decimals`. It also reaches the value labels: stacked segment and net labels and a waterfall's running totals, at `valueLabels.decimals`, else the fewest they need in the unit (at most 2), so with `data_units: trillion` and `axis_units: billion` a running total of `4.70` reads `$4,700`; the `{value}` token of a `yAxis` or `points` label without a `value_format`, at its own decimals (see the `{value}` token below), on the frame and on a `yAxis` label's legend row; the `{value}` token of an `xAxis` label without a `value_format` on a horizontal `bar`, `stacked` or `dumbbell`, where x is the value axis, which prints its `x` in the unit at the decimals it needs, grouped and with no affixes, as the raw `x` it replaces has none (`2500000` reads `2,500` under `thousand`), on the frame and on its legend row; a dumbbell's gap labels, whose own `format` (else `value_format`) still sets their decimals and affixes, so name the unit there and not what the undivided number counts; and a `statemap`'s legend labels (a statemap has no axis: its legend is its scale). An annotation label with its own `value_format` is not divided. On screen and in the PNG export. Hover values do not change: they print their own unit through `data_units` and `tooltip_units` (under `tooltip_units: auto`, `1717857000000` reads `$1.7 trillion`). Name the unit in the `subtitle`. Absent: the value axis prints the values as they are. A validation error on a `treemap` and a `timeline`, and with `barStack.normalize`, whose axis is in percent. |
| `axis_decimals` | integer | 0 to 10: the fewest decimal places the value-axis tick labels print, where they otherwise print the fewest the ticks need: at `1` with `axis_units: billion` the `$1,500` tick above reads `$1,500.0`, and at `2` a `$2000` tick reads `$2000.00`. A tick that needs more decimals still prints them: at `0`, ticks 0, 0.5 and 1 read `0.0`, `0.5` and `1.0`. It reaches a `{value}` token without a `value_format` as the fewest decimals it prints (`Cap $2500.00` at `2`), except on a chart that prints value labels, whose decimals the token follows instead. It does not reach the value labels (`valueLabels.decimals`) or hover values (`tooltip_decimals`). On a `statemap` it sets the legend labels' places in place of `value_format.decimals`, with more only where two labels would otherwise read the same. On screen and in the PNG export. A validation error on a `treemap` and a `timeline`. |
| `x_value_prefix` | string | Text placed **before** a **numeric x-axis**' numbers in five places: the x-axis tick labels and a `points` callout's `{x}` token, on screen and in the PNG, and on hover the crosshair header of a `line` or `area` chart, the x reading a small-multiples `line` or `area` figure's coordinated cursor draws at the hovered pane's axis, and the scatter hover card's x row. Concatenated literally and placed after a minus sign, as `value_prefix` is, and the thousands separator stays: `"$"` reads `$1,500` at 1500 and `-$1,500` at -1500. A separate pair from `value_prefix`/`value_suffix`, which format the values and never reach the x-axis. An `annotations.xAxis` label's `{value}` does not take them (it keeps `value_format`, else the raw `x`). `xAxisType: numeric` only: a validation error on any other x-axis type, and on a `histogram`, whose hover header is the bin range (give it a unit with `histogram.bin_label.unit`). |
| `x_value_suffix` | string | Text placed **after** a numeric x-axis' numbers: the counterpart of `x_value_prefix`, with the same surfaces and rules. `"%"` puts `20%` on the tick at 20. |

```yaml
subtitle: Percentage points     # prose; read by nothing
value_suffix: " pp"             # -> axis "2 pp", tooltip "2.00 pp"
```

```yaml
value_prefix: "$"
value_suffix: " billion"        # -> "$1200 billion", "-$40 billion"
```

No spacing is inserted for you, because `%` wants none and ` pp` does — only the author knows which.

**Precedence.** A narrower explicitly-set format still wins locally: a per-annotation
`value_format` (on an `annotations.xAxis`/`yAxis`/`points` marker) formats that annotation's
`{value}`, and a dumbbell's `gap_annotation.format` — else its chart-level `value_format` — formats
the gap label. On a treemap, `value_format` formats every value (see
[Treemap options](#treemap-options)). On a statemap, `value_format.decimals` sets the legend's
precision where `axis_decimals` is not set (see [State map](#state-map-charttype-statemap)).
Everything else uses `value_prefix`/`value_suffix`.

> **Changed in 1.8.0.** Units used to be **guessed from the subtitle** by substring-matching
> `"percent"`. That put `%` on percentage-*point* charts (a 2 pp change rendered as `2%`) and on any
> subtitle merely containing those letters, e.g. `"Percentiles"`. The inference is gone: a chart that
> wants a `%` must now say `value_suffix: "%"`.

### Inline title selector

An interactive button+popover widget embedded inline in the title, bound to a `{key}` token —
e.g. `title: "GDP by {dimension}"` with a `dimension` entry in `title_selectors`. Every key in
`title_selectors` must appear as `{key}` in `title` (validated). Absent/empty `title_selectors` ⇒
the title renders as plain text, byte-identical to before this field existed. The widget (a boxed
piece of title text with a caret, opening a listbox popover on click) is ported verbatim from the
AI Labor Market Tracker's inline industry picker — click/click-away/Escape/Enter/arrow-keys/type-
ahead all behave the same.

| field | type | notes |
|---|---|---|
| `title_selectors` | object | `{ <key>: { options: [{id, label?, color?, all?}, ...], default?, column? } }`. `label` defaults to `id`. `default` must be one of `options[].id`; falls back to the first option when omitted. `column` (a data column) makes the selector filter the rows drawn, and `all: true` marks the option that keeps every row; see **Filtering rows** below. |

Changing the selection updates the trigger label in place (no rebuild of the header) and fires a
bubbling `tbl-title-select` CustomEvent (`detail: { id, value }`). `MountOptions.selections` sets
the initial selections (per-key: a valid id wins, else the selector's `default`, else its first
option); `MountOptions.onSelect` is called on every change. PNG export renders the title with
whichever option is currently active (or the initial `selections`, for a scripted export).

**Color matching.** An option's trigger label is tinted to its resolved color: an explicit
`option.color` wins; else `series_colors[option.label ?? option.id]` (the chart's own per-series
color map); else the label inherits the surrounding title color, unchanged. On a **single-series**
chart (with a `column` selector, one whose drawn rows hold a single series), the active option's
resolved color is also fed back as an accent onto the rendered line itself — selecting a different
option re-colors the chart to match, and a PNG export downloaded with that selection matches what
was on screen. A series in a `series_groups` group is never
re-coloured this way: it keeps its group's colour (see [Series groups](#series-groups)). On a **multi-series** chart this accent is not applied — only the trigger label
tints; each series keeps its own distinct color from the palette/`series_colors`.

**Filtering rows.** Without `column`, a selector changes only the title text and the accent above,
and the chart draws every row. With `column`, the chart draws only the rows the active option keeps:
those whose `column` cell is exactly the option's `id`, plus those whose cell is blank. Blank means
an empty cell or a row without that column; a cell holding only spaces is not blank, and the match
is exact (case- and whitespace-sensitive), like every other data reference. The option with
`all: true` keeps every row. With several filtering selectors, a row is drawn only when every one of
them keeps it. For example, a hires chart can tag each industry's rows with the industry in an
`industry` column and leave the Total private rows blank there: Total private is then drawn under
every option, beside the one industry chosen, and an `all: true` option draws every industry.

- **Axes.** The value axis is the union of the axes the selections need one at a time: each
  selection (each combination of the filtering selectors' options, `all` included) is measured over
  the rows it draws, so a stack's or an area's totals, a waterfall's running path and a histogram's
  bar heights (`histogram.normalize` included) count only rows drawn together. The axis therefore
  fits every option and does not move when the selection changes; an explicit
  `yAxisPolicy.min`/`max` still sets its end. A chart with explorer `controls` measures the active
  selection only (see [Explorer controls](#explorer-controls-controls)). A numeric or date x-axis spans every row, a histogram
  bins every option at the same edges, and `x_ticks: data` puts ticks on every row's x values; under
  `small_multiples.x_range: per-pane`, each pane's x-axis spans, and `x_ticks: data` ticks, every row
  of that pane under any option. A categorical axis shows only the categories of the rows drawn.
- **Colours and legend.** Palette positions, `series_ramp` shades, a `barStack.mono` stack's shades
  and a point chart's `columns.shape` markers are assigned over every row, so a series keeps its
  colour (and a shape its marker) under every option. `series_order` still filters and orders. The legend lists only the
  series drawn.
- **Small multiples.** Each pane draws the rows kept in it, and a pane with none is left out. The
  shared value axis is the union over every selection and pane; in `mode: per-pane`, each pane's
  axis is the union of that pane's axes under every selection. With explorer `controls`, both are
  measured over the active selection only (see [Explorer controls](#explorer-controls-controls)).
- **Live.** A mounted chart draws the active option's rows from the start (`MountOptions.selections`,
  else the defaults), and changing the selection redraws it with the new option's rows, every pane of
  a small-multiples figure included. Moving a filtering selector to another option clears every
  legend pin, since a pinned series may no longer be drawn, and `onLegendSelect` is told once if
  anything was pinned; changing a selector without `column`, or picking the active option again,
  keeps the pins. A horizontal bar
  chart's height, and whether the legend takes a right-hand column, follow the rows drawn, on the
  page as in the PNG.
- **Export and download.** The PNG export draws the rows of the selection it is given (else the
  defaults); the card's **Download image** hands it the selection on screen. **Download data** (CSV)
  returns every row, whatever the selection (on a chart with explorer `controls`, every row the
  controls leave).

`column` must name a column at least one row has (rows without it count as blank). Every option
without `all: true` must match at least one row's `column` cell exactly. At most one option per
selector may set `all: true`, and `all: true` on a selector without `column` is a validation error.
Every selection, meaning every combination of the filtering selectors' options (`all` included),
must keep at least one row the chart draws: a row whose value cell (a raw histogram's x cell) is not
blank, whose series `series_order`, if set, lists, whose section `section_order`, if set, lists, and,
on a `scatter` or `dotplot` with its own `columns.shape`, whose shape `shape_order`, if set, lists
(without `shape_order`, whose shape cell is not blank);
on small multiples, such a row in a pane the figure draws. The error names the first selection that keeps none. With more than 10,000
combinations the spec is a validation error rather than left unchecked.

### Explorer controls (`controls`)

Controls drawn in the card's control row, between the subtitle and the plot, that change what the
chart draws. A menu with `placement: "title"` is drawn in the title instead. Each pick redraws the chart, and the card's **Download image** hands the PNG export the
picks on screen; the export draws the chart under them but no control row. A scripted export
(`buildExportSvg`) draws each control at its default unless given the picks.

| field | type | notes |
|---|---|---|
| `controls` | array | Each `{kind, id, label, default?}`. `kind` is `series`, `menu` or `range`; a chart takes at most one `series` and one `range`. `id` (letters, digits, `_` and `-`) must differ from every other control's id and from every `title_selectors` key. `label` is the text in front of the control (on a `series` picker, the start of its button's text; on a menu placed in the title, the name a screen reader gives its list of options). |
| `controls[].max` | integer | `series` only: the most series drawn at once, a whole number of at least 1. Default: no cap. |
| `controls[].presets` | array | `series` only. Each `{label, series}`: an item in the picker's **Presets** menu that draws the `series` listed, which must name at least one and at most `max` series. A series the data lacks is skipped; a preset naming no series in the data at all is a validation error (validated with the data). |
| `controls[].options` | array | `menu` only, at least one. Each `{id, label, column_value?, patch?}`. Option ids must be unique within the menu, and `column_value` may not be empty. |
| `controls[].options[].patch` | object | `{subtitle?, note?, value_prefix?, value_suffix?, value_format?, color_scale?}`: the spec fields this option replaces while it is chosen. No other key is accepted. `value_format` takes `{decimals?, prefix?, suffix?}`. `color_scale` takes `{type?, hue?, hues?, midpoint?, classes?, breaks?}` (see [Colour scale](#colour-scale-color_scale)) and replaces the chart's `color_scale`, or `map.color_scale` when the map has one. |
| `controls[].placement` | enum | `menu` only. `row` (the default) draws the menu in the control row. `title` draws it in the title at its `{<id>}` token, which the title must have (validated), and leaves it out of the row; a chart whose only controls are menus placed in the title has no control row. A menu in the title filters the rows, applies its option's `patch` and refits the axes as a menu in the row does, and the PNG export prints the chosen option's `label` at the token. |
| `controls[].column` | string | `menu` only. A data column. The chart draws only the rows whose cell in it is exactly the chosen option's `column_value`, else its `id`. A blank cell matches no option. The data must have the column, and each option's `column_value` (else `id`) must be a cell in it (validated with the data). |
| `controls[].default` | string or array | `series` (required): the series drawn at first, at least one and at most `max`, each a series in the data (validated with the data). `menu`: the id of the option chosen at first, which must be one of the options; by default the first option. `range`: `[from, to]`, two whole years written as numbers or strings, with `from` not after `to`; by default the span of the data's x years. A bound that is not a year in the data takes the nearest one (see **Range**). |
| `series_notes` | object | `{ <series>: "sentence" }`: a sentence added to `note` while that series is drawn, after the note's own text (or a menu option's `patch.note`, which replaces it) and before any [annotation toggle](#annotation-toggles-annotation_toggles) sentences, in the order `series_notes` lists them. A series counts as drawn when the rows the explorer controls leave include it and `series_order`, when set, lists it, with or without `controls`; a title selector's filter is not counted. Each key must be a series in the data (validated with the data). |

**Series picker.** `kind: series` picks the series drawn. Its button reads `<label>: <drawn> of
<offered>` ("Series: 3 of 51") and opens a panel. The panel's first line holds **Select all**,
**Clear** and, when the control has `presets`, a **Presets** menu; below it is a checkbox per series,
named by `series_labels`. With more than 12 series the panel also has a box that filters the list by
name. Escape, a press outside the panel, or the focus leaving the picker closes it.
- **Series offered.** The series of the rows the `menu` and `range` controls leave, each once, in
  `series_order` when it is set (which also filters them), else in the order of the rows.
- **Rows.** The chart draws only the rows of the series picked. A picked series that is not offered
  is not drawn; when none of the picks is offered, `default`'s are, and when none of those is, the
  first series offered. A series a menu or the range hides stays picked, and is drawn again, room
  under `max` permitting, when the rows offer it once more; unchecking the last box drawn leaves no
  picks, hidden ones included.
- **Select all** draws every series offered (the first `max` of them, with `max` set). **Clear**
  draws none.
- **No picks.** With nothing picked (Clear, or the last box unchecked) the plot keeps the axes and
  frame that `default`'s series give it, draws no series, keys none in the legend, shows no hover
  card, prints no net or value labels, and shows "Pick series to show" at the centre of the plot;
  each pane of a `small_multiples` figure does the same. The title token reads `0 of <offered>`, the
  **Download image** PNG draws the same, and **Download data** serves the CSV header line alone. A `timeline` or `treemap` may not have a series picker (validated).
- **At most `max`.** With `max` set and `max` series drawn, the other boxes are disabled and the
  panel says "Up to `max` series". Without `max` there is no cap.
- **Presets.** The **Presets** menu lists **Default**, which returns to `default` and its colours (as
  the chart first drew them), then each preset in order. A preset draws those of its series that
  are offered, up to `max`, and is disabled when it offers none. The item whose series are exactly
  those drawn is marked.
- **Colours.** A picked series takes the first palette colour (blue, amber, violet, green, red, rose,
  russet, then `blue-light`: 8 in all) that no other series holds: no other drawn series, and no
  `series_colors` entry or coloured `series_groups` group of a series offered, picked or not. When
  none is free it draws in the house grey (`grey`), with a legend row like any other; on a `line`,
  `scatter` or `dotplot` chart its marks paint beneath the coloured series'. Grey picks leave the
  order of a categorical axis as the rows give it. A series keeps its colour while it is drawn, so adding or removing a series
  repaints no other coloured series. Unpicking a series frees its colour: the first grey series in
  pick order takes it, else the next pick does. Before any pick, and after **Default**,
  `default`'s series take the free colours in `default` order. A series with its own
  `series_colors` entry, or in a `series_groups` group, keeps that colour. The **Download image** PNG
  draws the colours on screen. A chart with a series picker may not set `series_ramp` (validated):
  the picker's colours would replace its shades.
- **Title token.** A `{<id>}` token in `title` prints `<drawn> of <offered>`.

**Menu.** A menu is an editable combobox: a box holding the chosen option's `label` as text, and a
chevron. A click on it, or ArrowDown or Alt+ArrowDown while it has the focus, opens the list of the
options' labels; typing filters the list to the labels that contain the text, ignoring case. A click
on an option, or Enter on the one the arrow keys reach, chooses that option. Otherwise Enter, or
leaving the box, chooses the option whose label is the text (ignoring case and outer spaces; of
several with that label, the one chosen, else the first), else the one option the text still
matches; any other text goes back to the option chosen before, and so does Escape. In the control row
it takes the row's type; placed in the title, it takes the title's, as a title selector does, and is
as wide as the text it shows. A `{<id>}` token in
`title` prints the chosen option's `label`; on screen, the token of a menu placed in the title is the
menu itself.

**Range.** `kind: range` picks a span of x years with two menus, **From** and **To** (typing `20` in
one lists the years that contain 20). A row's x year
is a date's calendar year or, on a numeric x-axis, its x value rounded down (`2020.5` is in 2020).
Each lists every x year of the rows the `menu` controls leave, once. **To** lists only the years from
**From** on, and choosing a **From** later than **To** moves **To** to it. A range needs a numeric,
temporal or quarterly x-axis (validated).
- **Bounds.** The range drawn is the one picked, else `default`, else every year. A bound that is not
  one of the listed years moves to the nearest one (on a tie, **From** moves later and **To**
  earlier), and **To** is never before **From**; a range wholly before or after the data's years
  gives every year. The menus show exactly the bounds drawn.
- **Rows.** The chart draws the rows whose x year lies within `[from, to]`.
- **x-axis.** The x-axis spans the rows drawn. An `annotations.xAxis` marker or an
  `annotations.points` callout outside that span is dropped. A band wholly outside it is dropped, and a
  band that crosses its edge is cut there. So no annotation widens the axis past the rows drawn.
- **Numeric line, area or scatter.** The range also sets `xAxisPolicy.min` to `from` and `max` to
  `to`, or to the last x drawn when that is later (`2020.5` in a range ending 2020), kept within any
  bounds the spec sets itself, and the x-axis spans exactly that. Nothing is set when that leaves
  `min` equal to `max`.
- **A single x.** A line chart's lone point is drawn as a dot. An area chart left with a single x
  value draws a dot at the top of each series' band.
- **Title token.** A `{<id>}` token in `title` prints `<from>-<to>`, or the year once when `from` equals
  `to`. When the spec's `tooltip_x_format` uses no directives other than `%Y`, `%y` and `%%`, each year
  is printed in that format, and the second year drops the text the first one has before its digits:
  `FY%Y` prints `FY1995-2025`. Any other format prints the bare years.

**Value axis.** With `controls`, the value axis fits the rows drawn and changes with the picks. With
a filtering title selector as well, it fits the rows of the active selection, not every selection
(see **Filtering rows** under [Inline title selector](#inline-title-selector)).

**Download data** serves the rows the controls leave.

`test/controls-menu-range.test.ts` and `test/controls-series.test.ts` gate this section.

### Axes

| field | type | notes |
|---|---|---|
| `xAxisPolicy.anchorAtZero` | boolean | Numeric x-axis only: extend the visible domain to include 0. **Default `false`** (the axis fits its data range — anchoring at zero squishes a year axis to the right). With `xAxisPolicy.min` or `max` set, the pinned end stays where it is and only an end left open extends to 0: `min: 5` over data from 3 to 72 gives 5 to 72, `max: 60` alone gives 0 to 60. |
| `xAxisPolicy.min` | number \| string | On a `timeline`, the date the axis starts at, a year or a `YYYY-MM-DD` date: see [Timeline options](#timeline-options), **Pinned axis**; the rest of this row is about a numeric x-axis, where text is a validation error. Hard left end for a numeric x-axis, on `line`, `area` and `scatter` charts; a validation error on any other x-axis type (a timeline's aside) and on a `histogram`. Between -1e300 and 1e300 (validation rejects anything beyond). **Exact, not nice'd** (unlike `yAxisPolicy.min`): `min: 0, max: 60` draws exactly 0 to 60. Set alone, it pins only the left end, and the right end still fits the data. Data left of it is clipped at the frame, on screen and in the PNG, and the y-axis fits only what the bound leaves visible: data left of it does not stretch the y-axis, and where a `line`, a confidence band, an `area`'s stack or a `column` overlay runs across the bound, its value at the bound, where it meets the frame, is fitted instead, so no visible part of it is cut off. A pinned `yAxisPolicy.min` or `max` still wins, an `annotations.yAxis` line still widens the y-axis as it does without a bound, and on a small-multiples figure that shares its y-axis every pane is fitted this way, and a pane with nothing left visible does not widen the shared y-axis (nor, under a filtering title selector, does a selection with nothing left visible). The bound is hard, and nothing is drawn or hovered past it: an `annotations.xAxis` marker left of it does not widen the axis and is neither drawn nor keyed in the legend; an `annotations.points` callout left of it is not drawn; an `annotations.bands` band is cut at it, and one wholly left of it is neither drawn nor keyed; an [x-axis rug](#x-axis-rug) interval is cut at it, and one wholly left of it is not drawn; an `area`'s `projected_field` fade stops at it; and the hover crosshair of a `line` or `area` chart, small-multiples echo included, does not snap to an x left of it. The x-axis is never reversed: `min` greater than or equal to `max` is a validation error. A lone `min` right of all of the data still gives an ascending axis, with the left end at `min` and the right end past it; `tbl-chart validate` does not warn about it (its lone-bound warning covers `yAxisPolicy` only). On a small-multiples figure every pane draws the one x range, which keeps the bound; under `small_multiples.x_range: per-pane` every pane still keeps the bound, and an end with no bound fits that pane's own data. |
| `xAxisPolicy.max` | number \| string | Hard right end for a numeric x-axis: the counterpart of `xAxisPolicy.min`, with the same rules (on a `timeline`, the date the axis ends at). Set alone, the left end still fits the data, so `max: 60` over data from 3 to 72 gives 3 to 60, and the point at 72 is clipped and does not stretch the y-axis. A lone `max` left of all of the data gives an ascending axis with the right end at `max` and the left end below it. |
| `xAxisPolicy.tickCount` | integer | Numeric x-axis on `line`, `area` and `scatter` charts (a validation error elsewhere, as `min`): approximate target number of x-ticks, at least 1. Default: chosen from the chart's width. Labels that would stand under 8px apart are thinned as a value axis' are (see `yAxisPolicy.tickCount`), and one that would run past the chart's left or right edge starts or ends there. A validation error together with `x_ticks`, which places the ticks itself. |
| `x_ticks` | `data` \| array | `temporal`, `quarterly` or `numeric` x-axis: where the ticks go, in place of the ones the axis picks. **`data`** puts one on each x value in the data — on a figure, every pane's values, so all panes draw the same ticks, including where a pane has no data of its own — except under `small_multiples.x_range: per-pane`, where each pane, in either `mode`, takes only its own values. **A list** puts them on the values given, in the axis' own grammar: `"2001"` or `"2001-01-01"` (a bare number is a year) on `temporal`, `"2001Q1"` on `quarterly`, a number on `numeric`; a value outside the drawn range is dropped. Either way, labels that would overlap at the drawn width are thinned, so the ticks that remain still sit on data or listed values (one, at worst). On `temporal` and `quarterly`, and with `data` on `numeric`, the axis keeps every 2nd, 3rd, … value counting from the first. On `numeric` the first and the last of the values (with `data`, of those just kept) then stay while their two labels stand 8px apart, else the first alone; a value whose label would stand under 8px from either is dropped, and where the rest are still closer than that, only every 2nd, 3rd, … of them stays, counting from zero if the values are consecutive multiples of one step and from the first if not. `tbl-chart validate`, at the PNG export's width, and the browser console, at the page's, name the listed numbers dropped this way. Labels follow the axis' own rule, applied to the ticks that remain: when every one falls in January (on any day of it) they read as bare years; otherwise each reads as its month, with the year beneath any January one — labels carry no day, so a tick inside a month reads as that month alone, and ticks finer than a month repeat its name (in January, its year). A validation error on a `categorical` axis, a `histogram` and a `timeline`. |
| `x_order` | array | Categorical x-axis only: render order for the x-axis categories. Listed categories come first in this order; any unlisted ones follow in data-encounter order. **Order-only** — unlike `series_order`, it does *not* filter. Ignored off a categorical x-axis. |
| `category_order` | array | The same as `x_order`, under the name the dumbbell uses, and read wherever `x_order` is. When both are set, `category_order` is used and `x_order` ignored. A category it names that the x column lacks is a validation error naming `category_order`. |
| `x_labels` | object | Categorical x-axis: `{ <category>: "Display label" }` for the hover-tooltip header (lets the tooltip read more verbosely than the compact axis ticks). **It heads every hover CARD, and only a card** — so check which surface your chart hovers with. Cards that carry it: `dumbbell`, `dotplot`, and categorical-x `line` and `area` (standalone, and faceted wherever the card survives coordination — a dumbbell always does); the *band* card of a **stacked** bar, drawn at default settings where `barStack.netDisplay` resolves to a dot (by default, a stack with a negative value, a single-series one included though it draws no dot) and under an explicit `barStack.hover: "tooltip"`; and the band card of a plain/grouped `bar` or `waterfall` pane that is not coordinated — under `coordinated_cursor: false`, or a waterfall figure that resolves to a single pane. Where a chart draws no card there is no header to put it in: plain/grouped `bar` and `waterfall` hover with value pills standalone and in a coordinated pane, and a coordinated small-multiples pane replaces its card with the in-place cursor — except the two panes whose card IS the hover treatment: a `dumbbell`, and a **stacked** pane in tooltip mode, which keep their cards and coordinate a band echo only. That cursor's own category echo stays the **raw** category by design — it overlays the rendered axis tick, taking that tick's box, wrapping and rotation, and this field exists to read more verbosely than the tick. `test/hover-claims-defaults.test.ts` gates every case above, each at default settings apart from the one dial it names (`coordinated_cursor: false`, `barStack.hover: "tooltip"`). |
| `yAxisPolicy.min` | number | Hard floor for the y-axis, between -1e300 and 1e300 (validation rejects anything beyond). Set alone, it pins only the floor; the ceiling is still fitted to the data (up to 0 on bars, stacks, areas and waterfalls when 0 is above the floor, so all-negative bars under `min: -40` get [-40, 0]). A floor above all of the data still gives an ascending axis (see **Reversing the axis** below). On a reversed axis `min` is the numeric ceiling, which a reference marker beyond it can raise on some chart types (see **Markers beyond a pinned bound** below). |
| `yAxisPolicy.max` | number | Hard ceiling for the y-axis, between -1e300 and 1e300 (validation rejects anything beyond). Set alone, it pins only the ceiling; the floor is still fitted to the data (from 0 on bars, stacks, areas, waterfalls and histograms when 0 is below the ceiling). A ceiling below all of the data still gives an ascending axis (see **Reversing the axis** below). On an ascending axis a reference marker above it raises it on `bar`, `stacked`, `waterfall`, `dumbbell` and `area` charts, and under `autoWiden` on `line`, `scatter` and `dotplot` charts. On a reversed axis `max` is the numeric floor, which a marker moves only under `autoWiden` (see **Markers beyond a pinned bound** below). |
| `yAxisPolicy.includeZero` | boolean | When `true`, extend the fitted y-domain to 0. A pinned `min` or `max` still sets its own end, so only an end left unpinned extends; with both pinned it has no effect. |
| `yAxisPolicy.tickCount` | integer | Approximate target number of y-ticks. Default 5. Ticks whose labels would touch are thinned, on screen and in the PNG export, whether or not this is set: every second one stays, else every third and so on, with its gridline, counted from zero so that zero stays. Labels touch where they stand under 8px apart along a horizontal chart's axis, or where the lines of one stand under 4px from the next one's on a vertical axis. Ticks are thinned only where the text drawn is known without a further call to a hook: a horizontal chart's under a `tickLabel` hook, by the hook's text, and a vertical chart's not at all under one. |
| `yAxisPolicy.autoWiden.step` | number | `line`, `scatter` and `dotplot` only; every other chart type ignores it. When the data, an `annotations.yAxis` marker or an `annotations.points` callout lies past `max` (above it on an ascending axis, below it on a reversed one, where `max` is the numeric floor), move `max` out to the next multiple of `step`; where the value divided by `step` is too large to represent (a `step` tiny beside the value, e.g. `1e-320`), `max` moves to the value itself. `step` must be greater than 0 (validation rejects 0 and below). `min` is never widened. |
| `min_plot_height` | integer | A floor, in px, on the height of the **plot area**: the chart's height less its top and bottom margins, so the title, legend, note and source and the x-axis tick labels below the plot do not count toward it. At least 1. Wherever the engine picks the height (a live chart mounted without `height`, each pane of a small-multiples figure, and the PNG export), the chart is drawn taller until its plot area reaches the floor; a plot already that tall is unchanged, so it never shrinks a chart. On a horizontal `bar`, `stacked` or `dumbbell` chart it raises the height the rows give (a two-row stack can keep a 320px plot). In the PNG export, a floor taller than the plot the frame leaves grows the image past the frame, a `frame` with `fitRows` or `fillPanes` included. An explicit `MountOptions.height` wins: the chart is drawn at that height (see [`height`](#height)). So does `MountOptions.cardHeight`, on a live chart or figure (see [`cardHeight`](#cardheight)). A validation error on `timeline`, `treemap` and `statemap`, which size to their content. |

**Truncating the axis below the data.** When `min`/`max` cut into the data, **every chart type**
with a value axis (all but `timeline`, `treemap` and `statemap`, which reject `yAxisPolicy`) clips its marks to the plot frame: the geometry runs to its true crossing with the axis edge and
stops there. Nothing is dropped or clamped, so the shape resumes at the correct x when a series
re-enters the range — do *not* pre-clip the source data (that either fakes a plateau or reads as
missing data, and the chart's CSV download would ship the altered values). Value labels
and reference lines are deliberately **not** clipped: a half-cut label reads worse than
one sitting past the axis. A stack's net total or a waterfall's level that would cross the chart's edge at an
end `min` or `max` sets is not drawn, on screen or in the PNG export, and `tbl-chart validate` and the
browser console warn, naming it. One past the `min` end that fits inside the chart but lies on a category
name is drawn, with a warning. A dumbbell's gap label is not cut either, but is left out unless both its
dots are on the axis (see [Dumbbell options](#dumbbell-options), **Gap labels on a clipped axis**).

Note that `min`/`max` are **nice'd outward** to land on clean tick boundaries, so the rendered
ceiling can sit above the number you wrote (`max: 15` with 5 ticks renders a 20 ceiling) — clipping
only engages once the *nice'd* domain still cuts the data.

**Markers beyond a pinned bound.** On `bar`, `stacked`, `waterfall`, `dumbbell` and `area` charts, a
reference marker above the axis' numeric ceiling (`max`, or `min` on a reversed axis) raises the
ceiling to it so the marker stays in the frame, whether one bound is pinned or both: bars under
`max: 20` with a marker at 40 get [0, 40]. The markers that count are `annotations.yAxis` lines on a
vertical chart, and `annotations.xAxis` lines on a horizontal bar, stack or dumbbell, whose value axis
is x (validation rejects `annotations.yAxis` there; see [Annotations](#annotations)); on an `area`,
`annotations.points` callouts and `column` overlays count too. On these types a pinned numeric floor
(`min`, or `max` on a reversed axis) never moves for a marker. On `line`, `scatter`, `dotplot` and
`histogram` charts a marker beyond a pinned end does not move it, with one exception: under
`autoWiden` (`line`, `scatter` and `dotplot` only) an `annotations.yAxis` marker or an
`annotations.points` callout past `max` moves `max` as data past it does, out to the next multiple of
`step`. `min: 0, max: 40, autoWiden: {step: 10}` with a marker at 60 gets [0, 60]; reversed,
`min: 40, max: 0` with a marker at -20 gets [40, -20], since `max` is then the numeric floor. `min`
never moves for a marker on these types.

A line leaving the frame is honest but easy to misread as the end of the series, so pair a truncated
axis with a note or an `annotations.yAxis` marker at the ceiling.

**An axis with no span.** When every value of a bar, stacked, area, waterfall or histogram chart is 0,
the value axis runs from 0 to 1 and no bar, bin or area is painted. `min` equal to `max` opens the
same way on these types: the axis runs from that value up by 1, then nice'd outward. In a `shared`
small-multiples figure, an all-zero waterfall, histogram or area pane takes the axis of the panes
beside it.

**Reversing the axis.** Set `min` **greater than** `max` to flip the value axis, so the numerically
lower value sits at the top: `yAxisPolicy: { min: 0.0, max: -3.0 }` puts `-3.0` at the ceiling and
`0.0` at the floor. Use it for indices where more-negative is worse (CFNAI, output gaps) and the
conventional reading is "down is bad, so draw it up."

Reversal works on **every chart type** with a value axis, and on the value axis wherever it lives. `min` is the axis'
NEAR edge — the bottom on a vertical chart, the left on a horizontal one — and `max` is the far edge,
so reversing moves the numerically lower value to the top (vertical) or the right (horizontal). On
horizontal bars that means negative data grows left-to-right from a zero line at the left, the mirror
of its ascending layout. Both bounds must be pinned: `min` alone, or `max` alone, is read as
ascending, on every chart type and even when the bound lies past all of the data. The pinned end
stays at the bound (then nice'd outward, as above; a marker above a lone `max` can raise it, see
**Markers beyond a pinned bound**) and the open end lies past it. The open end is
otherwise fitted as on any axis: data, a 0 base, value-label headroom and reference markers beyond
the bound all reach it, and where none does the engine places it past the bound itself. On a
small-multiples figure in the default `shared` mode that is decided for the figure's one axis, not
per pane: the panes are fitted together, and the engine places the open end itself only when no pane
has anything on the open side. A pane whose data all lie on the other side of the bound (below a lone
`min`, above a lone `max`) moves the shared axis only through a marker that raises its pinned end, or
through what it holds on the open side of the figure's pinned end: data, a 0 base, value-label
headroom, or a reference marker, callout or `column` overlay scoped to it with `facet`. With none of
these it leaves the axis the other panes set unchanged.
`tbl-chart validate` warns when a lone `min` is above every value in the data, or a lone `max` below
every value (on a histogram, every bin height; on a small-multiples figure, per pane, naming it). A
value exactly on the bound does not count as past it. The warning describes the data, not the
drawing: `autoWiden`, for one, can still widen the axis over that data.
It also warns, in the chart's opening view, of each `bar`, whole `stacked` bar or `waterfall` step that
runs past a pinned end of the axis and is cut there, naming the bars and the bound: one warning for
each end, and none for a chart or pane where every value is past a lone bound and has the warning above.

A reversed axis is a scale flip and nothing more, so the rest of the engine follows it:

| | Behavior |
|---|---|
| Ticks and gridlines | Run top-to-bottom in descending order. |
| Zero baseline | Still drawn whenever the domain straddles zero. |
| `shading` baselines | Close on their threshold, not on the frame edge. |
| Reference markers, `annotations.points` | Where they fold in (see **Markers beyond a pinned bound**), one beyond the numeric ceiling — `min` here — raises it; the numeric floor, `max`, never moves for one, except under `autoWiden` on a `line`, `scatter` or `dotplot`, where a marker or callout below `max` lowers it as data does. |
| Clipping | Engages only on real overflow, in either direction. |
| Value labels | Stay clear of the mark's end, on whichever pixel side that now is. |
| `autoWiden` | Extends `max` only, which here is the numeric floor: data, a marker or a callout below it lowers it. Data above `min` does not move `min`. |
| Small multiples | The one shared domain stays reversed across every pane. |
| Bars, stacks, histograms, waterfalls | Still grow from zero; on a reversed all-positive domain they hang from the ceiling. |

### Series

The series **column** is set via `columns.series`. These options reference the series **keys**
(the values in that column).

| field | type | notes |
|---|---|---|
| `series_order` | array | Render order. **Also an inclusion filter** — when it lists at least one series, only listed series render (an empty `series_order: []` filters nothing). On an area chart it is also the bottom→top stack order. **A stacked bar chart does not stack in `series_order`:** each category's segments stack in the order that category's rows appear in the data, and `series_order` sets which series draw, the legend order and the colours. To set a stacked bar's stack order, use `barStack.stackOrder` (see [Bar / stacked-bar options](#bar--stacked-bar-options)). Without it, the per-segment `valueLabels` assume each category's rows arrive in `series_order`, so in a category whose rows arrive in another order a label can be drawn inside a segment it does not name. **A treemap is the exception:** there it neither filters nor orders the layout — every group draws, largest first — and only sets the groups' hue order and breaks ties between equal group totals (see [Treemap options](#treemap-options)). Entries must be unique: a series listed twice is a validation error naming it. |
| `series_colors` | object | `{ <seriesKey>: color }`. Overrides palette assignment. `color` is a palette name or a CSS color (see [Colors](#colors)). On a treemap the key is a group, and the colour picks that group's hue family or, off the hue ramps, fills its tiles as written (see [Treemap options](#treemap-options)). |
| `palette` | string | `extended` is the only value. Series 15 and on take hues the engine computes instead of repeating the palette's light tier; series 1–14 keep their colours. Absent, the palette is unchanged. Any chart type whose series take palette colours in order, small multiples, timelines and treemap groups included. See [Palette](#palette). |
| `series_ramp` | string | A hue: `blue`, `amber`, `violet`, `green`, `red`, `rose`, `russet` or `grey`, or an alias (`purple`, `pink`, `yellow`, `brown`, `gray`). The series take evenly spaced shades of that hue, lightest first, in `series_order` (without it, in the order the series first appear in the data). See [Palette](#palette). |
| `series_groups` | array | `[{ label, series, color? }]`. Line and scatter charts only. Collapses many series into one legend row per group, drawn in one colour beneath the other series. See [Series groups](#series-groups). |
| `series_patterns` | object | `{ <seriesKey>: hatch }` — a **texture** for the series' fill, alongside its color. Filled chart types only (`bar`, `stacked`, `area`, `histogram`, `waterfall`); rejected elsewhere. See [Series textures](#series-textures). |
| `series_styles` | object | `{ <seriesKey>: { dashed: true, bold: true } }`. Two flags, each optional, and they combine. `dashed` draws a line series dashed throughout. `bold` draws a line series at 3px instead of 2 and paints it over every line that is not bold, except that a bold `series_groups` member stays beneath every series not in a group (see [Series groups](#series-groups)); its legend key is drawn heavier too, in the PNG export as well. `bold` is for `chartType: line` only (small multiples included): `bold: true` on any other chart type is a validation error. |
| `series_labels` | object | `{ <seriesKey>: "Display name" }`. Lets the CSV use short keys while the legend/tooltip show full names. |
| `bar_color` | color | **Single-series bar charts only.** The one series' bar fill, resolved through the palette. A first-class replacement for the `series_colors: {"": color}` idiom — that idiom still works; `bar_color` wins when both are set. Ignored on multi-series (grouped) bar charts. With `highlightSeries`, `bar_color` replaces the base color only — a non-highlighted series still dims. |
| `category_colors` | object | **Single-series bar charts** (both orientations) **and waterfalls**. `{ <xCategory>: color }` — per-category fill override, e.g. a distinct color for one "Total" category while the rest keep the base fill (`bar_color` or series color; on a waterfall, its step color — see [Waterfall options](#waterfall-options)). Unlisted categories are unaffected. Ignored on multi-series (grouped) bar charts. Validation flags any key not found in the x column. |
| `category_legend` | boolean | Where `category_colors` paints, a single-series `bar` and a `waterfall` (`true` on any other chart type, or without `category_colors`, is a validation error, and so is a `bar` whose data draws two or more series, which ignores `category_colors`): a legend row for each `category_colors` entry whose category the chart draws a bar for, in the order the categories are drawn (`x_order` included), named by the category and keyed by a chip of its colour. An entry for a category the data lacks, a bar with no value, a waterfall `skip` step, or a waterfall step with a blank value (a bar of no height; a blank `total` draws the running total, and keys it) draws no row. On screen the rows hover and pin like series rows: hovering or focusing a row lights the bars of its category and dims every other bar (also when it is the only row), and clicking it pins that until it is clicked again; pins combine. The PNG export draws the rows as plain keys. `legend: false` hides them with the rest of the legend. Default false. |

### Series groups

`series_groups` draws many series as one: each group's members take one colour, are drawn beneath
the other series and share a single legend row. For example, every industry in grey behind a bold
black overall line, with a legend of two rows (Overall, Industries):

```yaml
series_colors: { Overall: black }
series_styles: { Overall: { bold: true } }
series_groups:
  - label: Industries
    series: rest
```

Each group has a `label` (its legend row; it may not be empty), a `series` and an optional `color`.
`series` is a list of series keys, or `rest`: every series that no other group lists and that has
no `series_colors` entry. A series with its own `series_colors` entry, like `Overall` above, is
therefore never pulled into `rest`. `color` is a palette name or a CSS color, as in
`series_colors`, and an unresolvable one is a validation error; without it the group is drawn in
the light grey `#BBBBBB`. `series_groups` is for `chartType: line` and `scatter`, small multiples
included; on any other chart type it is a validation error.

- **Colour.** Every member is drawn in its group's colour. Members take no palette position: the
  series outside the groups are coloured as if the members were absent, so two ungrouped series
  listed after ten members take the first two palette colours. With `series_ramp`, members take no
  shade either.
- **Drawing order.** On a line chart each member's line is drawn beneath the line of every series
  not in a group, and with `points: true` its markers beneath theirs. A `bold` member is drawn at
  3px in its group's colour, above the other members and still beneath the ungrouped series. On a
  scatter chart a member's markers are drawn beneath every ungrouped series' markers.
- **Legend.** Each group has one row, after the rows of the series not in a group, in
  `series_groups` order (a right-hand legend lists the rows in reverse, so there the group rows
  come first). Its key is drawn in the group's colour: a line on a line chart, a dot on a
  scatter chart, or a colour chip when the scatter chart's shape legend is separate. A group with
  no member in the data, or none that `series_order` keeps, has no row; a group with one member
  present keeps its row, even when that member is the chart's only series (a lone series otherwise
  draws no legend row). A group's key is drawn bold when every member present is `bold`. Members
  have no row of their own, and the PNG export draws the same rows.
- **Selection.** Hovering or clicking a group row highlights or pins all its members together, and
  clicking a member's line in the chart pins its group's row. `onLegendSelect` reports the member
  series keys, never the row's own key.
- **Hover card.** The card still lists each member on its own row, under its `series_labels` name,
  with a key in the group's colour.
- **Small multiples.** The figure legend has the group row, and the members are drawn in the
  group's colour in every pane.
- **Title-selector accent.** A member keeps its group's colour when a coloured title selector
  re-colours a single-series chart or pane, live and in the PNG export.

A series may be listed in only one group, at most one group may use `rest`, and every listed series
must exist in the data; each is a validation error. A listed series may not also have a
`series_colors` entry (the pair is a validation error naming both fields). A group's legend row is
keyed `group:<index>` (the group's position in `series_groups`, counting from 0), so while
`series_groups` is set a data series key of that form, such as `group:0`, is a validation error.

### Colour scale (`color_scale`)

`color_scale` maps each value to a shade of one or two house hues. It is used by
`chartType: statemap`. The same fields are accepted as `map.color_scale` and in a menu option's
`patch.color_scale`, and every rule below applies wherever the scale appears. On any other chart
type, `color_scale` and a menu option's `patch.color_scale` are validation errors.

| field | type | notes |
|---|---|---|
| `color_scale` | object | `{ type?, hue?, hues?, midpoint?, classes?, breaks? }`. Every field is optional. |
| `color_scale.type` | string | `sequential` (default): one hue, light to dark. `diverging`: two hues either side of `midpoint`. |
| `color_scale.hue` | string | Sequential only. A hue from the `series_ramp` list: `blue` (default), `amber`, `violet`, `green`, `red`, `rose`, `russet` or `grey`, or an alias (`purple`, `pink`, `yellow`, `brown`, `gray`). |
| `color_scale.hues` | array | Diverging only. `[below, above]`: the hue for values below the midpoint, then the hue for values above it, from the same list. Default `[amber, blue]`. |
| `color_scale.midpoint` | number | Diverging only. The value the two hues meet at. Default `0`. |
| `color_scale.classes` | integer | The number of classes, from `3` to `7` (default `5`). Every scale is stepped: there is no smooth (continuous) scale. |
| `color_scale.breaks` | string or array | `quantile` (default), `equal`, or a list of 2 to 6 break values in ascending order. |

- **Classes.** A value falls in the class that runs from its lower break (inclusive) to the next
  break (exclusive). `quantile` aims at an equal share of the values in each class: 51 different
  values in 5 classes give classes of 10 or 11. Equal values always share a class, so ties can make
  the shares unequal. On a sequential scale, `equal` splits the range from the lowest value to the
  highest into classes of equal width. A list sets the breaks itself: `[0, 10, 20]` gives four classes
  (below 0, 0 to 10, 10 to 20, 20 and above). With a list, `classes` may be left out; when given, it
  must be one more than the number of breaks.
- **Shades.** A sequential scale of n classes takes the shades `series_ramp` gives n series,
  lightest for the lowest values, so every shade is a tonal tier: 3 classes are tiers `100`, `400`
  and `700`; 5 are `100`, `300`, `400`, `600` and `700`.
- **Few distinct values.** On a sequential scale under `quantile`, when there are no more distinct
  values than classes, each distinct value is a class of its own: three distinct values in 5
  classes give 3 classes, one per value, and values that are all equal give a single class in tier
  `400`. With more distinct values than classes, breaks that coincide (many equal values) are
  merged, so the scale can have fewer classes than `classes` asks for. On a sequential scale under
  `equal`, every class of the split is kept, even one no value falls in, unless all values are
  equal, which gives a single class in tier `400`. On a diverging scale under `quantile` or
  `equal`, breaks that coincide are merged on both sides alike, so the two sides keep the same
  number of classes. A list of breaks keeps every class, even one no value falls in.
- **Diverging.** A class wholly below the midpoint takes a shade of `hues[0]`, a class wholly above
  it a shade of `hues[1]`, darkest farthest from the midpoint, and a class with the midpoint
  strictly inside it is neutral grey (tier `grey-50`). A value on a break belongs to the class
  above it, so a class whose lower break is the midpoint is wholly above it. Each side takes the
  shades a sequential scale with that side's class count takes. A list of breaks follows this rule
  as written: around a midpoint of 0, `[-5, 5, 10]` makes the class from -5 to 5 neutral, and
  `[0, 5, 10, 20]` has no neutral class. Under `quantile` or `equal` the breaks are symmetric about
  the midpoint. With an odd class count the middle class is neutral and holds every value equal to
  the midpoint: 5 classes are `hues[0]` `700` and `100`, grey, `hues[1]` `100` and `700`. With an
  even count the midpoint is a break, no class is neutral, and a value equal to the midpoint takes
  the lightest `hues[1]` shade. With `quantile` or `equal` breaks, when every value equals the
  midpoint, or there are no values, the scale is instead a single neutral class, whatever the count;
  a list of breaks keeps every class. `quantile` places the breaks at
  quantiles of the values' distance from the midpoint; with
  an odd count, if so many values sit at the midpoint that the middle class's quantile is 0, the
  middle class instead reaches half way to the nearest value off the midpoint, and an outer break
  that would not lie beyond it is dropped. `equal` gives every class the same width, across the
  range that reaches as far either side of the midpoint as the value farthest from it.
- **Text on a shade** is white or the heading colour `#1A1A2E`, whichever differs more from it in
  lightness (100 times the square root of the colour's relative luminance: black is 0, white 100).
- **No value.** A value that is not a finite number takes no shade and does not count toward the
  breaks. Such a shape is drawn in the no-data style: fill `#F6F7F9` with a dashed `#767676` outline
  (at least 3:1 on white).
- **Legend.** The legend is one stepped bar: a segment per class in the class's shade, lowest
  first, all of one width and side by side, a class no value falls in included. With no values at
  all there is no bar under `quantile` or `equal` breaks, only the `No data` swatch; a list of
  breaks keeps its bar. Labels sit under
  the bar at the class boundaries. Under `quantile` or `equal` breaks every break is labelled, and
  so are the bar's two ends, with the lowest and highest value (on a diverging scale the ends sit
  as far either side of the midpoint as the value farthest from it). A list of breaks labels its
  break values only, since its lowest and highest classes are open. The end labels sit flush with
  the bar's ends and each break's label is centred on its break. A break that would read the same
  as an end (a top class holding one value) is labelled at the end only, and a single class whose
  values are all equal has one label, its value. Labels sit on one row and never come within 8px
  of each other: a segment is as wide as its labels need, from 40px to 120px, and narrower (down to
  12px) where the legend has less room, labels reaching past the bar's ends included. The legend's
  two end labels (the bar's ends; with a list of breaks, its first and last break) and a single
  class's one label are always shown, at every width, on screen and in the PNG export; end labels
  too long to sit side by side run on, the higher just right of the lower. Any other break's label
  is left out only where it would come within 8px of an end or of another label: a diverging
  scale's midpoint, when it is a break, is kept first, then the legend shows the most other breaks
  that fit (a wide label is left out rather than two narrow neighbours). A break label that would
  reach past the legend's width is left out, so the legend is no wider than the width it has
  unless its two end labels side by side, or a single class's one label, are wider. On screen,
  pointing at or focusing a segment shows that class's lower and upper bound under the bar, in
  bold dark type, even where the legend left one out (a list of breaks' lowest and
  highest classes have one bound each; the no-data swatch has none). The two bounds stay inside the
  legend, which on screen widens where they are wider side by side. A label the bounds would cover
  or crowd hides until the pointer or focus leaves; the PNG export shows the labels at rest. Where two
  different numbers in the legend would read the same, it shows up to three more decimal places
  (under `axis_units` or `axis_decimals`, as many as they need) until they differ. A no-data swatch, when the legend has one, sits on the bar's row after it, as
  tall as the bar and top-aligned with it, in the no-data style with a dashed outline, its label
  beside it.

Each of these is a validation error: `classes` that is not a whole number from 3 to 7 (`continuous`
included); a list of breaks that is not in strictly ascending order, has fewer than 2 or more than
6 values, or disagrees with `classes`; `hue` on a diverging scale; `hues` or `midpoint` on a
sequential one (the default type); `hues` naming the same hue twice (an alias counts as its hue) or
naming `grey`/`gray`, since the midpoint is grey; and a hue off the list.

### Annotations

A single `annotations:` block holds all four annotation kinds. (The legacy `xAxisPolicy.markers`,
`xAxisPolicy.bands`, and `yAxisPolicy.markers` fields are still accepted and mean the same as
`annotations.xAxis`, `annotations.bands`, and `annotations.yAxis` respectively — prefer
`annotations`.)

| field | type | notes |
|---|---|---|
| `annotations.xAxis` | array | **Vertical** reference lines. Each `{x, label?, value_format?, style?, color?, strokeWidth?, labelSide?, labelPosition?, labelDx?, labelDy?, legend?, legend_group?, facet?}`; `x` required. `style` is `dashed` (default) \| `solid`. Two label controls: **`labelSide`** = which *side of the line* (`left`\|`middle`\|`right`, default right); **`labelPosition`** = *where along the line* relative to the x-axis (`top` default, auto-staggered \| `middle` \| `bottom`). `labelDx`/`labelDy` are px nudges — **`+labelDx` = right, `+labelDy` = up**. The label is fitted to the svg, at every `labelPosition`, on screen and in the PNG export. A label outside a cluster (below) that fits on one line inside the svg (judged by Figtree's glyph advances at the label's size) stays on one line, drawn as written, unless (at `labelPosition: top`) the auto-stagger would push it below the top row and its two-line form can sit on a higher one: then it wraps. A label outside a cluster that would run past either edge of the svg on one line wraps too and, if it still would, moves to the other side of its line; one too wide for either side is pinned just inside the edge it would cross (the right one if both). Wrapping applies only to a label estimated wider than 120 px: it breaks at a word boundary into two lines, the first up to 120 px and the second the rest, and the stagger reserves both rows. A label with its own `\n` is not re-wrapped; the stagger reserves one row per line, as wide as its widest line. **Nearby labels are placed as a set.** At `labelPosition: top`, labels with no `labelSide` or `labelDx` of their own that would collide on one line on the same side of their lines, or that collide as placed one by one, form a cluster, and every cluster of two or more is laid out as a set: every label on the same side of its own line, on one line or wrapped, in rows in the order of the lines, each label on the first free row at or below the earlier labels it would collide with. Of the layouts that stay inside the plot's left edge and the svg's right edge it takes the cheapest, the criteria **weighed** together, not ranked: each row the cluster takes costs 10, each wrapped label 6, each other marker line a label crosses 3, and the left side of the lines 1, so enough crossed lines outweigh a row. Of layouts of equal cost it takes the one whose labels sit higher. It puts labels on both sides only when no one-side layout fits, each change of side between neighbours costing 25. A cluster of more than six labels is tried only all on one line or all wrapped, and never on both sides. When no layout fits, the cluster's labels are placed one by one as above, so they may end up on both sides. On a vertical chart the staggered labels also keep off the text of a `middle` or `bottom` label, wherever `labelDy` puts it, and off a `top` label its author moved with `labelDy`, which is moved from the row the stagger gave it. Like the stagger, the fitting needs the rendered width; a horizontal chart's value-axis marker label is fitted to the svg in the same way (wrapped, moved to the other side of its line, or pinned inside the edge). There an automatic `top` label stands above the rows, including all wrapped or author-broken lines. **A `top` label with no `labelDy` (and, on a horizontal chart, no `labelDx`) keeps 4px clear of every bar and of a stack's net dots**, its white halo included, on screen and in the PNG export. On a vertical `bar`, `stacked`, `histogram` or `waterfall` chart the value axis runs on until the bars under or beside the label end below it; band labels do the same. Panes on one shared axis all run on together. Where `yAxisPolicy` pins that end or the axis is reversed, the label can lie on a bar, and `tbl-chart validate` warns of it. On a vertical `line`, `area`, `scatter`, `dotplot` or `dumbbell` chart a `top` label with no `labelDy`, or a band's label, whose letters would cover a line, an area's edge, a dot or a dumbbell's stem makes the value axis run on in the same way, until that mark ends 4px below the label; one that covers none moves nothing. Where the axis is pinned or reversed the label stays on the mark, and `tbl-chart validate` warns of it. **A label whose text lies wholly on a filled mark** (a bar, a stack, a histogram's bins, a waterfall's step or an `area`'s bands), such as one at `labelPosition: middle` on its category's bar, prints without the white halo in the ink that reads there: white or the heading color, as a callout inside a bar does, or its own `color` where that reads. Over several colors none of which suits them all (that ink differs in lightness by less than 42 from one of them), it keeps the halo unless the ink is white, as a held callout does. `validate` warns where no ink reads, or where its own `color` is not used. This holds for the labels of `annotations.yAxis` and `annotations.bands` too. A label only partly on a fill keeps its color and its halo. On a horizontal chart every `top` label without `labelDx` or `labelDy` stands above the rows with its line, whether or not a bar is beneath it. An existing collision or bar-clearance lift that already puts the label's halo above the row is kept. Otherwise its last baseline rises to 8.69px above the top of its first row (the usual top anchor raised 11px), leaving at least 4px between the halo and the row; value ticks above the rows add their row height to that new rise. **Overlapping automatic `top` labels use the same stack above the rows**, on screen and in the PNG export. They are laid out as a set by the costs above, with these differences: rows count up from the first bar, so of labels on the right of their lines the rightmost line's is lowest, and of labels on the left the leftmost line's; a label with its own `labelSide` or `labelDx` joins the set and keeps that side or horizontal nudge (an explicit `labelDx`, including zero, suppresses only the new default rise); a label with its own `labelDy` keeps that exact offset from its row and the others clear it, as they do a `middle` or `bottom` label that reaches up to where `top` labels stand, lifted there by `labelDy`; a crossing is a line passing another label on its way up; and each stacked label's line is carried up beside it. A line carried up, as wide as it is painted, keeps 1.5px off the text of every other `top` label, one with its own `labelDy` included, and of such a `middle` or `bottom` one. Where that layout would bring one nearer, the set is laid out again with other sides for the labels that have no `labelSide` or `labelDx` (every combination, or for more than six such labels all right and all left), and takes the layout whose lines cross the fewest labels, then the lowest one. A line that still crosses a label is cut round it. The room comes from above the rows: the chart grows taller by what the stack needs and the rows keep their height, unless the host fixes the chart's height or a framed export fits its rows (`frame.fitRows`), where the rows give way. Horizontal panes all leave the same room, so their rows stay level; automatic top labels use one shared stack per home row, reserving each label's largest fitted line count across the panes and at least its highest required standalone first-baseline rise; pane-local stack tiers are not added again. Labels are matched by their original index in the author's annotation list and home row, before facet filtering; separate entries with identical text remain distinct. In that stable key order, labels whose horizontal boxes are separated by at least 6px in every pane they share can use the same tier. The shared tiers are computed once, then their room is measured once. At a host-fixed pane height, extra top and section-gap room cannot exceed the historical pane-local allowance (without the new default rise), and together take at most half the original plot height. Additional tiers share the highest baseline that fits; `validate` warns that labels overlap there. A label taller than that room keeps its standalone bar clearance and can extend above the SVG. `legend_group` gives several markers one legend row and keeps their labels in the frame (see [Keying annotations in the legend](#keying-annotations-in-the-legend-legend-true)). On a **horizontal** `bar`, `stacked` or `dumbbell` chart (a dumbbell with `orientation` omitted is horizontal), whose value axis runs along x, an `xAxis` marker with a numeric `x` renders as a vertical rule on the value axis; a non-numeric `x` draws nothing there. On a vertical chart with `xAxisType: categorical`, `x` names a category and the line draws at that category's centre: the middle of its bar, of its group on grouped bars, or at its point on a categorical line. There the line and its label draw over the bars and lines, not under them. There an `x` that is not one of the x column's values is a validation error (an unquoted number such as `x: 1996` reads as `"1996"`). |
| `annotations.yAxis` | array | **Horizontal** reference lines. Each `{y, label?, value_format?, style?, color?, strokeWidth?, labelSide?, labelPosition?, labelDx?, labelDy?, legend?, facet?}`; `y` required. Two label controls (the axes swap vs. xAxis): **`labelSide`** = which *side of the line* (`top` default \| `middle` \| `bottom`); **`labelPosition`** = *where along the line* (`left` \| `middle` \| `right`, default right). `labelDx`/`labelDy` are px nudges — **`+labelDx` = right, `+labelDy` = up**. On a vertical `bar`, `stacked` or `waterfall` chart and on a `histogram`, a label that would stand on a bar or a stack's net dot, or within 4px of one, moves along its line, on the same side of it, to the end of the line past the last bar if it fits there, else to the nearest clear place to the left, off the other reference lines' labels too. If there is none, the right margin grows until the label fits past the last bar, though the plot keeps at least half its width; the panes of a figure all take the same right margin. Past that limit, or where another reference line's label stands there, the label stays where it was, and `validate` warns. On these bar charts a label with `labelPosition`, `labelDx` or `labelDy` set stays where that puts it, with no warning. On a vertical `line`, `area`, `scatter`, `dotplot` or `dumbbell` chart, on any x-axis type, a label with none of those three controls set whose letters cover a data line, an area's top edge, a dot or a dumbbell's stem slides along its own line, on the same side. It tries 2px left, 2px right, 4px left, 4px right, and so on, taking the nearest tested place where its estimated box, including the white halo, fits inside the plot and is at least 4px clear of the marks, with no overlap of settled callout, vertical-reference, band, series-end, overlay or dumbbell-gap text, value ticks, or another horizontal reference label already placed, held by its author or clear at its default. Band and vertical-reference labels settle first, then callouts, then covered horizontal defaults. Overlays settle around those positions; if a moved horizontal label still meets overlay text, it searches again around the settled overlays, whose positions are retained; area edges follow the drawn stack order, including legend restacking. If no stretch on its own side is clear and `labelSide` is unset, it tries below the line using exactly the `labelSide: bottom` geometry, first at the original horizontal position, then 2px left, 2px right, 4px left, 4px right, and so on, with the same clearance and text obstacles. An explicit `labelSide` never flips. It never grows a margin or falls back to less clearance. If neither permitted side has a clear place it stays at its original position and side and `tbl-chart validate` and the live chart warn once per distinct label and pane; a label whose letters cover no mark stays unchanged. A label with `labelPosition`, `labelDx` or `labelDy` set (including zero) stays where that puts it, with no data-overlap warning. `labelSide` alone still allows sliding. This placement runs on screen and in the PNG export from each render's plot dimensions; different sizes can give different places. Rejected by validation on a horizontal `bar`, `stacked` or `dumbbell` chart (a dumbbell with `orientation` omitted is horizontal), as is `yAxisPolicy.markers`: there the value axis runs along x, so a value-axis reference line is an `annotations.xAxis` marker. |
| `annotations.bands` | array | **Shaded** vertical x-regions. Each `{start, end, label?, color?, legend?, rug?}`. The label sits at the top of the band, starting 6px inside its left edge; one that would run past the svg's right edge moves left until it ends inside it, on screen and in the PNG export (this needs the rendered width). Band labels and `top` reference-line labels are staggered together, on every type of x-axis, so none prints over another. On a `temporal` axis whose data is annual (every point on 1 January), a band covers its years whole: it runs from six months before `start` to six months after `end`, so `start: "2020"`, `end: "2020"` is one year wide and centred on the 2020 point, and `"2016"` to `"2017"` covers both years. The padding stops at the ends of the drawn axis and never widens it. On any other axis a band runs from `start` to `end` exactly. A band's x-axis rug block (`rug: true`) covers the same span as the band. |
| `annotations.points` | array | **Callouts** at a data coordinate. Each `{x \| point, label, y?, series?, value_format?, color?, dx?, dy?, position?, connector?, maxWidth?, facet?}`; `label` plus exactly one of `x` / `point` required. Callouts are not drawn, however placed, on **horizontal** grouped bars (a horizontal `bar` with more than one series, and [horizontal panes](#horizontal-panes) too narrow to stand side by side that fold into grouped bars), and `tbl-chart validate` warns of them; on vertical grouped bars `x` names the group and `series` the bar in it; a `timeline`, `treemap` or `statemap` rejects `annotations`. `point` (scatter only) names the `columns.point_label` cell of exactly **one** row, which supplies the callout's `x` and `y` — zero or several matching rows are validation errors, never a silent first match — and excludes `y` and `series`. Omit `y` and give `series` to snap to that series' value at `x` (the cumulative stack top on area charts). `series` must name a series in the data, with or without `y` (a chart with no series column has the one series `""`); any other value is a validation error. On a horizontal `bar`, `stacked` or `dumbbell`, `x` names the row by its category value in the data and `y` is the value along the axis; a category that repeats under several sections gets the callout on each of its rows. `label` may carry `{value}` and the row tokens `{point_label}` / `{x}` / `{series}` (below). A **leader** joins a label that stands away from its point to that point: a plain line in the callout's colour with **no arrowhead**, from 2px off the label's box (one 13px row per line, as wide as its text), where the line toward the point leaves it, to the point itself, or to just clear of the marker drawn there (2px off a `scatter`, `dotplot`, `dumbbell` or `line` marker, and never nearer than 6.6px to its centre; on a numeric or date x-axis a callout with its own `dx`, `dy` or `position` stops 6.6px from the marker's centre whatever its symbol, which is just inside the tip of a triangle, diamond or star). On a `line` chart without `points: true`, a leader whose point lies on a line, or within 6.6px of one, ends in a **marker** on that line, a dot like the ones `points: true` draws (always a circle) in that line's colour whatever the callout's `color`, and stops 6.6px from its centre. The marker sits at the callout's point where that is on the line; from a point just off it, at the line's data point within 6.6px of the nearest place on the line, or at that place where there is none. Several leaders to one place share one marker, and a callout with no leader gets none. Where the chart draws its own dot that near (`points: true`, or a point with a blank on each side), the leader ends there, and no second one is drawn. A leader whose point is on no mark ends in a small dot, 4px across, at the point. The marks are a marker (one the chart draws: a row `shape_order` or `series_order` leaves out has none), a stack's net dot, a `line` chart's line within 6.6px, and, within 3px, a bar, bin or filled area, an `overlays` line, and an `annotations.xAxis` or `annotations.yAxis` line; gridlines, the axes and shaded bands and ribbons are not. Where that leaves nothing to draw there is no line: a one-row label straight above or below a scatter marker by 15.1px or less has none. With `connector` omitted, a callout the engine places gets a leader wherever placement moves its label out past the places that touch its point, on a mark or over open space (not on a `bar`, `stacked`, `histogram` or `dumbbell`, which place callouts by the rules below, nor past a `waterfall`'s printed level). A `position` callout that has to move gets one only where its point is on a mark: within 3px of a `scatter`, `dotplot` or `dumbbell` marker or a `line`'s `points` marker, or within 6.6px of a `line` chart's line. `connector: true` gives any auto-placed callout one when its label is moved out (except on a vertical `bar` or `stacked` chart and on a `dumbbell`, where an auto-placed callout never has one, and past a `waterfall`'s printed level), draws one for a callout with its own `dx`, `dy` or `position` too, and sets the default offset over open space to **12px above the point** instead of 6px. `connector: false` never draws one. A label touching its point's marker, or still at its default offset, needs no leader and draws none. Where the size of the render is unknown, a `connector: true` callout with its own `dx`, `dy` or `position` marks its point with a small dot instead. `color` defaults to the **colour of the series the callout belongs to** — the row a `point:` matched, or the series a `series:` callout snapped to — so the label reads as part of the data it names: that colour itself where it differs from white by 42 or more in lightness (100 times the square root of the colour's relative luminance, so black is 0 and white 100), else a darker shade of it, the lightest tier of its hue that reaches 4.5:1 on white (amber `#E69F00` prints as `#985E00`). Its leader and dot keep the series' own colour. Give `color` explicitly to differ from it; it is drawn as given, without the white halo where it differs from white by less than 42. A plain `x` + `y` callout has no series to inherit from and stays the neutral annotation colour. `dx`/`dy` nudge the label — **`+dx` = right, `+dy` = up**. **`position`** (`above` \| `below` \| `left` \| `right`) puts it on that side of its point instead, its text's near edge 2px beyond the marker drawn there on that side (a `scatter` or `dotplot` marker, a `line`'s `points` marker or a `dumbbell` dot: its symbol at the radius the chart or pane draws, the widest symbol the chart draws when the callout names no row or series), and never less than 6.6px from the point's centre (the clearance placement keeps from a marker, which a round scatter marker gives exactly), so the text clears a triangle's, diamond's or star's tip as it does a circle: centred on the point for `above`/`below` (a label of several lines keeps the gap at its near edge), on the point's line for `left`/`right`, anchored by the edge facing the point. `position` with `dx` or `dy` is a validation error. At that gap a connector has no room for a shaft, so none is drawn unless the frame hold below moves the label away. **Placement.** A callout without `dx`, `dy` or `position` is placed by the engine, given the rendered width and height, on every chart but a `bar`, `stacked`, `histogram` or `dumbbell` (below). Over open space or a marker it starts centred above its point, at the default offset or, over a marker, 2px clear of it where that is further; on a horizontal chart it starts to the right of its point, level with it. One that would run off one side of the chart **flips**: it is anchored away from that side, 6px to the inside of its point (on the right the limit is the edge of the chart, on the left the edge of the plot, where the tick labels begin), unless that would run off the other side. It stays there while it is clear of everything: the other callouts and their leaders, its own marker and the other callouts' points, and a `line` chart's lines. It does not look at an `area`'s fill or a reference line. One whose text lies wholly on an `area`'s bands prints without the white halo, in white or the heading colour, or in its own `color` where that reads there; where that ink differs by less than 42 from one of the colours under the text, it keeps the halo unless it is white. **On a `waterfall`** it also keeps 4px clear of every bar, its white halo included, and clear of the printed levels (`valueLabels.show`). One whose first place is not clear wraps, to `maxWidth` or else to twice the distance between adjacent bars, never narrower than 100px, and, where that is too wide to clear the bars on either side, to the room between them; as it moves it also keeps clear of `xAxis` and `yAxis` labels where a place allows. A callout whose point is on its own step's bar, or within 3px of its end, then goes to the nearest clear place by that bar: at the end nearer its point, 6px off the bar or past the level printed there, centred or flush with a side of the bar, up to 40px further out where something is in the way; at the other end; or beside the bar with a level leader to its side. Where the bar's end prints no level it can go further out, with a leader to that end. So no leader runs through the bar, and past a level there is none even under `connector: true`. The axis runs on to hold a callout past a level at an end `yAxisPolicy` leaves free. A callout whose point is off its bar goes to the nearest clear place as below. Where no place is clear of the bars, it takes the one that covers least, keeps its halo, and `tbl-chart validate` warns of it. Otherwise it moves to the nearest clear place touching its marker (above, below, or anchored to either side; on a horizontal chart right, left, above, below), and past those to one further out above or below (on a horizontal chart, right or left), in 4px steps, with a leader. A callout **on a line** always takes a place of that last kind, clear of the line and joined to it by its leader. All the labels on a chart are settled together, so which one moves is the choice that costs the chart least: the fewest labels overlapping, then markers covered, then leaders through a label, then lines covered, then the shortest moves. The result depends only on the spec, the data and the size. **Five or more** engine-placed callouts on a few close points are set in columns instead: ones whose labels, centred on their points, would come within 8px of one another and whose points span no more than 100px across and 100px down, so labels spread along a series each stay by their own point. This applies on vertical `line`, `area`, `scatter`, `dotplot` and `waterfall` charts, and not to a callout with `connector: false`. The labels go in a column on one side of their points or in two, one on each side, whichever keeps labels and leaders clearest of the lines, the markers and each other, evenly split where that is no worse; with two, the points are split from left to right. Each column's labels line up on the edge facing the points and run down in the order that keeps its leaders from crossing one another, 14px apart where there is room and never under 3px, every label with a leader. The columns stand 40 to 110px off the outermost points, further the taller they are, and nearer where the frame is narrow; with under 20px of room on both sides the callouts are placed one by one as above. A crowd of more than 12 is split evenly, or set in one column where only one side has room. **Many callouts.** Two limits keep a chart with very many quick to draw. Each pane of a small-multiples figure counts only the callouts it draws, and callouts laid out against their bars or bins (the engine-placed ones on a `bar`, `stacked` or `histogram`, below) count toward neither limit, except histogram callouts set in columns. *Over 20:* this counts only callouts that still have more than one place to choose from, so not one with its own `dx` or `dy`, a `position` callout that does not have to move, one set in columns, or one with a single place that fits. Up to 20 of those are settled together as above. With more, the labels that have one place are put down first, then each other callout in list order takes the best of the first 200 places it could take, clear of the labels already down where it can be, and does not move again. *Over 100:* this counts every callout but the ones laid out against bars or bins, `dx`, `dy` and `position` ones and crowds included. Past it, no counted label is moved for what it covers and none is set in columns: each stays at the first place it would be tried at, while labels laid out against bars or bins still stack. Where a crowd leaves no arrangement clear of everything, the same order decides what gives, a covered line first and overlapping labels last, and leaders are painted beneath every label, so the text stays readable. A callout with its own `dx` or `dy` stays where they put it, whatever it covers, moved only by the frame hold below, and never flips; the engine-placed ones avoid it. So does a `position` callout, with two exceptions: where holding it inside the frame on its side would put it over its own marker (a point at the frame edge it faces), it takes the opposite side, unless that covers the marker too; and where two `position` callouts on **one point** would overprint, the first in the list keeps its place and the later one moves like an engine-placed callout, able to sit beside the point as well, with a leader when it has to stand off; on a `bar`, `stacked` or `histogram` chart it keeps clear of the callouts laid out against the bars too, which do not move for it. On a **`dumbbell`** an engine-placed callout stands by its own dot and never has a leader, `connector: true` included: past the dot on the side with no other dot in its row, or over or under it (in a vertical dumbbell's column, above or below on the side with no other dot, or to its right or left), whichever covers no other label, dot, stem or `gap_annotation` label; where every one covers something, the one that covers least by the order above. A horizontal dumbbell with such a callout keeps every row tall enough for the label, its tokens filled in, to fit over or under its dot, live and in the PNG export; a PNG fitted to a frame (`fitRows`) gives that room up as far as the frame needs. A callout with its own `dx`, `dy` or `position` still takes a leader from `connector: true`. A `bar` or `stacked` chart lays its callouts out against their bars instead, on screen and in the PNG export alike (a horizontal grouped `bar` draws none), and a `histogram` does the same against its bins (last in this part). On a vertical `bar` or `stacked`, a callout without `dx`, `dy` or `position` is centred on its bar, every line centred, and sits 6px beyond the end of its bar, away from the baseline, growing away from the bar: above a bar that grows up the screen (`y` zero or more on an ascending axis, `y` negative on a reversed one), 6px from the bar to its last line's descender, and below one that grows down, 6px to its first line's top (cap height). Where its lines span another bar that reaches further, or their halo ends within 4px of that bar's side, it sits 6px beyond that bar instead, so it never covers a bar (the 4px is given up for the whole chart or pane where it would take away a callout's room past its bar's end or set one more than 40px further from it); on a `stacked` chart that includes its own whole stack, and the net total printed above a stack (`barStack.netDisplay` resolving to `text`) counts as part of it, as does a stack's net dot (`dot`) as painted, its outline included, so that a callout sits 6px beyond a dot that reaches past the bar's end. A callout that would overlap another, or stand within 4px of it, moves beyond it, 4px clear; where that would leave it no room, one beside a callout printed inside the next bar (below) stays beside it. On a vertical `bar`, `stacked` or `histogram` it does not cover an `xAxis` or `bands` label either, wherever the label stands. Where a callout would, the chart's callouts are laid out again, 4px clear of those labels, and the labels stay: a callout's room past its bar ends at the label as it does at the frame's edge (below), so the axis grows for it or it goes inside its bar, wrapped narrower if need be, and it moves beyond the label only where it has no place inside, so that it covers one only where no place or width fits. A callout that is never printed inside a bar (a histogram's, one on a whole group, one whose `y` is further out than its bar) moves beyond the label first. Near the frame's left or right edge the block moves inward just far enough to sit inside the frame, its lines still centred on it. Without `maxWidth` its label wraps at word boundaries to twice the distance between adjacent bars, never narrower than 100px; `maxWidth` sets that width instead. The value axis grows a nice step at a time, at either end, until every such callout sits inside the plot frame, so it never reaches the title, legend or logo above the chart or the category labels below it; an end pinned by `yAxisPolicy.min` or `max` stays exactly where it is. The axis grows to at most twice the span it has without callouts, so the bars keep at least half their height. On vertical **grouped bars** each series' bar takes callouts as a bar of its own, and the others in its group are kept clear of like any other bar: a callout with a `series` is centred on that series' bar, and its label wraps at 100px, or at twice the bar's width where that is more, unless it has a `maxWidth`. A callout with no `series` (it needs a `y`) is centred on its whole group: it sits 6px beyond its `y`, or beyond the furthest bar its lines span or come within 4px of, and is placed after the callouts that name a series, so it moves past them; it never goes inside a bar. One with its own `dx`, `dy` or `position` is placed from the middle of its series' bar, or of the group. A label wider than its bar stands above the taller neighbour it reaches, or past that neighbour's label. **A value on every bar** is all or nothing: a callout that prints its bar's value (a `series`, no `dx`, `dy` or `position`, and a `label` that holds `{value}` or is a number) stands at its own bar, 6px past the bar's end or past its own `y`, or inside the bar. Where any one of them has no such place at the width drawn, the chart, or every pane of a figure, leaves them all out, and `tbl-chart validate` and the browser console warn, naming them; callouts in words, on a whole group or placed by hand stay. The hover's value pills then show the values. On a `bar` or `stacked` chart, vertical or horizontal, a callout that starts at its bar's end and has no room past it is printed **inside** the bar instead (on a horizontal chart every callout starts there; on a vertical one, those whose `y` is no more than 3px past the end, and one with a `y` further out stays by that `y`, held inside the frame): its near edge 6px back from the bar's end, with no halo, in the ink that reads on the bar's colour as painted (its own `color` is not used there): white or the heading colour `#1A1A2E`, whichever differs more from it in lightness (measured as above). A bar with a [texture](#series-textures) has two colours under the text: the ink is the one of the two whose smaller difference is larger, or black where that one falls short of 42 and black differs more. It needs the bar to be long and thick enough for the text; a second callout on the bar goes 4px past the first, further inside, and one that would touch a stack's net dot goes 2px past the dot; on a stack it goes in the outermost segment on the side of its `y`, and not at all where `valueLabels.show` prints the segments' values. One that starts at the end and fits neither past it nor inside is wrapped narrower, down to 20px, until it fits one way or the other. Callouts that still do not fit, and a histogram's, which are never printed inside a bin, are held inside the frame, over the end of the bar if need be, and `tbl-chart validate` warns of one held over a bar or bin: one pushed back from the frame's edge moves inward past another it lands on while there is room, and otherwise overlaps it. A held callout with a bar, segment or bin under it takes its ink by the same rule from every colour under its text, the white card included where part of it is off the bars, and prints without the halo; its own `color` is not used. Where that ink differs by less than 42 from one of those colours, it keeps the halo unless it is white. `tbl-chart validate` warns of each callout, inside a bar, held or placed by hand, with colours under its text that none of the three inks differs from by 42 or more, and of one placed by hand over a bar whose own `color` is not used there (below), naming the colours, for the opening view at the PNG export's width and the on-screen height; other sizes can differ. **Beside callouts placed by hand** (with `dx`, `dy` or `position`): those stay where they were put, and the laid-out ones, inside a bar or past it, move past their labels by 4px as they do past one another. They move past a hand-placed callout's leader too, unless that would take away a callout's room past its bar's end or set one more than 40px further from it; then none in the chart or pane does, and the leader runs under the text. A callout placed by hand with any of its text over a bar, segment or bin takes its ink and halo by the rule for a held callout, unless it has its own `color` and that differs by 42 or more from every colour under its text: then it keeps the colour, without the halo. Where the colour falls short but its darker shade does not, it takes the shade, without the halo. So white text on a dark bar needs only `color: white`, or no `color` at all. Its leader keeps the callout's colour either way, and one clear of the bars prints as on any other chart. In small multiples with `mode: shared` the shared axis grows, so the callout fits in its pane and every pane keeps the one axis. Like the tick count, the growth is decided afresh at each render's width and height, so the live chart and the PNG export can end at different axis ends; at the same size they draw every callout alike. A callout with its own `dx` or `dy` is placed as written there, at the default offset for whichever it omits, and then held inside the frame like any other; one with a `position` sits on that side of its `y`, as on any chart. On a **horizontal** `bar` or `stacked` chart the same layout is turned on its side: the callout starts 6px past its own bar's end whatever its `y`, to the right of a bar that grows right and the left of one that grows left (on a stack with parts on both sides of zero, the end on the side of its `y`), its lines centred on the row; it goes past any longer bar its lines reach or come within 4px of, past a stack's printed net total or net dot, and past another callout by 4px; and the value axis grows sideways to hold it. Where one would cover an `xAxis` label, the chart's callouts are laid out again, 4px clear of those labels: one with a label in its place past its bar's end goes inside its bar, wrapped narrower if need be, and moves past the label only where it has no place inside. One covers a label only where no place or width fits. In [horizontal panes](#horizontal-panes) the shared axis does not grow: a callout with no room past its bar's end goes inside the bar, or is wrapped narrower, as above. One moved out past its own bar's end that way is joined back to that end, or to a net dot that reaches past it, by a level leader, 2px clear at both ends, unless the line would be under 4px, would cross another bar or a callout's label, or `connector` is `false`. Without `maxWidth` its label wraps at 40% of the plot's width, never narrower than 100px. On a **`histogram`** a callout is centred on its own `x`, wherever in a bin that falls, and sits 6px beyond its `y` or the furthest bin its lines span or come within 4px of, whichever is further, stacking past another callout and growing the value axis as on a vertical bar chart; without `maxWidth` it wraps at twice the widest bin, never narrower than 100px. With `connector: true` a histogram callout that ends up further than 6px from its `y`, with room for a 4px line, is joined to its point by a straight leader; where another callout is in the way, those callouts are set in columns beside their points instead, as a crowd is, each with a leader (one placed by hand stays, and only the callout it is in the way of is set beside its point). Without it they stack and draw none. On screen, a hovered bar's or bin's **value pill** gives way to callouts: it goes just inside the bar's end, or to the nearest clear place along the value axis, rather than cover one. A `bar` or `stacked` bar or segment whose own value is printed as a callout (its `label` holds `{value}` or is that number, rounded as typed, in the data's units or in `axis_units`) gets no pill, on hover, on touch or for a series picked in the legend: the callout is drawn bolder instead, and the chart's other printed values fade until the hover ends. A hovered stack's printed total is drawn bolder with its segments' values. The emphasis is the same where the hover is a card (a stack with net dots) and with `chrome.valuePills: false`. A bar with a callout in words alone keeps its pill. **Frame hold:** with the rendered width and height, every callout's text is held inside the plot frame, on screen and in the PNG export, clear of the axis line and of the margins around the frame that hold the tick labels, category labels and axis titles. Wherever its `y`, `dx`, `dy` or `position`, placement or the flip put it, a label that would cross an edge moves back inside by the least distance: up off the bottom edge, down off the top, right off the left, left off the right, each direction on its own. It keeps its text anchor, and a drawn leader still runs from the moved label to its point. Placement sees every label where the hold puts it, so auto-placed labels are kept apart from one another and from pinned labels at their held positions. Whether a leader's shaft has room is measured where the label ends up. The edges are measured on the label's estimated box, its white halo included. A label taller than the frame starts at the frame's top edge, and one wider than it at its left edge. A label inside the frame is not moved, and no tick label is hidden. `maxWidth` word-wraps the label at word boundaries to that many px; a `\n` in `label` is a hard line break and survives that wrapping (each line wraps on its own). **It has to reach the engine as a real newline**, so in YAML write it double-quoted (`"a\nb"`) or use a block scalar — single quotes keep `\n` as two literal characters, which render as the text `\n` rather than breaking the line. |

Marker/label `color` is a palette name or a CSS color (see [Colors](#colors)); the label color
matches its line. When `color` is omitted, both `xAxis` and `yAxis` reference lines default to the
dim annotation neutral (`annotationDim`) so they read as chrome rather than a data series.

**`{value}` token.** Any `xAxis`/`yAxis`/`points` `label` may contain a literal `{value}` token,
substituted with the marker's own numeric value (`x` when it parses as a number, `y`, or the
callout's resolved value). `value_format` controls the substitution: `{decimals?, prefix?, suffix?}`
(decimals default 2), and nothing below about decimals applies to it. Without `value_format`, a
`yAxis` or `points` value prints with the value-axis ticks' prefix, suffix, unit and grouping, at its
own decimals: those it needs, at most two (it is rounded to two and trailing zeros go), and never
fewer than the ticks print. `8.25` reads `8.25%` over ticks `0%, 5%, 10%`, and `5` reads `5.0` beside
ticks that step by 0.5. Where the chart prints value labels (a waterfall's levels, a stack's segment
labels or net totals), their decimals count in place of the ticks': `valueLabels.decimals`, or the
fewest the labels need, at most two; the larger count where a stack prints both kinds. A `points` value
then takes exactly the labels' decimals (`16.74` reads `$16.7` among labels of one decimal), and a
`yAxis` value, which the author typed, at least those: a line at `2.5` reads `2.5` among whole-number
labels. An `xAxis` value without
`value_format` prints as the raw `x` string (as does any `x` that doesn't
parse as a number); with `thousands_separator` on a horizontal `bar`, `stacked` or `dumbbell`,
where x is the value axis, that raw `x` groups its digits (`2500` reads `2,500`), and under
`axis_units` it prints in that unit (see `axis_units`). A `label` without the token is unaffected.

**Row tokens (`points` only).** A callout `label` may also carry `{point_label}`, `{x}` and
`{series}`, filled from the row the callout is keyed to (`point:`) or snapped to (`series` without
`y`): `{point_label}` is that row's `columns.point_label` cell, `{x}` its x rounded to **at most two
decimals, with a thousands separator** on a numeric axis (`2.593569308310415` reads `2.59`,
`1234567.891` reads `1,234,567.89`) — grouped exactly as the numeric axis ticks are, and identical
to both the scatter hover card's x row and the crosshair header, so nothing on the chart disagrees
about the number. With `x_value_prefix`/`x_value_suffix` set, `{x}` carries them, as the ticks and
those two do. A numeric axis is no longer where a year belongs: give an annual series
`xAxisType: temporal` with bare `YYYY` cells and its axis reads `1950 1960 …` (a numeric axis would
print `2,021`). The tick labels keep full precision while these three round to two decimals, because
a tick is a value d3 chose and a hover reading is whatever the data says; the tooltip date format
(`tooltip_x_format`, default `%b %Y` on temporal, `YYYYQ#` on quarterly), the `x_labels` name of a
category. `{series}` is that row's display name (`series_labels`, else the raw key). A plain `x` +
`y` callout fills `{x}` from its own `x` and `{series}` from its own `series` when given. A token
with nothing to fill it stays literal in the rendered text — a chart without `columns.point_label`
or without a series column leaves `{point_label}` / `{series}` as written — and `{value}` works
alongside them.

**`facet` (small multiples only).** Scope an `xAxis`/`yAxis` marker to the pane whose facet value
equals `facet`; omit to render in every pane (unchanged default). Ignored on a non-faceted chart.
On a faceted chart, a `facet` naming a pane the figure does not draw (a value the facet column
lacks, or one `small_multiples.pane_order` leaves out) is a validation error.
`points` take `facet` the same way. `bands` are not facet-scoped. [Horizontal panes](#horizontal-panes)
are a faceted chart with or without `small_multiples`, so there a `facet` is checked the same way. A
horizontal `dumbbell` has no panes: validation rejects `columns.facet` there, and with it any `facet`
on these entries (see [Small multiples](#small-multiples)).

### Keying annotations in the legend (`legend: true`)

On a busy chart there is often nowhere inside the frame for an annotation's label to sit. Set
`legend: true` on a `bands`, `xAxis`, or `yAxis` entry (or on a [`shading`](#shading-line-charts)
region) and its `label` renders as a **legend row** above the plot instead of as text inside it.

| behavior | detail |
|---|---|
| needs a `label` | The label *is* the legend key. `legend: true` with no label is a validation error. |
| **replaces** the in-chart label | A keyed band or reference line draws no text in the frame and reserves no auto-stagger row. Moving the label out is the point; asking for both would re-create the clutter. |
| one row per **label** | Entries sharing a label collapse into a single row — three recession bands become one "US recessions" key. Fills (bands, `shading`, rug tracks) sharing a label merge into one row whose chip shows each distinct tint. Lines (reference lines and `overlays`) sharing a label merge only when both are dashed or both solid, and the row takes the **first** line's colour and orientation (upright or flat): a second line in another colour is keyed in the first one's. A fill and a line sharing a label stay separate rows (one swatch can't be both), and so do a dashed and a solid line: two rows with the same label. |
| swatch | Fills get a rect chip in the tint you will actually see (the fill color flattened over white at its `fillOpacity`, with a hairline so a 10 %-opaque band still reads as a chip). The flattening reads hex of 3, 4, 6 or 8 digits, CSS color names, `transparent`, `rgb()`, `rgba()`, `hsl()` and `hsla()` in every form a browser paints, comma- or space-separated, and `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()` and `color()`; the color's own alpha multiplies `fillOpacity`. Any other color keys at full strength: `var()`, `color-mix()`, `currentColor`, a relative color, or a `calc()`. Reference lines get a line swatch in the marker's color, dashed when the marker is: upright for an `xAxis` line (a `legend_group` row included), flat for a `yAxis` line (a row merging several lines takes the first line's orientation). A `rug: true` entry is keyed by its **solid** rug color instead — the block, not the tint, is what the reader matches. An [`overlays`](#overlay-lines) line is keyed by the same rule — its own color, dashed when it is — and falls back to the annotation neutral only where its one row stands for lines of **several** colors, which a single line swatch cannot carry. |
| **multi-series fills** | A `shading` region with no `series` paints a fill for each series, each in that series' color (a series whose line never reaches the shaded side gets none). Its chip then shows the tint of **every** series the chart draws as equal bands (widening so the bands stay legible, up to 30 px), rather than keying the gold and purple fills with the blue one. That includes a series the region paints no fill for: the chip is built from the chart's series, not from which fills are painted. Writing one region per series under a shared label collapses to that same single banded row. Give the region an explicit `color` to key it with one chip instead. |
| **`rug: true` keys the block** | A rug-flagged entry is keyed by a **solid** color, not by its fill's tint: the region's `color`, else the color of the `series` it names, else the annotation neutral (a region covering *every* series has no one color a strip could carry). Same-label entries share one row whose chip shows the color of each entry keyed there. The strip is colored per track rather than per entry, so its colors can differ from the chip's — see [X-axis rug](#x-axis-rug). |
| ambiguous swatches rejected | Two keyed fills that would resolve to the **same** swatch — both taking their tint from the series palette, over the same series scope, at the same `fillOpacity` — are a validation error. This bites the natural above-target / below-target pair: give at least one an explicit `color` (or a different `fillOpacity`). |
| row order | Series → `bands` → `shading` → `overlays` → `xAxis` → `yAxis` → explicit `rug.tracks`, each in spec order. Not author-controllable. |
| `legend: false` | Suppresses the row (including one implied by `rug: true`). Chart-level `legend: false` suppresses the whole legend, in which case a keyed label stays in the frame rather than being lost. |
| `legend_group` (`xAxis` only) | A string. Markers sharing it give **one** legend row labelled with it (a lone marker with a `legend_group` gets its row too), in the colour and dash of the first member (a member past a pinned `xAxisPolicy` bound is not drawn and does not count), and each member **keeps** its own `label` in the frame — a member's `legend: true` does not move it, and a member needs no `label`. `legend: false` leaves a member out of the row; chart-level `legend: false` leaves no row. On a vertical chart every member's line answers to the row's hover and pin. For law lines each named in the frame and keyed once as "Changes in law". |

**Hover and pin.** Keyed rows are interactive, in both directions:

- **Hovering a row** brightens every chart element it names — all its bands, all its fills, its
  reference line, all its rug blocks — and dims everything else **the legend could have selected**:
  the data line included, the other rows' elements, and a per-series [overlay](#overlay-lines) fit.
  Clicking pins that highlight; a reset button appears beside the legend to clear it.
- Chrome that is in **neither** universe — no legend row of its own and no series — stays at full
  strength: an unkeyed reference line, and an [`overlays`](#overlay-lines) line that is neither keyed
  nor per-series (a pooled `by: none` fit, a `fun`, a `slope`/`intercept` line). Such a line names
  nothing the reader could have picked, so dimming it would report only that they picked something
  else. Each `overlays` entry is judged on its own, so mixing the two kinds in one list is fine, and
  a keyed overlay's confidence ribbon always behaves exactly as its own line does.
- **Hovering a rug block** does the reverse: it marks its legend row and brightens that track's other
  parts, dimming the rest. Clicking pins it. While the pointer is on the strip the value crosshair
  stands down, so a rug hover gives one answer rather than two.
- Selecting a **series** row dims the keyed annotations too — the two live in one universe, so any
  selection spotlights its own subject.
- A keyed `shading` fill answers to **both** keys: it dims with its own line (as it always has) and
  lights up with its annotation row.

In-frame regions — band rects and `shading` fills — are deliberately **not** hover targets. They sit
where the reader sweeps the crosshair to read values, so hovering them would flicker the whole chart
on and off as the pointer crossed each region. The rug is the hoverable key.

A chart with **one** series (not in a `series_groups` group) and keyed annotations gets a legend built from those rows alone — which
is the case the feature was built for. `annotations.points` cannot take `legend: true`: a callout
*is* its label, and moving it into the legend loses the coordinate it points at. (A callout's own
`point:` key is a different thing — it names the data row the callout sits on; see the table above.)

```yaml
annotations:
  bands:
    - { start: "2008-01-01", end: "2009-07-01", color: grey, label: US recessions, legend: true }
    - { start: "2020-03-01", end: "2020-05-01", color: grey, label: US recessions, legend: true }
  yAxis:
    - { y: 0.29, label: "Threshold (0.29)", color: grey, legend: true }
```

### Annotation toggles (`annotation_toggles`)

Chips that show or hide groups of annotations. Each group is one chip, and an
`annotations.xAxis`, `annotations.bands` or `annotations.points` entry joins a group by naming its
`id` in `toggle`. The legacy `xAxisPolicy.markers` and `xAxisPolicy.bands` entries take `toggle` the
same way; `annotations.yAxis` entries take no `toggle`.

| field | type | notes |
|---|---|---|
| `annotation_toggles` | array | The groups, one chip each, in this order, in the control row (`figure-controls`) between the subtitle and the plot, on a line of their own below the explorer controls, set in the legend rows' type. Each `{id, label, default?, note?}`. |
| `annotation_toggles[].id` | string | The id an entry's `toggle` names. Unique among the groups. |
| `annotation_toggles[].label` | string | The chip's text. |
| `annotation_toggles[].default` | boolean | Checked when the figure first draws. Default `true`. A PNG export given no state draws every group at its default. |
| `annotation_toggles[].note` | string | A sentence added to `note` while the group is checked: after the note's own text and after the sentences of checked groups listed before it. With no `note`, the sentences are the note. |
| `annotations.xAxis[].toggle`, `annotations.bands[].toggle`, `annotations.points[].toggle`, `xAxisPolicy.markers[].toggle`, `xAxisPolicy.bands[].toggle` | string | The group this entry belongs to. While the group is unchecked the entry is not drawn, in the plot or as a `legend: true` row. On screen the entry's `legend: true` row is left out of the legend, where the group's chip stands for it, unless an entry with no `toggle` gives the same row (same label, swatch and dash); the PNG export draws the row while the group is checked. An entry with no `toggle` is always drawn. |

Each chip is a `<button role="switch">` carrying `aria-checked`, holding a swatch and the group's
`label`. The swatch is the one the legend draws for a `legend: true` row of the group's first
`bands` entry, else (no band, or one that draws no row because it lies past a pinned x bound) of its
first `xAxis` line; else it is a dot in the colour the group's first `points` callout draws in: its
`color`, else the colour of its `series`, else the heading colour. An unchecked chip has a dashed
border, a faded grey swatch and muted text; a focused chip is ringed in navy. Tab reaches a chip, and a click, Space or Enter checks or
unchecks it and redraws the chart (`onRender` phase `"reselect"`). The state holds across a resize
and a title-selector change. The PNG download draws the annotations, `legend: true` rows and note
sentences the chips leave, but not the chips.

Unchecking a group refits the axes to the annotations left drawn: a hidden `points` callout no
longer widens the value axis, and on a `temporal` or `quarterly` x axis a hidden `xAxis` line or
band past the data no longer widens the x axis. Checking it again widens them as before.

Validation rejects two groups with one `id`, a `toggle` that names no group, a group that no entry
names, and `annotation_toggles` on a chart with no `xAxis`, `bands` or `points` entries. These rules
read only the entries the chart draws: an `xAxisPolicy.markers` or `xAxisPolicy.bands` list that an
`annotations.xAxis` or `annotations.bands` list overrides is not drawn, so its `toggle`s neither
count for a group nor need one.

```yaml
annotations:
  xAxis:
    - { x: "2001", label: EGTRRA, toggle: laws }
    - { x: "2003", label: JGTRRA, toggle: laws }
  bands:
    - { start: "2007", end: "2009", label: Great Recession, toggle: recessions }
annotation_toggles:
  - { id: laws, label: Changes in law, note: Lines mark changes in law. }
  - { id: recessions, label: Recessions, default: false }
```

### X-axis rug

`rug` draws a thin strip of **solid interval blocks** between the x-axis line and its tick labels —
a timeline for categories that are illegible as fills (a one-month false-positive run on a 26-year
axis is a hairline) or that would clutter the frame as labelled bands.

Blocks are grouped into **tracks** by label (which entries share one is below). All tracks paint
into the **one** strip in resolution order (later over earlier), so the strip reads as a single
timeline rather than a stack of rows. Every track is keyed in the legend.

Tracks are usually **derived, not declared**: flag an `annotations.bands` or `shading` entry with
`rug: true` and its interval joins the track named by its `label`. That keeps the dates stated once.
Bands sharing a label form one track, and so do `shading` regions sharing one, but a band and a region
never share a track, even under the same label, and explicit `rug.tracks` entries are never grouped:
each is a track of its own. On the strip, a track is painted in its first entry's `color`, and a
later entry's `color` is ignored. Where that first entry has no `color`, a band track is painted in
the annotation neutral, and a shading track in the color of the series its regions name — the
neutral when they name different series, or none. The legend is keyed per entry, not per track:
each entry with `rug: true` and no `legend: false` adds its own color to its label's row (see
[Keying annotations in the legend](#keying-annotations-in-the-legend-legend-true)). So two bands
labelled alike in grey and red paint one grey track but key with a grey-and-red chip, and
`legend: false` on one entry leaves the row to the others.

| field | type | notes |
|---|---|---|
| `rug` | object | `{height?, tracks?}`. Both optional — `rug: {}` is valid and correct when every track is derived from a `rug: true` flag. |
| `rug.height` | number | Height in px of **one row**. **Default 8.** The tick labels shift down to make room for the whole strip, so nothing overlaps. |
| `rug.rows` | enum | `single` (default) \| `per-track`. **`single`** paints every track into one row, later over earlier. **Know what that costs:** where tracks overlap, the later one *covers* the head of the earlier one, so the earlier block is drawn shorter than its true span — on the michez-rule chart the recession blocks lose 17–51 % that way, and the strip reads as gold-*then*-grey when the false negative actually sits *inside* the recession's first months. Choose `single` when the compactness is worth that, and **`per-track`** — a row per track, where nothing can hide anything and every block shows its true extent — when the extents carry the meaning, or for per-series breach windows. A track that `single` would cover *completely* is a validation error naming this field when each of its intervals lies inside one interval of a later track; cover pieced together from several later intervals (a track at 2–4 under later ones at 1–3 and 3–5) is not detected, and passes. Partial cover is legal and unflagged, because no threshold separates it from the michez read (that chart's worst block is 51 % covered, more than a visibly-degraded multi-series strip at 50 %). |
| `rug.tracks` | array | Standalone tracks, for a timeline concept with no band or fill of its own. Each `{label, intervals, color?, legend?}`. Appended after the derived tracks. |
| `rug.tracks[].intervals` | array | Each `{from, to}` — closed x-value spans in the same string form as `annotations.bands.start`/`end` (**quote numbers in YAML**). Must not be empty. |
| `rug.tracks[].color` | color | A palette name or a CSS color (see [Colors](#colors)), painted **solid**. Default: the dim annotation neutral. |
| `rug.tracks[].legend` | boolean | Set `false` to draw the blocks without a legend row. Rare — you then have to key them some other way. |
| `annotations.bands[].rug` | boolean | Add this band's `start`→`end` to the rug. Needs a `label`. |
| `shading[].rug` | boolean | Add this region's `from`→`to` to the rug. Needs a `label` **and both bounds** — an open-ended fill has no interval to draw. |

`rug: true` implies `legend: true` (a solid block with no key is unreadable); `legend: false` on the
same entry opts the row back out.

A block narrower than 2px is drawn at 2px, so a single month stays visible — that being the whole
point. Blocks are clamped to the plot's x extent; an interval wholly outside the x-domain is dropped.

**Not supported:** `xAxisType: categorical` (a band scale has no position between categories) and
`small_multiples`. Both are validation errors, as is a `rug` that resolves to no tracks.

A `rug: true` band still paints its in-chart tint. To show a concept **only** on the rug, declare it
as an explicit `rug.tracks` entry instead of as a band.

**Multi-series charts.** One strip is a single timeline, so it cannot say *which series* is in a given
state — a region covering every series draws one neutral track ("some series is below balance here").
For per-series timelines, give each region its own `series` and `label` and set `rug.rows: per-track`:
each series then gets its own row, in its own color, and the rows read as a small gantt.

**Don't make one row key two different things.** `rug: true` on a region covering every series asks a
single row to key both N colored fills *and* one neutral block, and it can only do one — it keys the
block (see the table above), leaving the fills identified by the series rows instead. When you want
both keyed, they are two concepts, so give them two rows: leave the fill un-rugged (its chip bands the
tints) and declare the union band as its own `rug.tracks` entry with its own label.

```yaml
# The fills, keyed by their own tints…
shading:
  - { side: negative, label: Below balance, legend: true, fillOpacity: 0.35 }
# …and the union band, keyed as the separate thing it is.
rug:
  tracks:
    - { label: Any series below, color: grey, intervals: [{ from: "2000", to: "2030" }] }
```

```yaml
# The michez-rule chart: recessions from the bands, false negatives/positives from the fills.
rug: {}
annotations:
  bands:
    - { start: "2001-04-01", end: "2001-12-01", color: grey, label: US recessions, rug: true }
    - { start: "2008-01-01", end: "2009-07-01", color: grey, label: US recessions, rug: true }
  yAxis:
    - { y: 0.29, label: "Threshold (0.29)", color: grey, legend: true }
shading:
  - { from: "2001-04-01", to: "2001-07-01", side: negative, baseline: 0.29, color: amber, label: False negatives, rug: true }
  - { from: "2008-01-01", to: "2008-04-01", side: negative, baseline: 0.29, color: amber, label: False negatives, rug: true }
  - { from: "2024-03-01", to: "2025-06-01", side: positive, baseline: 0.29, color: red, label: False positives, rug: true }
```

### Confidence bands

| field | type | notes |
|---|---|---|
| `confidence_bands` | array | Each `{series, lower, upper}`. `series` is the data key the band wraps; `lower`/`upper` are CSV column names. Renders as a tinted area behind the line. |

### Shading (line charts)

`shading` fills the region between a line and its baseline. **`chartType: line` only** — `area`
already fills to the axis, and the other types have no line to fill under.

| field | type | notes |
|---|---|---|
| `shading` | array | Each `{series?, side?, from?, to?, color?, fillOpacity?, label?, legend?, rug?}`. Entries are **independent** and paint in list order, so one series may carry several regions; overlapping fills compound their opacity (that is how you deepen a tint). |
| `shading[].series` | string | Series to fill under. **Omitted → every in-scope series** gets its own region in its own color. |
| `shading[].baseline` | number | The level the fill runs to, and what `side` is measured against. **Default 0.** Set it to a rule's threshold to shade only the breach — the part of the line beyond that level, filled back to it. Negative thresholds work the same way (`baseline: -0.7` with `side: negative`). |
| `shading[].side` | string | `both` (default) \| `positive` \| `negative` — which side of `baseline` to fill. Runs are split at the baseline crossing, interpolated so the fill closes flat on it rather than on a slanted edge. |
| `shading[].from` / `.to` | string | Inclusive x bounds, same string form as `annotations.bands.start`/`end` — **quote numbers in YAML** (`from: "2026"`), exactly as `annotations` x values require. Omitted → the series' first/last point. A bound falling **between** two points is interpolated to that exact x, so the fill edge lands where you asked rather than at the nearest point. On a categorical x-axis there is no position between categories, so bounds must **name existing categories** and crop on category boundaries. |
| `shading[].color` | color | A palette name or a CSS color (see [Colors](#colors)). Omitted → the series' own resolved color. |
| `shading[].fillOpacity` | number | 0–1. **Default `0.5`.** Two overlapping regions compound — 0.5 over 0.5 renders as 0.75 — so drop the lower one if you are layering a base tint under an accent window. |
| `shading[].label` | string | What the fill **means** ("False positives"). A fill has no in-chart text of its own, so this is purely a key: it names the region in the legend (with `legend: true`) and groups regions into one [rug](#x-axis-rug) track. Regions sharing a label collapse to one legend row. **Requires `legend: true` or `rug: true`** — a label with neither has nothing to do, so validation rejects it. |
| `shading[].legend` | boolean | Key this fill in the legend — see [Keying annotations in the legend](#keying-annotations-in-the-legend-legend-true). |
| `shading[].rug` | boolean | Also draw this region's span as a solid block on the [x-axis rug](#x-axis-rug). Needs a `label` and **both** `from` and `to`. |

**Baseline.** `baseline` (default 0) is what `side` measures against and where the fill's flat edge
sits. The drawn edge is clamped into the resolved y-domain, so a fill never leaves the plot frame. Shading does **not** expand the domain: if you want the zero
baseline actually visible on a chart whose data sits well away from it, set
`yAxisPolicy.includeZero: true`. `side` is measured against `baseline` as written, never against
zero or that clamped edge.

Fills paint in the underlay — behind the gridlines, and beneath any `confidence_bands` on the same
chart. They carry their series' identity, so legend hover/pin dims them with their line.

Validation rejects a region naming a series the data lacks, a categorical bound naming a missing
category, and a `side` that could never match (e.g. `side: negative` where the series is never
negative).

```yaml
# Shade only where a rule is breached, filling back to its threshold rather than to zero.
chartType: line
shading:
  - series: Sahm rule
    side: positive
    baseline: 0.5
annotations:
  yAxis:
    - { y: 0.5, label: "Threshold (0.5)", color: grey }   # draw the threshold line itself
```

```yaml
chartType: line
shading:
  - series: Primary deficit
    side: negative              # shade only the deficit years
  - series: Primary deficit
    from: "2026"                # a flatter tint over the projection window
    to: "2035"
    color: gray
    fillOpacity: 0.10
```

### Overlay lines

`overlays` draws lines over the data marks. Each entry declares **exactly one** of four kinds —
`method` (a least-squares fit of the plotted data), `fun` (an equation in x), `slope`+`intercept` (a
stated line), or `column` (a value already in the data) — plus shared styling and keying. Entries paint
in list order.

**Numeric and temporal x only.** A categorical band scale has no position between categories, so
`overlays` is a validation error there — the same restriction the [x-axis rug](#x-axis-rug) has. On a
temporal axis, `fun`, `slope`+`intercept` and an explicit numeric `domain` are also rejected: x would be
epoch milliseconds and the coefficients would not mean anything. Use `method` or `column` there.

**Vertical charts only — so not on `bar` or `stacked` at all.** An overlay's values are drawn against
the **y** axis, so a chart whose value axis is x has nowhere to put them: `overlays` with
`orientation: horizontal` is a validation error on `bar` and `stacked`, the chart types that act on
`orientation`. Those two are unavailable in *either* orientation, because they also require
`xAxisType: categorical` and a categorical axis is rejected above — a bar or stacked chart cannot
carry an overlay. `dumbbell` — horizontal by default — is likewise excluded by its categorical x.
`timeline`, `treemap` and `statemap` reject `overlays` outright: none has a value axis to draw them against.
On `line`, `area` and `scatter`, `orientation` has no effect at all, so it neither changes the chart
nor the overlay there.

**On a histogram, `fun` and `slope`+`intercept` only.** `method` and `column` are validation errors
there: histogram rows carry bin edges rather than a per-row x, so there is nothing to fit and no column
to read. `fun` is the path for a density curve — see the `dnorm` note below.

For a **horizontal or vertical rule**, use `annotations.yAxis` / `annotations.xAxis` — not `slope: 0`.

| field | type | notes |
|---|---|---|
| `overlays[].method` | enum | `lm` (a straight fit — Stata `lfit`, R `geom_smooth(method = "lm")`) \| `poly` (a polynomial — Stata `qfit` at degree 2). **Bivariate:** y is fitted against the plotted x and nothing else. A multi-predictor model belongs upstream; bring its coefficients in through `fun` + `params`, or its fitted values through `column`. `loess`/`lowess` is not implemented — precompute one and use `column`. Not supported on `chartType: histogram`. |
| `overlays[].degree` | integer | `method: poly` only. 2–5, default 2. |
| `overlays[].fun` | string | An expression in `x`, sampled over `domain` — Stata `twoway function`, R `geom_function`. See the grammar below. |
| `overlays[].params` | object | `fun` only. `{ name: number }` constants substituted into the expression — the readable way to carry coefficients computed elsewhere instead of inlining floats. R's `stat_function(args = )`. |
| `overlays[].n` | integer | `fun` only. Sample count across `domain`. 2–2000, default 100. |
| `overlays[].slope` / `.intercept` | number | A line stated rather than fitted (R `geom_abline`). **Both required together.** |
| `overlays[].column` | string | A data column holding a precomputed value per row, drawn as a line. **This is the one kind that affects the value axis** — see the note below. A blank cell is treated as absent, not as zero, so a sparse column breaks its line rather than diving to the baseline. A value with no neighbour to join to (a blank on each side, or on its one side at either end of the line) draws as a dot, the size of a line chart's `points` marker or 1.5 times `strokeWidth` where that is larger. A line needs at least two values in range, counted per series unless `by: none`: with one, it draws nothing, neither dot nor label. A cell that is neither blank nor a number is a validation error — the renderer would drop that vertex and reroute the line between its neighbours, which reads as a plausible wrong line rather than a gap. Not supported on `chartType: histogram`. |
| `overlays[].by` | enum | `method`/`column` only. `series` (default) fits one line per colour series; `none` pools every in-scope point into one. **`none` on a `column` that varies by series draws a sawtooth, and nothing rejects it.** The pooled polyline takes every in-scope row's value at each x, x-sorted, with no dedupe — so on a multi-series chart it visits each series' value in turn and zig-zags between them. Pool a column only when it genuinely holds one value per x (replicated across each series' row); otherwise leave `by` at its default. Validation used to try to catch this and was withdrawn in 1.12.0: the check has to know which rows are *drawn* — and that set is narrowed by `domain`, `facet`, `series_order` and `small_multiples.pane_order`, so re-deriving it produced false rejections of figures that render correctly. The sawtooth is self-evident on the rendered chart. |
| `overlays[].ci` | number | `method` only. Confidence level in (0, 0.999] (e.g. `0.95`; a higher level is rejected: the t quantile that sets the ribbon's width grows without bound as the level approaches 1, and within rounding of 1 it is no longer numerically meaningful) for a tinted ribbon around the fit — the interval on the **fitted mean** (R's `interval = "confidence"`, Stata's `lfitci`), not a prediction interval. Omitted ⇒ no ribbon. A fit with no residual degrees of freedom (n ≤ degree + 1) draws its line and no band. The ribbon paints **behind** the data marks at the same opacity as `confidence_bands`, so a dense scatter stays readable through it. |
| `overlays[].domain` | `axis` \| `[min, max]` | The x extent the line is drawn over. **`axis`** spans the resolved x-domain — say this rather than hardcoding bounds, which silently stop spanning the frame when the data move. **`[min, max]`** states it explicitly (numeric x only, min < max). Omitted ⇒ the extent of the group's **observations** for `method`/`column` (matching Stata `lfit`'s own default, which stops at the data), the resolved x-domain for `fun` and `slope`+`intercept`. A row whose value cell is blank is not an observation — a `method` fit skips it, so the line stops at the last point actually fitted rather than reaching out to a gap in the data. **An overlay never widens the x axis**. (On a temporal or quarterly axis an `annotations.xAxis` marker, a `bands` entry or a `points` callout past the data does widen it, and `axis` then spans the wider axis.) So a `[min, max]` reaching past the drawn x-axis is **clipped** rather than expanding the frame. To widen a numeric x-axis as a Stata `range()` does, set `xAxisPolicy.min`/`max`: the axis then spans them and `axis` spans it. |
| `overlays[].label` | string | What the line means. Drawn in-frame anchored at a point **on** the line, unless `legend: true` moves it to a legend row. `labelPosition` and `labelSide` give its default place. A label that would pass the edge of the plot there, or cover or touch another overlay label, a dot, the text or leader of a point callout (`annotations.points`), or the label a reference line or band draws in the plot (`annotations.xAxis`, `annotations.yAxis`, `annotations.bands`), or stand on or within 4px of a `histogram`'s bin, moves: to the other side of its line, or along the line to the nearest place that is clear of labels, callouts, bins, dots and the other overlay lines. A callout or a reference label never moves for it. It looks no further along the line than the plot's width plus its height. Of two labels that overlap, the later one in draw order moves. Where no place is clear it takes the one that covers the fewest labels, then the fewest callout texts and reference labels, then the fewest bins, then the fewest dots, then the fewest callout leaders, then crosses the fewest other overlay lines, inside the plot. One left on a bin or within 4px of one makes `validate` warn. A label with `labelDx` or `labelDy` set never moves and does not warn, and the others avoid it. |
| `overlays[].legend` | boolean | Key this line in the legend instead of labelling it in-frame — see [Keying annotations in the legend](#keying-annotations-in-the-legend-legend-true). Needs a `label`. A **per-series** fit gets ONE row for the concept, not one per series. Its swatch is the colour its lines actually resolve to — an explicit `color` whatever the series count, else the series' own colour on a single-series chart — and the dim annotation neutral only when they resolve to **several** colours, which one line swatch cannot carry (those colours are already keyed by the series legend). On a chart with `legend: false` there is nowhere to move the label to, so it stays in-frame. **The entry must hold enough values to resolve a line:** a `method` fit whose column holds fewer numeric cells than `degree + 1`, or a `column` holding fewer than two, is dropped by the renderer, and a legend row for a line that is not on the chart is a validation error. A **per-series** entry needs only ONE drawable series — the row keys the concept, so a series that cannot be fitted does not forfeit it. This counts cells, and does not ask how they sit: a `column` sparse enough that blanks isolate every value (`5`, blank, `7`) clears it and keeps its row, painting those values as dots with no segment between them, since a blank is a break. |
| `overlays[].color` | color | A palette name or a CSS color (see [Colors](#colors)). Omitted ⇒ the series' colour for a per-series `method`/`column`, else the dim annotation neutral. |
| `overlays[].style` | enum | `dashed` \| `solid`. **The default depends on the kind:** `method` and `column` draw **solid**, `fun` and `slope`+`intercept` draw **dashed**. A line computed *from* these data and one asserted *over* them are different claims, and the dash is what says which. |
| `overlays[].strokeWidth` | number | Default 1.5. |
| `overlays[].labelSide` | enum | Which side of the line the label sits: `top` (default) \| `middle` \| `bottom`. On a line **steeper than 45° on screen** the clearing direction flips to horizontal — a few px of vertical nudge cannot clear a line that climbs further than that across the width of the text, so the label moves beside the line instead, on whichever side of the frame has more room, with its text running away from the line. Above/below has no meaning against a near-vertical line, so `labelSide` becomes a side TOGGLE there: `bottom` puts the label on the opposite side from that default, `top` and `middle` take the roomier side. Steepness is a SCREEN property, so it depends on the frame's aspect and the axis ranges, not on the data slope alone — the same fit can be shallow on a wide frame and steep on a narrow one. It is measured against the plot's NOMINAL inner size, so a pane whose margins are adjusted (a shared small-multiples column, say) can classify a line sitting right at the boundary differently from how it looks. |
| `overlays[].labelPosition` | enum | Where along the line it anchors: `left` (first point) \| `middle` \| `right` (last point, default). An overlay is sloped, so this picks a point **on** the line rather than a frame edge — and specifically on the part of the line **inside the frame**. A line is drawn across its `domain`, which routinely leaves the view (a steep `domain: axis` fit exceeds the value axis; an explicit `domain` can run past the x axis), and since labels are never clipped, anchoring at the true endpoint put the label off-canvas where nobody could see it. The line is clipped to the frame first, so `right` means the last point you can SEE. A line with no visible portion at all draws no label. |
| `overlays[].labelDx` / `.labelDy` | number | px nudges — **`+labelDx` = right, `+labelDy` = up**, as everywhere in `annotations`. Setting either one, even to 0, fixes the label where it is put: it no longer moves to stay inside the plot or clear of labels, callouts, reference labels and dots (see `overlays[].label`). |
| `overlays[].tooltip` | boolean | Add a row to the **hover tooltip** giving this line's value at the hovered x. Default **off**: an overlay is usually chrome — a reference slope, a target — whose value at an arbitrary x says nothing, and three lines all reporting into one card is noise; a fitted trend is the case where it says a lot. Needs a `label`, which is the row's text. **Honoured on the chart types whose hover resolves a single x, wherever the hover draws a card at all:** `line` and `area` (the continuous crosshair) standalone; in small-multiples panes **only with `small_multiples.coordinated_cursor: false`**, or on a figure that resolves to a single pane (which has nothing to coordinate) — the coordinated cursor, on by default for a multi-pane figure, replaces a line/area pane's floating card with an in-place guide, per-series dot and value pill, and with no card there is no row and the overlay's value is not reported; and `scatter` (per-point hover — the row is the line's value at that point's x, and a per-series fit for a *different* series is omitted). **Silently ignored on `chartType: histogram`**, whose hover resolves a bin *range* rather than an x, so there is no one value to report. The number shown is read off the drawn polyline, so it is the height the line has at that position: outside the `domain` the line is drawn over, in a pane `facet` excludes, or across a break from a blank `column` cell, there is no row rather than an extrapolated one. `chrome.tooltip: false` suppresses the whole card, this row included. A per-series fit gets one row per series, the series named in the row only when two rows would otherwise share one label. |
| `overlays[].facet` | string | Small multiples: scope this overlay to the pane whose facet value matches. The scoping covers the **value axis** as well as the drawing — a `column` overlay folds into the extent only in the pane that draws it, since in `mode: shared` a widened pane would otherwise drag every other pane's axis with it. The pane must be one the figure actually renders — a value `pane_order` excludes is a validation error, since the line would be drawn nowhere while still keying its legend row. |

**The value axis, and why `column` is different.** A `column` overlay's values **are** folded into the
value-axis extent, the same way `confidence_bands`' `lower`/`upper` columns and `annotations.yAxis`
values are: it is real per-row data the author supplied, and silently dropping it off-frame would be a
worse failure than a slightly taller axis. Only the part of the column the line actually **draws**
folds in — `domain` and `facet` crop the extent exactly as they crop the geometry, and a group left
with fewer than two values in range draws no line and widens nothing. The other three kinds are **constructed** lines whose extent
is unbounded by design — `domain: axis` extrapolates as far as the frame goes — so they never widen the
axis and are clipped at the frame instead. If you want a fit's full range visible, set
`yAxisPolicy.min`/`.max`.

**The `fun` grammar.** Arithmetic — `+ - * / ^`, parentheses, unary minus — over `x`, the constants
`pi` and `e`, and any `params` key. **Precedence follows R:** `^` is right-associative and binds tighter
than unary minus, so `-2^2` is `-4` and `2^3^2` is `512`.

Functions, R spelling canonical with the Stata spelling accepted where the two differ: `log` (natural;
`log(x, base)` for another base), `ln`, `log10`, `log2`, `exp`, `sqrt`, `abs`, `sin`, `cos`, `tan`,
`floor`, `ceiling`, `ceil`, `round`, `min`, `max`, `dnorm`, `normalden`. Anything else is a validation
error, as is a variable that is neither `x`, a constant, nor a declared `params` key — so a typo fails
the build rather than drawing nothing in the browser.

A sample point that evaluates to `NaN` or `±Inf` **breaks** the line there instead of erroring, so
`fun: "log(x)"` over a domain crossing zero draws only the half that exists.

An argument outside a function's mathematical domain breaks the line the same way, rather than
returning a number: `dnorm`/`normalden` with a standard deviation of zero or less, and `log(x, base)`
with a base of zero, one or negative. Those two are guarded explicitly because plain floating-point
arithmetic hands back a *finite* value for them — a negative `sd` yields the density with its sign
flipped, drawing a smooth inverted curve below the axis, and `log(x, 0)` yields `-0`, drawing a flat
line along zero. Every other domain edge (`sqrt` of a negative, `log`/`ln` of a non-positive, a
division by zero) is already non-finite and breaks without a guard.

`dnorm` is there so a density curve can go over a histogram — the one overlay kind histograms support,
along with `slope`+`intercept`. It only reads correctly with `histogram.normalize: density`; against raw
counts the curve's y-scale is meaningless.

```yaml
# A normal density over a histogram. `fun` is the only fitting-shaped kind available here.
chartType: histogram
xAxisType: numeric
histogram: { normalize: density }
overlays:
  - fun: "dnorm(x, 4.2, 1.6)"
    label: Normal density
    legend: true
```

```yaml
# A scatter with a fit across the whole frame, plus a line whose coefficients came from a multivariate
# regression run upstream (the engine fits bivariate only).
chartType: scatter
xAxisType: numeric
overlays:
  - method: lm
    by: none
    domain: axis                    # span the frame, not just the data
  - fun: "b0 + b1*x"
    params: { b0: 673.4, b1: -0.0451 }
    domain: axis
    label: Fitted line (prelim slope)
    legend: true                    # the fit above stays unkeyed
```

```yaml
# A quadratic with a 95% band, per series.
overlays:
  - method: poly
    degree: 2
    ci: 0.95
    label: Quadratic fit
    legend: true
```

```yaml
# A 45-degree reference line, and a fit computed elsewhere brought in as a column.
overlays:
  - slope: 1
    intercept: 0
    label: "45°"
  - column: yhat
```

### Line & area options

| field | type | notes |
|---|---|---|
| `points` | boolean | Line charts: draw a marker dot at each data point. Default false. Without it, a point with no value beside it on either side in its series (a blank cell, or the series' first or last row) still draws a dot of its line's colour, its radius 1.5 times the line's stroke width (3px; 4.5px on a `bold` series), on screen and in the PNG export, since the line alone draws such a point as a speck. |
| `projected_field` | string | Data column whose truthy value (`1`/`true`/`yes`, case-insensitive, trimmed) flags a row as projected (forecast/estimated) rather than actual. **Line:** the flagged run(s) of a series draw dashed, connecting continuously to adjacent actual points — a series may have multiple disjoint projected runs. **Area (stacked):** the fill fades over x-ranges where *every* in-scope series is flagged projected (conservative — a stack can't express partial-series fading), each range running to the x beside it on either side. The fade covers the overlay lines there too, but not an overlay's in-frame label. An area with only one x has no range to fade: its dots, where it draws them, are hollow if every series there is projected. **Timeline:** a flagged point event draws hollow and a flagged span dashed. Absent ⇒ no projected styling (byte-identical output). A series also listed in `series_styles[..].dashed` (whole-series dashed) is not split by this field — the whole-series override wins. |
| `projected_style.dashed` | boolean | Line charts, only consulted when `projected_field` is set. Default true; `false` renders the projected run solid (opts out of the visual distinction while keeping the field wired). |
| `projected_style.fillOpacity` | number | Area charts, only consulted when `projected_field` is set. Effective fill opacity of the projected x-range's white veil overlay. Default 0.2. |
| `end_labels` | boolean | **Line charts** (`true` on any other chart type is a validation error): name each line at its end instead of in the legend. Each series' name (its `series_labels` entry, else its key) draws in the line's colour, on screen and in the PNG export. Gridlines, the zero baseline and `annotations.yAxis` lines stop at the plot's right edge rather than running on through the right margin, which is the names' gutter, and the hover crosshair does not reach past that edge. A line that reaches the plot's last x is named in the gutter, starting 8px past the plot's right edge: on a numeric or temporal x the plot ends at the last x, and on a categorical x, whose last category sits inside the plot, the name still starts 8px past the edge. A line that ends earlier is named 8px right of its own last point with a value, inside the plot. Under a pinned numeric x (`xAxisPolicy.min`/`max`) the name sits 8px right of the line's last visible point, where it crosses the bound if it runs past it, so in the gutter; a `max` past the data extends the plot past the lines' ends, so their names sit inside the plot; and a line with nothing inside the frame takes no name. Where line ends sit closer than 13px, their names move apart vertically to 13px centre to centre, spread evenly about where they would have sat, and kept within the plot's height where they fit. The gutter (the right margin) widens to fit the longest name plus the 8px gap, over every series the chart can draw, so it is the same under every option of a filtering title selector. Under a series picker or a menu (see [Explorer controls](#explorer-controls-controls)), the margin follows the series drawn, as the legend does. The legend draws no series rows; annotation rows opted in with `legend: true` stay. A series in a `series_groups` group is not named at its end, and its group keeps its legend row. The hover card still keys every series, and `no_hover_series` does not change the names. Only the series drawn are named, so `series_order` decides which. On a `small_multiples` figure each pane names its own lines, and every pane takes the right margin of the figure's longest name, so the panes stay aligned. Default false. |

Area charts (`chartType: area`) stack their series (a single series fills to the zero baseline);
stack order follows `series_order`. Each band is drawn along the x-axis whatever order the data rows
are in. Where a series has a blank value, or no row at an x another series has, its band has no height
at that x: it tapers to nothing there from the x on each side, at its own place in the stack, and the
bands above rest on the band below. So no white space opens between the bands for a blank, whatever the
stack order, and a value between two blanks draws as a peak. The hover card has no row for that series
there and leaves it out of the Total. A series with no values draws nothing.
The hover tooltip adds a cumulative **Total** row wherever the
card shows more than one series row — the sum of one row is that row, so a single-series area chart
gets no Total row, and neither does a hovered x where only one series has a value. Selecting series
in the legend animates them to the bottom of the stack so they can be read against
zero. The Total row is **card only**: a multi-pane area figure's coordinated cursor replaces
each pane's card with value pills that report each series' own value, so the cumulative stack height
is not reported anywhere. Plan for that if the total is the number your reader needs — a single-pane
area chart, or `small_multiples.coordinated_cursor: false`, keeps the card and its Total.

### Point charts (scatter / dot plot)

The shape **column** is set via `columns.shape`; these mirror the `series_*` fields for the
shape-encoding legend. When color and shape encode different fields, each legend is titled.

| field | type | notes |
|---|---|---|
| `shape_order` | array | Shape render order; also an inclusion filter. Entries must be unique: a shape listed twice is a validation error naming it. |
| `shape_labels` | object | `{ <shapeKey>: "Display label" }` for the shape legend. |
| `color_legend_title` | string | Heading above the color (series) legend group. |
| `shape_legend_title` | string | Heading above the shape legend group. |

### Bar / stacked-bar options

| field | type | notes |
|---|---|---|
| `orientation` | enum | `vertical` (default; value axis is Y) \| `horizontal`. On `horizontal`, a value-axis tick label (on the bottom or top row) that would run past the chart's right edge centred on its tick, as a wide last label such as `$70,000` does, ends at that edge instead, and one that would run past the left edge starts there, on screen and in the PNG export. Where two labels would then stand under 8px apart, see `yAxisPolicy.tickCount`. |
| `x_axis_ticks` | enum | **Horizontal bars and stacks only**, sectioned or not. Where the value-axis tick row(s) render: `bottom` (default) \| `top` \| `both`. Requires a `bar` or `stacked` chart with `orientation: horizontal` — validation rejects it on a vertical chart and on every other chart type, a horizontal dumbbell included. |
| `valueLabels.show` | boolean | Show the always-on value labels the chart type has: per-segment labels on **stacked bars** (in-bar labels for plain/grouped bars were removed), and the running-total level after each step on a **waterfall** (on a `branch` step, the level its own bar ends at — the running total plus the branch's value — since a branch does not move the running total; `test/waterfall-branch.test.ts` gates a positive and a negative branch). A segment's number is white or `#1A1A2E`, whichever differs more in lightness from the segment's colour as painted (see **Text on a shade** under [Colour scale](#colour-scale-color_scale)); on a [textured](#series-textures) one it takes both its colours into account, as a callout inside a bar does (`annotations.points`). A waterfall's level is in the colour of its own bar. **Over other colours:** a segment's number, a level or a stack's net total (`barStack.netDisplay`) keeps that ink where it differs in lightness by 42 or more from every colour under its text, those of other bars and the white card included. Elsewhere a level takes a darker shade of its colour if that reads on them all: a palette colour the lightest tier of its hue at 4.5:1 contrast on white (`amber`: `#985E00`), a grey `#666666`, any other colour the same hue darkened until it is at 4.5:1. Otherwise the label is white, `#1A1A2E` or black, chosen as for a callout over several colours, if that ink's smallest difference is the larger one. The label does not move and gets no halo. **Room:** a waterfall's levels, and the net totals above a vertical stack, keep clear of each other, of the bars beside their own, of the value ticks and of the chart's edges. Where a chart would draw one less than 6px beside another value label, less than 4px from another category's bar (the hollow box of a `branch` step does not count), less than 4px from a value tick level with it, or past the edge, each that is wider than its band step (a bar and the gap beside it) less 6px is broken into lines, at the places a title breaks, and the axis makes room for them as it does for line breaks in `value_suffix`; the left margin then grows until they clear the ticks, the plot keeping at least half its width. Once they are broken, 3px between two is enough. A chart on which that does not work leaves all of them out, in every pane of a figure, and warns, in `tbl-chart validate` for the opening view at the PNG export's width and in the browser console for the width it is drawn at. Net totals asked for with `barStack.netDisplay: text` are not left out: they stay as broken, with the warning. A net total beside a horizontal stack is not broken; where the right margin cannot keep one inside the chart (`value_suffix`), they are all left out in the same way, as they are where one lies on another row's bar. A level under a bar that ends near zero would stand on the category names: the value axis runs on below zero to hold it, or, where `yAxisPolicy.min` sets that end, the level is drawn on the names and the chart warns. The room is decided afresh at each width, so a chart can print them on a wide card and not on a phone. One past an axis end that `yAxisPolicy` sets counts for none of this. It is drawn past that end where it fits inside the chart, with a warning if it lies on a category name there, and is otherwise left out on its own, with a warning (see **Truncating the axis below the data**). With a `tickLabel` hook the value ticks count for none of it either: a label on a tick stays there, and only the other causes break labels or leave them out. `tbl-chart validate` warns of each label whose ink still differs by less than 42 from a colour under it, naming the label, the colours and the ink, for the opening view at the PNG export's width and the on-screen height. The live chart gives the same warning in the browser console for the width it is drawn at, each text once. Default off. Two refusals on stacked bars — a diverging (net-dot) stack draws none (a single-series one included, though it draws no net dot), and neither does a small-multiples pane — plus a per-**segment** one: a segment too thin to hold its number cleanly (under 25px along the value axis, at the rendered frame size) is skipped, and so is a number that does not fit inside its segment as drawn, along the bar and across it, all of its lines counted, at any width: one that shows on a wide card can be left out on a phone. Where a pinned axis (`yAxisPolicy`) cuts a segment, its number stands in the middle of the part that is drawn, and is skipped where that part is under 25px or shorter than the number itself along the value axis, or where none of it is drawn. **Where these labels are painted for EVERY segment, the hover value pills default to off** (`chrome.valuePills`): the numbers are already in the bars, and the pills would repeat them a few pixels away. If any segment's label was skipped, the pills stay on for the whole chart — a chart whose labels do not cover every segment must keep the hover number, because the hover treatment behind painted labels is the pills rather than the tooltip card, so a skipped segment would otherwise show no number anywhere. It moves the DEFAULT only — `chrome.valuePills: true` still wins and shows both. A **waterfall** keeps its pills regardless: on a delta or `branch` step its label is the running *level* while its hover pill is the signed *delta* (`test/waterfall-branch.test.ts` gates a branch step's one pill), so there is nothing duplicated there; a `total` step's pill reads its level, as its label does, and a `skip` step has neither. |
| `valueLabels.decimals` | integer | Fixed decimal places for the labels that remain (stacked segment + net callouts); else the minimum the data needs, capped at 2. Under `axis_units` the labels print in that unit, and the minimum is counted there. |
| `valueLabels.signed` | boolean | Accepted and has no effect. |
| `barStack.netDisplay` | enum | The net (sum) **callout** on stacked bars: `auto` (default — dot if any value is negative, else text) \| `text` \| `dot` \| `none`. A value that resolves to `dot` decides three things, each separately. **The marker:** a dot at each bar's net, keyed by a "Total" legend row; `text` prints the net above the stack instead, in `#1A1A2E` unless that does not read on a bar under it (`valueLabels.show`), a negative one with a leading minus, outside any prefix (`-15`, `-$15`) (except in a `small_multiples` pane, which never prints the net text), and `none` draws neither and has no "Total" legend row. **The default hover:** with `barStack.hover` omitted, a dot gets the floating card (its Total row keyed with a dot swatch) and any other value gets value pills; setting `barStack.hover` decouples the two. **Segment labels:** a dot refuses `valueLabels.show`'s per-segment labels. **A single-series stack draws no net dot and no "Total" legend row**, whatever this resolves to, an explicit `dot` included, on all-positive data as on diverging: with one series each bar's net is that bar's own end, so there is nothing to net. Where it resolves to `dot`, the other two effects stay: it hovers with the card (which has no Total row, as for any single series row) and paints no segment labels. On a `small_multiples` figure the count is of the distinct series in the panes the figure draws, so a pane holding only one of several still draws its dots. |
| `barStack.hover` | enum | Which hover treatment the chart gets, independent of the callout: `tooltip` (the floating card, with a Total row) \| `pills` (per-segment value pills on the hovered band). Omitted ⇒ the historical coupling — `tooltip` when `netDisplay` resolves to a dot, else `pills`. Two reasons to set it explicitly. **A tooltip with no dot:** `netDisplay: none` + `hover: tooltip` gives the card its Total row as plain text (there is no dot to key), draws no marker and no "Total" legend row, and — because both come from the spec rather than a stylesheet — the PNG export agrees. **Determinism:** `netDisplay: auto` resolves to a dot only when some value is negative, so a series that dips below zero at some dial settings silently flipped the reader between a tooltip and value pills; naming `hover` pins it. A 100 %-normalized stack never gets a Total row either way — its total is always 100 — and neither does a card showing a single series row, since the sum of one row is that row. On a faceted (small-multiples) stack the card and the cross-pane band echo **coexist** at default settings: hovering a pane shows that pane's card and shades the same category on every other pane that has it. The hover draws no value pills on any pane — that, not the coordination, is what the tooltip mode drops — and it leaves a pinned legend series' own pills standing on every pane, exactly as a standalone chart in this mode does. Each half still answers to its own switch: `small_multiples.coordinated_cursor: false` leaves the card with no echo, and `chrome.tooltip: false` leaves the echo with no card. |
| `barStack.total.position` | enum | Where the tooltip's Total row sits: `last` (default) \| `first`. |
| `barStack.total.bold` | boolean | Bold the Total row's label (the value is already bold). Default **on** — every stacked chart with a Total row gets a bold label unless this is set to `false`. |
| `barStack.total.divider` | boolean | Rule separating the Total row from the series rows. **The side flips with `barStack.total.position`**: `last` (default) draws the rule ABOVE the Total row, since it sits below the series rows; `first` draws it BELOW, since it sits above them — either way the rule separates the Total row from the series rows, never from the category header. Default **on** — set `false` to opt out. |
| `barStack.mono.base` | color | Monochrome stack: render all segments as shades of one base hue (a categorical hue key, `grey`, or an alias; see [Colors](#colors)). |
| `barStack.netLabelColor` | enum | `white` \| `black`. Accepted and has no effect. |
| `barStack.normalize` | boolean | Normalize each bar to 100%. A validation error with `axis_units`, the figure's or a pane's (`small_multiples.pane_formats`): the axis is in percent, which has no unit to divide by. |
| `barStack.stackOrder` | array | Visual bottom→top stack order, independent of `series_order` (which still drives legend + colors). Listed series stack first, the rest after them in `series_order`, in every category. Without it, each category stacks in the order its rows appear in the data (see `series_order` under [Series](#series)). |
| `barStack.segmentGap` | number | px of whitespace **between** adjacent stacked segments. Default `0` (segments abut). Separates two slices from the same hue family without spending another color. Applied as geometry, not a stroke: in screen-pixel order, every segment except the last keeps its leading edge and gets extent `max(0.5, extent - gap)` when its extent is positive. This can enlarge a sub-0.5px segment to a hairline that overlaps its neighbour; it is not strictly shrink-only. **No gap is added at the bar's outer ends** — the baseline and the total do not move, and the net marker stays at the true net. A genuine `0` value stays zero-height. With `valueLabels.show`, each label re-centres on its segment as gapped, and one that no longer fits what the gap leaves of its segment is left out. The 25px threshold itself is a judgement about a segment's share of the data, applied once to the un-gapped extent. Honored in both orientations, on 100%-normalized stacks, in small-multiples panes, and in the PNG export. Max 12. |
| `highlightSeries` | array | **Bar and histogram charts only.** Series keys to emphasize (dims all others). Validation rejects it on every other chart type, a stacked bar included. |
| `legendPosition` | enum | `top` \| `right`, **on a standalone live chart wide enough to hold a right column**. Default `top`, except a diverging stacked chart or one with ≥5 series defaults to `right`. **The count is of the SERIES rows the legend actually shows**, so `series_legend: false` removes them and a chart that qualified only on count falls back to `top` — a right-hand column holding just overlay rows would be a tall gutter for two lines of text. **A DIVERGING stacked chart still resolves `right`**: that test is on the data (any negative value in the rows the chart draws, so not in a series `series_order` or a section `section_order` leaves out), not on the legend, so suppressing the series rows does not reach it — but with them suppressed the column needs another row to show. A stacked chart's legend has a Total row exactly when `barStack.netDisplay` resolves to a dot and the chart has two or more series: an explicit `dot` on any stack of two or more series (diverging or not), the default `auto` on a diverging one, and never with `text` or `none`, with `normalize` (which overrides even `dot`), or on a single-series stack, an explicit `dot` included (there is nothing to net); a legend left with no rows at all takes no column (see below). **Five routes ignore this field entirely, an explicit value included** — `legend: false` resolves `top` before the field is read (unobservable, since no legend is drawn); a card narrower than the right-column minimum falls back to `top`, at mount and on every resize (a card narrowed below it moves the legend to the top, and one widened past it again moves the legend back to the right column); a `small_multiples` figure has only a top legend slot, in the export as on screen (a horizontal `dumbbell` is never a figure: `columns.facet` is rejected there); a vertical `timeline`'s PNG export always puts the legend above the chart, in its portrait image (see [Timeline options](#timeline-options)); and a legend with no rows to show reserves no column, so the plot takes the full width, on screen as in the PNG, on every chart type — for example a single-series line whose series is in no `series_groups` group, a stacked chart with `series_legend: false` whose `netDisplay` does not resolve to a dot (so has no Total row), a single-series diverging stack (no series row, and no Total row), a horizontal `timeline` whose drawn lanes name its categories, or a `treemap` with no groups or a single group (see [Treemap options](#treemap-options)). On screen a `timeline`'s rows are judged in the orientation it would draw beside the column, so a resize that switches it to a single vertical track, whose legend does show the rows, gets the column. **Otherwise the PNG export follows this field for a legend with rows to show**, so a standalone chart with a right legend on screen downloads with the legend on the right: it reserves a 160px column plus a 16px gap, renders the plot into what is left, and stacks the rows in the same top-to-bottom order the live column uses. Where a right legend is possible, an explicit value wins over the defaults above. |
| `series_legend` | boolean | Set `false` to drop the **series rows** from the legend while keeping the rows overlays and annotations opted into with `legend: true`. For a chart whose colour channel does not need naming because the points are identified some other way — a `columns.point_label`, or a single highlighted observation the note explains. Distinct from `legend: false` directly below, which removes the whole box (and, having nowhere to put them, pushes overlay labels back in-frame). Because the box survives, click-to-pin/dim still works for the rows that remain. One caveat, and it is per DIMENSION rather than per legend: colour/annotation rows and shape rows are selected independently, and each dims only on a strict subset of its own dimension. So selecting a row that is the only one left in **its** dimension dims nothing — which `series_legend: false` makes reachable on a dual-encoding point chart, where it strips the colour rows but **not** the shape rows (those follow the top-level `legend` only), leaving a lone overlay row in the colour/annotation dimension beside two live shape rows. The same is already true of a single-series scatter with one keyed overlay. Not chart-type specific. Default true. |
| `legend` | boolean | Set `false` to hide the legend entirely (top/right/figure/PNG export alike) while keeping multi-series coloring, tooltips, and crosshair. Click-to-pin/dim is consequently unavailable, since it's driven through the legend. Default true. Not bar-specific — applies to any chart type with a legend, a grouped treemap included. |
| `chrome.tooltip` | boolean | Turn the floating hover-tooltip card off, from the spec itself rather than a stylesheet — so the PNG export (which re-renders from the spec, never sees CSS) agrees. Hit-testing and the band/point highlight are untouched; only the card is suppressed — on a treemap, the hovered tile's outline and the dimming of the other tiles stay. Applies to any chart type that has a tooltip — which is a real restriction, not a formality: on a chart whose hover is the coordinated cursor or the value pills rather than a card (see `small_multiples.coordinated_cursor` and `barStack.hover`) there is no card to suppress and this switch is a no-op, pills included. Use `chrome.valuePills` for those. Default true. Not bar-specific. On a `line`, `area`, `bar`, `stacked` or `waterfall`, a card with no row to show (an x or category where every series' value is blank) shows its header alone; `tooltip_hide_empty` leaves it out (see that row). The card itself is capped at 320px wide and **wraps** a row label longer than that onto further lines rather than clipping it — including a label with no space or hyphen to break at, which is broken mid-word rather than run out through the border. A row's value is joined to its label by a non-breaking space, so a wrap does not separate them. A long series name, category name, overlay label or (on a `scatter`) axis title therefore makes the card taller, never wider, and never leaves its number outside the card. Wrapping is live-DOM CSS: a PNG export has no card, so nothing about it changes in a download. |
| `chrome.valuePills` | boolean | Turn off the per-segment value pills a reader sees hovering a band (bar, stacked-bar), and the legend-gesture value pills (bar, stacked-bar, dot-plot). A hover pill is the value alone; `tooltip_pill_names` has it name its category or series. On a `waterfall` a delta or `branch` step's pill is its signed change, a `total` step's its level (a blank-valued total's, the running total), and a `skip` step has none. On a horizontal `bar` a hover value pill sits just past its bar's tip (right of a positive bar, left of a negative one); one that would leave the svg there is drawn on the bar's side of the tip instead, over the bar, and one that fits neither way is held inside the svg. On a **faceted** figure it also covers the coordinated cursor's per-series pills, on the hovered pane as well as on the echoed panes. Only the pills go: the guide line, the band/bin highlight, the per-series hover dots, the hovered pane's category echo, and hit-testing are untouched, as is the emphasis of a bar's value printed as a callout (`annotations.points`), which has no pill at all. Default true — **except where `valueLabels.show` has painted the numbers into EVERY segment** (a stacked chart that is not diverging, not a small-multiples pane, and with no segment too thin for its label), where the default flips to **off** so the hover does not repeat them. One skipped segment label keeps the default at true for the whole chart, so that segment still gets a number. That is a change of default, not an override: `true` here still wins and shows both, and `false` still suppresses them anywhere. |
| `chrome.logo` | boolean | Set `false` to leave the logo off the **live** card, for a page that shows its own branding: on every chart type, `timeline` and `treemap` included, on a small-multiples figure, and on the page `tbl-chart render` writes. It does from the spec what `MountOptions.screenChrome.logo: false` does (see `screenChrome` under Customisation); with either one `false` there is no logo, and the title takes the card's full width instead of stopping short of the logo's place. Live-only: the PNG export still draws the logo. Default true. `test/chrome-logo-downloads.test.ts` gates this row. |

Of the hover switches, `chrome` is deliberately just `tooltip` and `valuePills`. `chrome.logo` (above) is not a hover switch; it is accepted on every chart type; a treemap and a statemap accept `chrome.tooltip` and `chrome.logo` only, and a timeline `chrome.logo` only. There is no `chrome.netMarker` or `chrome.legend`: each already has an owning field, and adding a second one here would just be a second formula for the same decision — use `barStack.netDisplay: none` for the net marker (see above) and the top-level `legend: false` (directly above) for the legend.

#### Why `bar` and `stacked` refuse a continuous axis

Both require `xAxisType: categorical`. The rule is stricter than the defect it prevents — one shape
on a numeric axis renders correctly and is refused anyway — so here is what the axis actually does,
and why the exception is not carved out.

Bars are positioned on a **band** scale, which needs a domain of discrete keys. Only the categorical
x-axis builds that domain from the data's x values. On a numeric axis, the domain handed to the band
scale is the numeric domain, `[min, max]` — a two-element array, which the band scale reads as
**exactly two categories: the endpoints**. A row is drawn only if its x *is* one of those two
endpoints. So, measured through the renderer on a vertical single-series `bar`:

| rows | bars drawn | x tick labels |
|---|---|---|
| 2 | 2 of 2 — every row, correctly | `1`, `2` |
| 3 | 2 of 3 | `1`, `3` |
| 5 | 2 of 5 | `1`, `5` |

A two-row chart is complete because its x set *is* its own endpoints. That is a coincidence of how
the domain is derived, not a supported case, and it is refused for three reasons: the exception is
really "numeric **and** vertical **and** exactly two distinct x values" — a rule no author should
have to carry; validation reads the spec, not the data, so narrowing it would make a figure's
validity depend on today's row count, and a working two-row chart would start failing the day its
data grew a third row; and the failure profile of allowing it is the worst available — right at two
rows, quietly short at three, with no warning at any count.

The other combinations fail differently, and none of them silently drop *only* interior rows:
`orientation: horizontal` draws **no bars at all** on any continuous axis and at any row count (its
band domain is built from string categories, which a continuous adapter never produces, so the mark
is dropped whole). `temporal` and `quarterly` draw **every** bar, but stack a second x-axis over the
engine's, leak an internal field name as the axis label, and paint the renderer's warning glyph into
the SVG — which the PNG export re-renders into the published image.

For values over years, ages or percentiles, declare the x values as categories and use `x_order` to
fix their order, or use `chartType: line`. Making a genuine continuous-x bar chart work is a feature
with axis-ordering, hover and export surface; refusing it now is what keeps that an additive change
later.

### Waterfall options

`chartType: waterfall` draws each row as a step of a running total, its kind set by `columns.kind`
(see [Column mapping](#column-mapping)). The `waterfall:` block styles its bars and the lines
between them.

| field | type | notes |
|---|---|---|
| `waterfall.colors.increase` | color | Fill of a `delta` or `branch` step whose value is zero or more. Default `blue`. |
| `waterfall.colors.decrease` | color | Fill of a `delta` or `branch` step whose value is below zero. Default `red`. |
| `waterfall.colors.total` | color | Fill of a `total` step (the start, end and any subtotal levels). Default `grey`, on screen and in the PNG export; its value label and its hover pill's text take the same colour, or its darker shade where it is too light to read as text. |
| `waterfall.connectors` | boolean | Dotted lines joining each bar to the next. Default `true`; `false` draws none. |
| `waterfall.connectorColor` | color | The connectors' color. Default the dim annotation neutral. |

A `category_colors` entry overrides all three fills for its category's bar.

### Histogram options

`chartType: histogram` bins a continuous x column into edge-to-edge bars. `xAxisType` must be
`numeric` or `temporal`. By default the engine bins **raw** rows (one row per observation); mapping
`columns.x0` + `columns.x1` switches to **pre-binned** input instead (see below).

| field | type | notes |
|---|---|---|
| `histogram.bins` | integer | Target bin **count**, at least 1. More than 100,000,000 is a validation error, except where every x is the same, which draws one bin. Ignored when `binWidth` is set. |
| `histogram.binWidth` | number \| string | Bin **width**. Numeric x: a number in x-units. Temporal x: a calendar interval name — `day` \| `week` \| `month` \| `quarter` \| `year` — **or** a plain number (bare, or quoted as `"7"`), interpreted as a day count. The number or day count must be greater than 0. One that cuts the x range into more than 100,000,000 bins is a validation error; the range is one pane's under `small_multiples.mode: per-pane`, and the rows one option keeps under a `menu` control. Any other string, or any string on a numeric axis, is a validation error. |
| `histogram.domain` | `[number, number]` | Explicit binning range `[min, max]`, with `min` less than `max` (validation rejects anything else). Default: the data extent. |
| `histogram.normalize` | enum | Bar-height normalization: `none` (default, raw counts/weights) \| `proportion` (each series' bins sum to 1) \| `density` (each series' area — Σ height × bin width — sums to 1). |
| `histogram.weight` | string | Column **summed** per bin (a weighted histogram) instead of counting rows. Default: row count. Ignored (and rejected — see below) for pre-binned data. |
| `histogram.bin_label` | object | Friendly formatting of the hovered bin's range label. See below. |

**Bin-range hover labels (`histogram.bin_label`).** The hovered bin is named by a friendly label
rather than a mathematical interval. It reaches whichever surface the chart hovers with. A faceted
histogram hovers with the coordinated cursor only when all three hold: `small_multiples.mode` is
`shared` (the default), `small_multiples.coordinated_cursor` is not `false`, and the facet resolves
to two or more panes. There the label is drawn as an echo on the hovered pane's x-axis tick row,
built from the same formatter with the same options as the card so the two agree; the tick labels
the echo's pill covers are hidden while it shows and restored when the cursor leaves. Every other
histogram hovers with the tooltip card, headed by the label and with no echo: a standalone one, a
`per-pane` figure, a shared figure with `coordinated_cursor: false`, and a figure whose facet
resolves to a single pane. `test/hover-claims-defaults.test.ts` gates each case. Numeric x renders
an en-dash range (`47.9 – 50.7`).
Temporal x whose `binWidth` is a calendar interval name collapses each bin to its period name
(`month` → `July 2023`, `quarter` → `Q3 2023`, `year` → `2023`, `week` → `Week of July 2, 2023`,
`day` → `July 5, 2023`); any other temporal binning (a bin count, or a day-count `binWidth`) renders
a month range (`July – September 2023`, or `July 2023 – March 2024` across years).

| field | type | notes |
|---|---|---|
| `histogram.bin_label.unit` | string | Applied to each **numeric** edge, e.g. `"$"`, `"%"`, `" yrs"`. Ignored for temporal labels. A suffix unit that begins with a space (`" yrs"`) is appended once to the range; a tight suffix (`"%"`) attaches to each edge. |
| `histogram.bin_label.unit_position` | enum | `prefix` \| `suffix`. Default `suffix`. |
| `histogram.bin_label.decimals` | integer | Numeric edge rounding. Default: smart trim to ≤2 fraction digits (drops float-accumulation noise). |

**Bin-width precedence:** `binWidth` > `bins` > **auto**. With neither set, the engine picks a bin
count itself via the Freedman–Diaconis rule, falling back to Sturges' rule when the data's IQR is
zero (e.g. a near-constant column). The count is computed the same way in every browser.

**Bin-edge ticks on a date axis.** A temporal histogram of at most 12 bins puts an x tick on every
bin edge when every edge is the first of a month (`binWidth: month`, `quarter` or `year`) and all the
labels fit at the drawn width: four monthly bins from January read `Jan Feb Mar Apr May`. Otherwise,
and with `week`, `day` or day-count bins, the axis picks its own ticks, as on any date axis. So it does
for pre-binned rows whose bins leave a hole, where one series' bins cut across another's, or where two
edges would print the same month with no January edge between them to carry the year (fiscal years from
1 July). A numeric histogram's ticks are always the axis' own.

**Pre-binned input.** Map `columns.x0` + `columns.x1` to the columns holding each row's bin lower/
upper edge; `columns.value` (default `"value"`) supplies the bar height directly, and the engine
draws the given edges as-is rather than computing its own — edges may be uneven. Because there is
no data left to bin, the `histogram` block's binning fields (`bins`, `binWidth`, `domain`,
`weight`) are meaningless in this mode and **validation rejects the spec** if any are set alongside
`columns.x0`/`x1`. (`histogram.normalize` still applies, reusing the same
proportion/density logic over the given bin heights.)

**Overlapping multi-series.** With `columns.series` set, each series draws its own translucent bar
layer over a **shared** set of bins — series don't stack or dodge, they overlay, so the visual
answers "how do these distributions compare" rather than "what's the combined total." `series_order`
still controls z-order and legend/color assignment; a series with no observations in a bin renders
a zero-height bar there (not a gap) so all series share the same bin count.

**Faceting.** Combine `columns.facet` with `small_multiples` as usual. `small_multiples.mode`
governs how bins are computed per pane:

- `shared` (default) — one set of bin thresholds is computed across **all** in-scope rows and
  reused by every pane, so panes share a common x-domain and their bars line up for cross-pane
  comparison.
- `per-pane` — each pane bins only its own rows, independently (its own thresholds, possibly a
  different bin count/domain than its neighbors).

> **Pre-binned + faceting caveat.** The `shared` mode's cross-pane threshold computation only
> applies to **raw** data that the engine bins itself. Pre-binned panes (`columns.x0`/`x1`) already
> carry their own edges per row, and those edges are **not** coordinated across panes in `shared`
> mode — each pane simply renders the edges its own rows supply. If you need pre-binned facets to
> line up on a common x-axis, give every facet the same bin edges yourself in the source data.

### Dumbbell options

`chartType: dumbbell` draws a **connected dot plot**: one dot per series in each category, joined
by a connector "stem", so the **gap** between series is the visual subject — for two or three
values that compare but don't sum (e.g. current-law vs. static vs. collected effective rates).
`xAxisType` must be `categorical`; `orientation` decides the rendering (`horizontal`, default —
categories down the left, values along x — or `vertical`). Map the categorical column via
`columns.category` (or `columns.x`), the value via `columns.value`, and the dot identity via
`columns.series`. Series color/order/labels reuse the shared `series_*` fields; category order
reuses `category_order` (or `x_order`); faceting reuses `columns.facet` + `small_multiples`.

| field | type | notes |
|---|---|---|
| `orientation` | enum | `horizontal` (default; categories on the y band, values on x) \| `vertical`. |
| `series_marker` | object | Per-series dot style: `filled` (solid series color) \| `hollow` (ring — series-color outline, and the center is a HOLE, so the connector stem and whatever the figure sits on show through it) \| `ink` (filled neutral ink). Unlisted series default to `filled`. Lets "static/ask" read hollow and "collected" filled. The legend swatch matches (a hollow series shows a ring). |
| `connector` | object | Stem styling: `connector.color` (a palette name or a CSS color; see [Colors](#colors)), `connector.width` (px, default 1.5), `connector.style` (`solid` default \| `dashed` \| `dotted`). Default a subtle neutral line drawn behind the dots. A single-dot (or exactly-coincident) category draws no stem. |
| `dot_radius` | number | Dot radius in px. Default 5. |
| `gap_annotation` | boolean \| object | Label the numeric gap between two series in each category. `true` uses the first two series in order; an object names them: `{ series_a, series_b, format? }`. `format` (else `value_format`) formats the number, to 1 decimal place unless it sets `decimals`. It is the absolute difference, printed `Δ2.3`, in the axis' unit under `axis_units`. Where it goes, and the header a chart of three or more series gives it: see **Gap label placement** below. Default off. |
| `value_axis_title` | string | Accepted and has no effect. |
| `value_format` | object | Number format for values in labels: `{ decimals, prefix, suffix }` (e.g. `{ decimals: 1, suffix: "%" }`). Thousands group only under `thousands_separator`. A treemap uses the same field differently — thousands always grouped, `decimals` defaulting to 0; see [Treemap options](#treemap-options). |

The value axis **fits the data** and does **not** force a zero baseline (a 2%–35% rate view keeps
its useful range); zero is included only when the dots cross it, and a zero rule is drawn there.
`yAxisPolicy.includeZero: true` extends the fitted axis to 0 instead; a pinned `yAxisPolicy.min`
or `max` still sets its own end.
Faceted vertical dumbbells share a common value scale by default (`small_multiples.mode: per-pane`
gives each pane its own). A horizontal dumbbell (orientation omitted included) has no panes:
`columns.facet` is rejected there, and `columns.section` groups its rows on one value axis (see
[Small multiples](#small-multiples)).

**Gap label placement: three or more series.** Among three dots a label does not say which two it
measures, so all the labels stand outside the plot under a header that names the pair:
`Gap, <series_a> to <series_b>`, by `series_labels` name, in the order `gap_annotation` gives them
(under `true`, the first two series in order). On a horizontal dumbbell they are a column at the right
edge, one label on each row, and the plot gives up the column's width; a long header wraps. On a
vertical dumbbell they are a row over the plot, each above its own column, with the header above them
at the left; labels too wide for their columns take a second or third line, and
overlap past that. Two equal values print
their zero (`Δ0.0`), and a category missing either value prints nothing, nor does one whose pair the
value axis cuts (below). In small multiples the count
is the figure's series, each pane has its own header, and the panes' plots stay aligned.

**Gap label placement: two series.** Two equal values get no label. On a horizontal dumbbell the label sits on its row's own line: on the stem,
centred between the two dots it measures, when it fits there and no other dot lies between them; else
just right of the row's last dot; else, where the plot ends too soon, just left of its first dot. A
row with room for neither takes its widest stretch between two dots, and a plot too narrow for that
puts the label above the row. On a vertical dumbbell the label sits right of the stem, level with the
gap's midpoint; where that would cover another column's dots, stem or label, or leave the plot, it
goes left of the stem, else above the column's top dot, else below its bottom one, and stays on the
right when none of those is free.

**Gap labels on a clipped axis.** Where `yAxisPolicy.min` or `max` leaves dots off the value axis, a
category gets a gap label only when both dots it measures are on the axis; a dot exactly at an end of
the axis is on it. With either one off, the row or column has no label (a blank in the three-series
column, not a zero), since the gap it would state is not the gap drawn. With three or more series, a
chart left with no label at all has no header and keeps no room for one (in small multiples a pane
keeps the room the others need, so the plots stay aligned).

**Hover & coordinated cursor.** Hovering anywhere in a category's band (a row for horizontal, a
column for vertical) highlights that band and shows a tooltip listing each series' value. In a
faceted vertical dumbbell the cursor is coordinated — hovering a category echoes the band highlight on every
pane (unless `coordinated_cursor: false`).

**Sections (horizontal).** `columns.section` groups the categories into labeled blocks with bold
headers in the left gutter, exactly like horizontal bars (`section_order` / `section_labels`
control order and header text), and a label may repeat across sections (see
[Section axis](#section-axis-horizontal-charts)). Horizontal orientation only.

```yaml
chartType: dumbbell
orientation: horizontal
xAxisType: categorical
columns: { category: group, series: measure, value: rate }
category_order: [Quintile 1, Quintile 2, Quintile 3, Quintile 4, Quintile 5]
series_order: [current_law, static, collected]
series_labels: { current_law: Current law, static: Static rate, collected: Collected after behavior }
series_marker: { current_law: ink, static: hollow, collected: filled }
value_format: { decimals: 1, suffix: "%" }
gap_annotation: { series_a: static, series_b: collected }
```

### Timeline options

`chartType: timeline` draws dated events along a rule: **point** events as dots, **spans** as bars,
and **open-ended** spans as bars that run to the end of the rule and fade out. One CSV row per event,
mapped with `columns.x` (the start date), `columns.end`, `columns.label`, `columns.description` and
`columns.date_label` (see [Column mapping](#column-mapping)). It requires `xAxisType: temporal`
(start dates follow the [date grammar](#dates); an impossible calendar date is a validation error) and has
no value axis. There is no hover and no tooltip — every label is always drawn — but the legend still
pins and dims categories. The `timeline:` block and the four timeline-only column roles are
validation errors on every other chart type.

| field | type | notes |
|---|---|---|
| `orientation` | enum | `horizontal` (default) \| `vertical` — oldest at top, each event's label beside its item (see **Vertical layout** below); at least 400px tall, growing as the labels need. |
| `timeline.spacing` | enum | `proportional` (default — distance along the rule is elapsed time) \| `even` (every distinct date, span ends included, gets an equal slot; use it when only the order matters). |
| `timeline.lanes` | boolean | Separate tracks for the categories. On a horizontal render, one track per category, stacked top to bottom in `series_order` and named in a left gutter, and each lane's labels sit above it only; long lane names wrap, and the gutter never takes more than 30% of the width. On a vertical render (authored, or switched on screen — see `auto_vertical`), exactly two lanes draw by default as two side-by-side tracks and three or more share one track — see `timeline.vertical_lanes`. Wherever lanes are drawn, the legend's category rows default off, since the lane names label the categories; `series_legend: true` brings them back. Default false. |
| `timeline.vertical_lanes` | enum | How `timeline.lanes` draws on a vertical render, authored or switched on screen, in the PNG as on screen. `columns` (default): exactly two lanes draw as two side-by-side tracks near the centre, each named at the top of its track; the first lane labels to the left of its track, right-aligned, and the second to the right, and each lane's overlapping spans stack outward, away from the other lane. `single`: two lanes draw as one track, exactly as with no lanes, so the legend's category rows default on. Three or more lanes always draw one track, whatever this field says, with the legend's category rows on by default as without lanes; an explicit `columns` then makes `tbl-chart validate` warn. Any other value is a validation error. |
| `timeline.axis` | boolean | Adds sparse date ticks, at the axis tick size and colour; on a vertical timeline they sit in a column just left of the leftmost label or mark, moving with the centred timeline. **A vertical render omits the ticks when that column does not fit** beside the label columns narrowed to their widest date word (neither past 360px, the left one never past 40% of the width; with lane columns, both to the wider lane's), the span sub-tracks at their narrowest (with lane columns, both lanes') and the fixed gaps — so an authored axis can disappear on a narrow screen. A validation error with `spacing: even`, where ticks would imply proportional gaps. `x_axis_title` is accepted on a timeline only with it, and is drawn only when ticks are: a render that omits them omits the title too, on screen and in the PNG. Default false. |
| `timeline.date_format` | string | d3 `timeFormat` pattern for the bold date text. Default from the data: `%Y` when every date is 1 January, `%b %Y` when every date is the 1st of a month, otherwise `%b %-d, %Y`. A span reads `2031 – 2035` and an open-ended one `2040 –` (read to a screen reader as "2040 onward"; a `columns.date_label` override is read as written); a range too long for its line breaks after the en dash (the dash stays on the first line). `columns.date_label` overrides it row by row. |
| `timeline.label_width` | number | The width, in px, that a horizontal label's text wraps to. 60–400. Default 150. A title or description word wider than this breaks across lines: after the last hyphen or slash in it that fits, else as late as fits with a hyphen added between two letters (none beside a digit, or in Chinese or Japanese text). A date word never breaks at this width; it widens its label instead. A vertical label ignores it. |
| `timeline.max_rows` | integer | Label rows allowed on each side of the rule (above each lane, with lanes). 1–6. Default 2. |
| `timeline.auto_vertical` | boolean | On screen, a horizontal timeline renders vertical when the chart is narrower than 480px or its labels need more than `max_rows` rows, re-checked on every resize. The width is the chart's own, so a right-hand legend beside it counts against it. An authored `orientation: vertical` never switches. Default true. |

Categories come from `columns.series` (optional; one category draws no legend by default). `series_order` sets
the lane order, `series_colors` and `series_labels` work as on other charts, and `projected_field`
draws a flagged point hollow and a flagged span dashed. `legend: false` hides the legend, and
`series_legend: false` drops its category rows.

**Pinned axis.** `xAxisPolicy.min` and `xAxisPolicy.max` set the dates the axis starts and ends at,
each a year (`1995`) or a date (`1995-06-30`), exact and not rounded out; without them it runs from
the first date in the data to the last. Set alone, one leaves the other end at the data's own date.
An event wholly past a bound is not drawn, and `tbl-chart validate` warns of each one; an event on a
bound is drawn. A span across a bound is cut there and keeps its full dates in its label. An
`ongoing` event runs to the axis's end. Where a lone bound leaves no date on its open side (`min` at
or after the data's last date, `max` at or before its first), the axis runs one step past the bound,
365 days where all the dates and the bound are one date. A pinned axis with no event on it is a
validation error, as are `min` equal to or after `max`, either bound with `timeline.spacing: even`
(which has no date scale), and `xAxisPolicy`'s other fields: `tickCount`, `anchorAtZero`, `markers`
and `bands`.

**Label placement (horizontal).** Labels alternate above and below the rule in date order, starting
above; events on the same date keep their CSV order. Each label takes the nearest free row on its
side, then on the other side. Within `max_rows`, a row whose stem does not pass through another label
is preferred, even on the other side — a preference that never changes whether the timeline fits in
`max_rows`. A label near the frame edge shifts inward while its stem stays on its date. The label of a
point event at the first or last date is centred on it, and the track's end moves in to leave it room.
Label widths are estimates; where one would be cut at the frame at its real width (arrows, say, or a
font the page draws in Figtree's place), its real width is used instead, so no label or lane name is
cut. For an end label the track then moves in further, but not to less than a third of the chart's
width (beside the lane names, with lanes) for that extra room: past that only the end that needs less
moves in, or neither, and a label without room shifts inward. A label wider than the chart wraps in
it. This never turns a timeline vertical. Overlapping
spans stack into separate sub-tracks, and a span on an outer sub-track is labelled above the rule,
its stem rising from its own bar. Point markers carry a ring of the background colour, so a dot stays
visible on a bar of the same colour, and stems run beneath the labels. Labels are never dropped: a
timeline that needs more than `max_rows` rows gets extra rows. The chart is as tall as its rows
need.

**Vertical layout.** Each event's label sits beside its item as one block, starting with its bold
date line(s) above the title. Two lanes drawn as lane columns follow `timeline.vertical_lanes`; the
rest of this paragraph describes a single track. Overlapping spans stack into sub-tracks left of the
rule, and a span on an outer sub-track labels to the left of them, right-aligned, ending just short
of the leftmost bar. Point events and spans on the main rule label to the right of the rule. Each
side stacks its own labels, so a label can be pushed below its item by one above it on its side.
A main-rule label that would be pushed on the right moves to the left of the rule instead,
right-aligned, when the left pushes it less (not at all, where the left is clear at its date) — but
only if no word of it would have to split in the left column, no outer-sub-track bar runs at its
date or beside where it would land (next to one it would read as that bar's label), and no
outer-sub-track span's label has to move for it. A label still pushed below its item, on either
side, is joined to it by an elbow leader, which leaves from beside its item on the rule or, for a
span on an outer sub-track, from that span's own bar. Moving labels left never costs leaders: a
timeline never has more of them than it would with every main-rule label kept on the right.
The left label column exists only when some label sits in it. Each column wraps its labels at the
width they need — the left one at most 40% of the chart's width, the right one at most what
remains — and neither wraps wider than 360px. When sub-tracks crowd, the band narrows first and then
the left column, down to its widest date word: dates wrap between words or after a range's en dash
rather than push text off the chart, and a date word wider than its whole column is split. A label that
would be cut at the frame at its real width wraps in its column by that width. Each
column is then only as wide as its widest label, and the timeline — tick column, labels, band and
rule — is centred in the chart's width, so extra width becomes equal margins on both sides. With no
left column, the right column wraps as if the rule sat at least 15% of the chart's width in from the
left edge, unless that would leave it narrower than its widest date word; the timeline is still
centred.

On screen a timeline renders at the card's own width, down to 280px, rather than scrolling: with
`auto_vertical` (the default) it renders vertical below 480px, and with `auto_vertical: false` it
stays horizontal. A card narrower than 280px gets a 280px chart.

**PNG export** always renders the authored orientation — it never switches to vertical — and sizes
the image's height to the timeline's content. A horizontal timeline renders at the export's chart
width (744px with a right-hand legend, the full 920px otherwise). A vertical one downloads as a
portrait image: its labels wrap as they would in a 560px chart, and the image is then trimmed to the
timeline, 360–640px wide (a 280–560px chart plus margins), with the timeline centred in it; a label
that would be cut there widens the image, up to 640px, before it wraps. The
logo takes a row of its own at the top right, and the title starts below it. The title, subtitle,
note and source wrap to the frame's width less its margins, breaking where a [pane
title](#horizontal-panes) does, so a stretch with no such break that is wider than that (a long file
name, say) is not broken and runs past it. An `x_axis_title` is centred and wraps to
the same width, a stretch wider than it split. The legend always sits above the chart, whatever
`legendPosition` says, its rows and any over-long label wrapped to fit — except a row whose markup a
`legendKey` hook changes, which is drawn as returned, unwrapped.

`tbl-chart validate` passes but warns when a timeline has more than 20 events, when a horizontal one
needs more than `max_rows` rows at its export width (the warning names the width), when an event lies
past `xAxisPolicy.min` or `max` and is not drawn (one warning each, naming the event), or when
`timeline.lanes` meets an explicit `timeline.vertical_lanes: "columns"` and three or more lanes (a
vertical render draws those on one track).

**Accepted fields.** A timeline accepts only `chartType`, `title`, `subtitle`, `note`, `source`,
`xAxisType`, `data`, `tags`, `print`, `columns` (roles `x`, `end`, `label`, `description`, `date_label`,
`series`), `series_order`, `series_colors`, `series_labels`, `palette`, `series_ramp`, `projected_field`, `orientation`,
`legend`, `legendPosition`, `series_legend`, `x_axis_title` (with `timeline.axis`), `xAxisPolicy` (`min` and
`max` only), `chrome` (`chrome.logo` only) and `timeline`.
Every other field is a validation error — among them `annotations`, `overlays`, `shading`, `rug`,
`confidence_bands`, `small_multiples`, `title_selectors`, every `tooltip_*` field, every other `chrome` key,
`value_prefix`, `value_suffix`, `value_format`, `yAxisPolicy`, `projected_style`,
`color_legend_title` and every other chart type's options — as is any other column role.

```yaml
chartType: timeline
title: "Policy and workforce timing"
subtitle: "Cohort milestones"
xAxisType: temporal
columns: { x: date, series: kind }
series_order: [policy, cohort]
series_colors: { policy: blue, cohort: amber }
series_labels: { policy: Policy, cohort: Cohort milestone }
data: data.csv
```

### Treemap options

`chartType: treemap` draws a part-to-whole composition as nested rectangles, one **tile** per CSV
row (a zero value draws none), its area proportional to its value less the gutters (see **Layout**
below). It suits many categories of very different sizes, where a stacked bar gets
crowded. Map the tile's name with `columns.x`, its size with `columns.value`, and an optional
**group** with `columns.series` (one level of grouping only).
It requires `xAxisType: categorical` and has no axes. With two or more groups, a legend names them
(see **Groups and the legend** below). The `treemap:` block is a validation error on every other
chart type.

| field | type | notes |
|---|---|---|
| `treemap.label_value` | enum | The number drawn with each tile's name: `share` (default — the tile's percentage of the grand total) \| `value` (the tile's value, formatted by `value_format`) \| `none` (the name alone; the share still appears in the hover card and the tile's screen-reader label). |
| `treemap.shading` | enum | `size` (default): tiles are shaded by size rank within their group (among all tiles, with no groups), largest darkest — see **Groups and colour** below. `none`: every tile is its group's colour as resolved — its `series_colors` value as written (a tier such as `violet-300` included), else the palette's colour for it: its hue's base colour for the first seven groups, a lighter tier of the hue from the eighth on (see **Groups and colour** below); flat data is blue. Distinct from the top-level `shading`, which a treemap rejects. |
| `treemap.share_decimals` | integer | Decimal places on every share, 0–3. Default 1. |
| `treemap.tooltip_values` | enum | Which built-in rows the hover card shows: `both` (default — Value, then Share) \| `share` \| `value` \| `none` (the card keeps its header, the `treemap.tooltip` rows and the `treemap.tooltip_note` cell). The tile's screen-reader label keeps both numbers whatever this says. |
| `treemap.value_label` | string | Label of the hover card's Value row. Default `Value`. An empty string is a validation error. |
| `treemap.share_label` | string | Label of the hover card's Share row. Default `Share`. An empty string is a validation error. |
| `treemap.tooltip_group` | boolean | Whether the hover card's header names the tile's group after the tile (`Medicare · Mandatory`). Default `true`; `false` shows the tile's name alone. No effect on data with no groups, whose header is the name alone either way. The tile's screen-reader label keeps its group-first wording regardless. |
| `treemap.tooltip_note` | string | A column whose cell closes the hover card: below a divider, after every row, in regular (not bold) weight, printed exactly as the CSV holds it and wrapping within the card. A blank cell draws no note and no divider for that tile. Must be a column in the data (a validation error names it otherwise). Shown with any `treemap.tooltip_values`, `none` included. |
| `treemap.tooltip` | array | Extra hover-card rows, in order, after the built-in rows. Each `{column, label?, format?}`. `column` must be a column in the data; `label` defaults to the column name, and an empty `label` is a validation error. Without `format` the cell prints exactly as the CSV holds it, numbers included (a year `2024` prints `2024`). With `format` (`{decimals, prefix, suffix}`, formatted as `value_format` is on a treemap), a numeric cell is formatted and a text cell still prints as written. A blank cell drops that row from that tile's card. |
| `value_format` | object | `{decimals, prefix, suffix}` for every value a treemap prints: tile labels with `label_value: value`, the hover card's Value row and each tile's screen-reader label. Thousands are grouped with commas (`$28,452`) and `decimals` defaults to 0. This always-on grouping is a treemap behaviour: a dumbbell's gap label, the other user of this field, prints no separators unless the chart sets `thousands_separator` (`test/treemap-claims.test.ts`). `value_prefix` and `value_suffix` are validation errors on a treemap. |
| `tooltip_decimals` | integer | Decimal places on the hover card's Value row. Default `value_format.decimals`, else 0. |

**Data.** One row per tile. A negative, blank or non-numeric value is a validation error naming the
row, as is a blank name, a blank group cell on a grouped treemap, the same name twice within one
group or, with no groups, twice anywhere (the error names both rows), data whose every value is
zero, and values too large to total. A tile whose value is 0 is not drawn, and `tbl-chart validate`
warns, naming its row. Keys of `series_order`, `series_colors` and `series_labels` must name groups
in the data; on a treemap with no groups, any key in them is a validation error (the bar chart's
`series_colors: {"": color}` idiom included), since there is no group for it to name.

**Layout.** Squarified unless another layout labels at least 2 more tiles (see **Choosing the
layout and size** below), and deterministic: the same data always draws the same tiles. Tiles are
sorted by value, the largest first and top-left; equal values keep their CSV order, and values
equal to 12 significant digits count as equal. With groups, each group is one block: blocks are
sorted by group total, largest first, ties (to 12 significant digits, so `0.1 + 0.2` ties `0.3`)
broken by `series_order` and then by first appearance, and within a block its tiles are sorted as
above. A 2px gutter separates tiles and a 4px one separates group blocks. Tile areas are
proportional to value at one scale across the whole chart, groups included, less those fixed
gutters, which take relatively more from a small tile (a sliver can be left with no area at all).
When a group's largest tile — its first in the order above, so values equal to 12 significant
digits count as equal and the earlier row is first — cannot hold its label (see **Tile labels**),
that group's tiles alone are laid out again inside the same block, trying in turn full-width rows
from the largest down, full-height columns from the left, and a balanced split by value, and the
first under which that tile's label fits is kept (squarified if none). The block's position and
size never change, and tile areas stay proportional to value as above.

**Choosing the layout and size.** Six layouts are tried, in this order, at the base size (14px, or
12px below 600px wide): three squarified ones, aiming at tiles with an aspect ratio of 1 (square),
of d3's default (the golden ratio, about 1.6) and of 2; then full-width rows from the largest down,
full-height columns from the left, and a balanced split by value. Each is scored by the tiles it
labels (under the rule in **Tile labels**). The squarified layout that labels the most is taken,
the earlier on a tie, unless rows, columns or the split label at least 2 more tiles than it; then
the first of those with the most is taken instead. On a chart narrower than 400px the six are tried
again at 11px under the same rule, and the 11px pick is drawn only when it labels more tiles than
the base size's. With no groups the layouts arrange the tiles themselves. With groups they arrange
the group blocks, and only on a chart narrower than 600px: at 600px and wider the blocks are always
squarified at d3's default ratio. A block's own tiles are squarified at d3's default ratio whatever
arranges the blocks (or re-laid out inside the block, as above). Every layout shares the area by
value, so tile areas stay proportional.

**Groups and colour.** Groups take the categorical hues in turn — blue, amber, violet, green, red,
rose, russet — first the groups `series_order` lists, in its order, then the rest in order of first
appearance. Data with no groups is blue. That, and breaking ties between equal group totals, is all
`series_order` does on a treemap: it does not filter (every group draws) and does not set the layout
order. `series_colors` sets a group's colour: a hue name or one of its tiers (`green`, `violet-300`)
picks that hue family, and a colour on none of the hue ramps (a raw hex such as `#5B4B8A`) fills
every tile in the group as written. With `shading: size`, tiles are shaded by rank, the largest
darkest, with shades taken from a band around their colour as resolved — a group's `series_colors`
value, else the palette's colour; with no groups, blue — ranking within each group, or among all
tiles with no groups. The band is four tonal tiers on the colour's hue ramp: the tier the colour
sits nearest in lightness, one tier darker and two lighter, shifted inward where the ramp runs out
so it keeps four tiers — `500` to `200` for blue, which sits nearest `blue-400`; `300` to `50` for a
colour nearest `200`, `100` or `50`; `700` to `400` for one nearest `600` or `700`. Between each
pair of adjacent tiers the engine adds a half-step, their midpoint in CIELAB, so a band is seven
shades: blue's run `500`, 450, `400`, 350, `300`, 250, `200`. Ranks spread evenly over the seven,
rank *r* of *n* taking shade round(*r* × 6 / (*n* − 1)), darkest first: seven tiles take one shade
each, two take the darkest and the lightest. A group of exactly one tile — or data with no groups
and one tile — takes no shade from the band: it is drawn in its colour as resolved, the legend
chip's colour. Rank, not value, decides the shade, so a few large tiles do not wash every small one
out to the same pale shade. The half-steps are not palette tokens: the engine computes them, and
none has a name a figure could set (`blue-450` is rejected at load, as any unknown colour name is;
a raw hex equal to one is accepted like any raw hex, and, being on no ramp, fills its group flat).
House style asks that the colours a figure specifies be palette tokens; colours the engine computes
from them, as here, need not be. Text on a tile is white or navy (`#1A1A2E`), whichever differs more
from its fill in lightness (see **Text on a shade** under [Colour scale](#colour-scale-color_scale)).
Past seven groups the hues repeat, in the same order, from the eighth group in hue order, as a
lighter tier of the hue — `blue-200`, `amber-50`, `violet-200`, `green-100`, `red-200`, `rose-50`,
`russet-300` for the 8th to 14th groups, then again from the 15th. With `shading: none` that tier is
its tiles' colour; with `shading: size` its tiles take the band around it, which is lighter than the
first group of its hue's for blue, violet, green, red and russet, and the same band for amber and
rose (their palette colours already sit at the light end). A group with its own `series_colors`
entry still counts toward that order. `tbl-chart validate` warns on more than seven groups with no
`series_colors` set. With `shading: size`, data with no groups stays within blue's band, so it never
uses the blue ramp's `700`, `600`, `100` or `50` tiers, and a group uses a `50` tier only when its
colour sits nearest `200`, `100` or `50` — among the palette's colours, the default amber and rose
groups and every lighter repeat except russet's (`russet-300`, whose band is `400` to `100`). With
`shading: none`, a group's tiles are a `50` tier when its `series_colors` sets one, or, with no
`series_colors` entry, when it is the 9th or 13th group in hue order or any seventh after either
(16th, 20th, …): the palette's `amber-50` and `rose-50` repeats. With `palette: extended` the
groups from the 15th in hue order take computed hues instead of those repeats (see
[Palette](#palette)); being on no tonal ramp, each such group fills its tiles flat with its hue
under either `shading`.
`series_labels` renames a group in the legend, the hover card and the screen-reader labels.

**Groups and the legend.** With two or more groups, the chart's legend names them, as on other
charts: one row per group, in hue order, each labelled by `series_labels` (else the group's name)
beside a chip of the group's colour as resolved — its `series_colors` value, else the palette's
colour — the colour its tiles' band is built around. With `shading: size`, a group of two or more
tiles is drawn from the band's darkest shade to its lightest, and the chip lies between them in
lightness for every palette colour except `navy`, which borrows blue's ramp and is darker than its
darkest tier. A one-tile group is the chip's own colour, as is every tile with `shading: none`; for
a colour on no ramp, every tile is that colour. Data with no groups, or a single group, draws no
legend.
`legend: false` hides it; `series_legend: false` drops the group rows, and with no other rows on a
treemap that hides it too. The legend sits above the treemap; `legendPosition: right` puts it in a
column beside the treemap instead, the rows in the same order, on a card wide enough for the column
(see `legendPosition`), the treemap laid out at the narrower width that leaves — in the PNG export
as on screen. `legendPosition: right` with no legend rows to show (data with no groups, a single
group, or `series_legend: false`) reserves no column: the treemap takes the card's full width, on
screen as in the PNG. Hovering a row dims every other group's tiles, clicking a row (or a tile) pins
its group, and the reset button beside the legend clears the pins. The tile hover (see **Hover**)
works alongside it: leaving a tile restores whatever the legend had set.

**Tile labels.** Every label in a chart is drawn at one size: 14px on a chart at least 600px wide,
12px on a narrower one (so the 920px PNG is 14px), or 11px below 400px wide where that labels more
tiles (see **Choosing the layout and size**). A tile shows its name in bold above its number,
the number at the same size in medium weight, left-aligned in the tile's top-left corner and fitted
inside a 6px padding on every side; the name wraps at spaces, to at most three lines. Where that
does not fit, the name and number are tried on one line. Tiles are labelled largest first within
each group (with no groups, among all tiles; values equal to 12 significant digits, as in
**Layout**, in layout order), and labelling stops at
the first tile whose label does not fit: that tile and every smaller one in its group are left
unlabelled, so a group never labels a tile while leaving a larger one of its own bare. Groups are
labelled independently, so a tile in one group can be labelled while a larger one in another is
not. An unlabelled tile is still named by its hover card and screen-reader label. A label is never
drawn smaller to make it fit, never truncated or ellipsised, and a tile never shows its number
without its name.

**Size.** The treemap's height follows its width: width ÷ height is 2.0 at 720px and wider, 0.8 at
280px and narrower, linear in between, and the treemap is never more than 460px tall. On screen it
renders at the width the card leaves it (the card's own, less the column of a right-hand legend),
never narrower than 280px, and is laid out afresh on every resize, so a tile can gain or lose its
label. The **PNG export** re-renders at the full 920px chart width, or 744px beside a right-hand
legend, through the same layout and labelling, and sizes the image's height to the treemap (or to
a right-hand legend column taller than it); the PNG can therefore label different tiles than a
narrower screen does.

**Hover.** Hovering a tile outlines it (2px, navy), dims the other tiles slightly, and shows the
hover card. Its header is the tile's name, then, when the data has groups, the group's name as
`series_labels` gives it (`Medicare · Mandatory`); `treemap.tooltip_group: false` shows the tile's
name alone. Below the header come **Value** (`value_format`, at `tooltip_decimals`) and **Share** —
the rows `treemap.tooltip_values` selects, labelled by `treemap.value_label` and
`treemap.share_label` — then the `treemap.tooltip` rows and, last, below a divider, the
`treemap.tooltip_note` cell where it is not blank. `chrome.tooltip: false` removes the card; the
outline and dimming stay. Like every tooltip, the hover is screen-only and absent from the PNG. A
treemap's card calls `hooks.tooltip` and `hooks.tooltipHeader`, and entering a tile fires `onHover` /
`tbl-hover` (see [Customisation](#customisation)). The hover is pointer-only: tiles are not
keyboard-focusable.

**Accessibility.** The chart's SVG is a `role="group"` labelled with the title. Each tile is a
`role="img"` whose `aria-label` reads `[Group · ]Name, <share> of total, <value>` — `Housing, 33.4% of
total, $28,452` — with both numbers whatever `label_value` says, so an unlabelled tile is
described in full. The tile labels are hidden from assistive technology so they are not read twice.

`tbl-chart validate` passes but warns on zero-value rows (naming them), on more than 30 tiles, when
more than half the tiles are unlabelled at the export's chart width (920px, or 744px beside a
right-hand legend), and on more than seven groups with no `series_colors` set.

**Accepted fields.** A treemap accepts only `chartType`, `title`, `subtitle`, `note`, `source`,
`xAxisType`, `data`, `tags`, `print`, `columns` (roles `x`, `value`, `series`), `series_order`,
`series_colors`, `series_labels`, `palette`, `value_format`, `tooltip_decimals`, `chrome` (`chrome.tooltip`
and `chrome.logo` only), `legend`, `legendPosition`, `series_legend` and `treemap`. Every other field is a validation
error — among them `value_prefix` and `value_suffix` (use `value_format`), `series_ramp`, `annotations`,
`overlays`, `small_multiples`, the top-level `shading`, every axis field and every other chart
type's options — as is any other column role.

```yaml
chartType: treemap
title: "Federal outlays by category"
xAxisType: categorical
columns: { x: category, value: outlays, series: kind }
series_order: [Mandatory, Discretionary, Net interest]
value_format: { prefix: "$", suffix: " billion" }
treemap:
  tooltip:
    - { column: change, label: "Change from 2023", format: { decimals: 1, suffix: " pp" } }
data: data.csv
```

### State map (`chartType: statemap`)

`chartType: statemap` draws the 50 states and the District of Columbia, each filled by its value
through a colour scale and labelled with its two-letter abbreviation: as a grid of equal square
tiles, 12 columns by 8 rows (the IRS Data Book's grid), by default, or as the states' outlines
(`map.layout: outline`). It has no axes, so `xAxisType` may be omitted.
The `map:` block is a validation error on every other chart type.

| field | type | notes |
|---|---|---|
| `map.columns` | object | `{ state?, value?, note? }`: the data columns holding each row's state (default `state`), its value (default `value`) and, optionally, a note the hover card shows. Each column named must exist in the data (a validation error names it otherwise). |
| `map.layout` | enum | `tiles` (default) \| `outline`: the tile grid (see **Tiles**) or the states' outlines (see **Outline**). |
| `map.labels` | array | Up to 3 callouts on the map, each `{ pick, text?, dx?, dy? }` (`pick` is `highest` or `lowest`) or `{ state, text, dx?, dy? }`, on either layout (see **Labels**). A `state` must name one of the 50 states or DC, by its name, abbreviation or FIPS code (a validation error otherwise). `dx` and `dy` move the text by that many px, `dx` positive to the right and `dy` positive **up**, as on `annotations.points`: numbers from -2000 to 2000 (a validation error otherwise; see **Moving a label**). |
| `map.color_scale` | object | `{ type?, hue?, hues?, midpoint?, classes?, breaks? }`: the scale the tiles are filled by, as described under [Colour scale](#colour-scale-color_scale). It wins over a top-level `color_scale`; with neither, the scale's defaults apply (five `quantile` classes of blue). |

A statemap reads only these other fields: `title` (with `title_selectors`), `subtitle`, `note`,
`source`, `data`, `tags`, `print`, `xAxisType` (ignored), `color_scale`, `legend`, `controls` (menus only),
`value_prefix`, `value_suffix`, `value_format.decimals`, `thousands_separator`, `tooltip_decimals`,
`tooltip_units`, `tooltip_significant_digits`, `data_units`, `axis_units`, `axis_decimals`, and
`chrome.tooltip` and `chrome.logo`. Any other
field, any other `chrome` key, `value_format.prefix` or `.suffix`, at the top level or in a menu
option's `patch` (use `value_prefix` and `value_suffix`), and a `series` or `range` control are validation errors on a statemap, reported
before any other rule's.

**Data.** One row per state. A row's state cell names it by its name or two-letter abbreviation
(any letter case) or by its FIPS code, with or without the leading zero (`06` or `6`);
`Washington, D.C.` also names DC. A row naming anything else, such as Puerto Rico, `United States`
or a region, is skipped: it draws no tile and does not count toward the scale's breaks. Two rows
naming the same state among the rows drawn at once are a validation error; with a filtering title
selector, or a menu control with a `column`, that is checked per selection and option (a menu
option keeps the rows whose cell is its `column_value`, else its `id`), so one row per state for
each year is fine.

**Tiles.** At full size a tile is 40px square with 2px between tiles, so the grid is 502px wide; on a
wider chart it is centred, and on a narrower one the whole grid is scaled down to fit. A tile is
filled with its value's shade, and its abbreviation is white or `#1A1A2E`, whichever the shade takes
(see **Text on a shade**). A state with no row, a blank value or a value that is not a number (such
as `(D)`) is drawn in the no-data style: the pale fill with a dashed outline.

**Outline.** `map.layout: outline` draws the states' outlines, with Alaska and Hawaii inset at the
lower left, in a 975 × 610 frame: at full size, centred, on a chart at least that wide, and scaled
down to the width on a narrower one. States are filled as tiles are and meet along a thin white
border; a state with no value takes the no-data fill with a dashed outline. The District of
Columbia, a few pixels across at full size, is a circle 6px across at its centre, drawn over its
neighbours; pointing at the circle points at DC. Each state's
abbreviation sits at its centre (moved a little for Michigan, Florida and Louisiana) at 10px in the
fill's ink (Hawaii's falls on open water between its islands, so where that ink is white it takes
the dark heading ink instead, and on a smaller map, where its place would run into an island, it
moves a few pixels to the nearest place 1px clear of them all), except for the states too small to hold it: Vermont, New Hampshire, Massachusetts, Rhode
Island, Connecticut, New Jersey, Delaware, Maryland and DC, labelled in the Atlantic, each with a
thin leader to its state. Pointing at one of those labels points at its state. A map drawn at under
45% of full size (narrower than about 439px) has no abbreviations; DC's circle is still drawn.

**Labels.** `map.labels` draws up to three callouts, on either layout.
`{ pick: highest }` labels the state with the highest value drawn and `{ pick: lowest }` the
lowest, among the rows the title selectors keep (so each year labels its own), the first by name of
a tie, and none when no state has a value. `{ state, text }` labels the state named. In `text`,
`{state}` is the state's name and `{value}` its value as the hover card formats it
(`value_prefix`, `value_suffix`, `thousands_separator`, `tooltip_decimals`, `tooltip_units`,
`tooltip_significant_digits` and `data_units`), or `No data`; any other text,
braces included, prints as written. A `pick` with no `text` reads `Highest: {state}, {value}` (or
`Lowest: {state}, {value}`). A state takes one callout, its first entry's, and an entry whose text
is blank draws none. Callouts are in the house callout style (11px, weight 600, the heading colour,
with a white halo), each near its state: in the map's empty space, such as the tile grid's empty
cells or the sea, or just past the map's edge. A callout's text stays 6px clear of every tile or
state, abbreviation, Atlantic label and its leader, and other callout. A 1px leader of at least 16px
runs from the text to a dot on the state, no more than 45 degrees off level (for a text beside the
state) or off upright (for one above or below it). For DC on an outline it ends at the edge of DC's
own circle, with no dot, and for Hawaii on an outline on the Big Island. A state labelled in the
Atlantic can instead be reached through that label, from a text to the label's right: the leader ends
just past the label, with no dot, and the label's own leader runs on to the state. A callout's leader
and dot have white 1.5px wide along each side, as its text does, so that they show over a dark state.

Of the places that fit, each callout takes the one whose leader crosses the fewest other states, and
then the nearest: a short, straight leader and a text centred on it, that neither makes the chart
taller nor the map narrower where another place will do. Leaders never meet, and keep off the
Atlantic labels and their leaders and off other states that have callouts; on the tile grid a slanted
leader crosses no other tile. Several callouts are placed together, for the least in all. A text to
the left or right of its state wraps at 140px, or at a fifth of the chart's width where that is less;
one above or below wraps at the chart's width, or at that same narrower measure. The map keeps the
size and place it has without callouts, unless leaving room for a callout at its left or right gives a
better arrangement: it then narrows, or moves, only as far as the callouts need, and never below its
readable size (tiles of 28px, or an outline at the 45% at which it drops its abbreviations). A text
above or below that stands past the map's edge makes the chart taller by what stands past it.

Long texts for several close or small states can leave no such arrangement, or one too far off to
search for (texts of dozens of lines). Then, in turn, leaders may
also cross Atlantic leaders, other states with callouts, and tiles at a slant; the outline is drawn
just under 45% of full size, without its abbreviations, where it would have been larger; and the
callouts go in margins outside the map, a column at its left or right or a row above or below. In the
margins the rules above for clearances, crossings and leaders do not hold: leaders can cross and lean
further, one to an Atlantic label can end just right of the column of labels, level with its own, and
Hawaii's on an outline ends by its abbreviation's place, in the water, not on the Big Island. Shorter texts avoid all three. A callout is never a pointer target: where its leader or dot crosses
a state, pointing there points at the state. The same on screen and in the PNG export.

**Moving a label.** `dx` and `dy` move a `map.labels` text from the place described above, which does
not depend on them: 1px more moves the text 1px. The text keeps its line breaks, and may go
anywhere, over the map included. The offset is in px of the chart at every width, not scaled with the
map, and the place it counts from can change with the width, and with the state a `pick` labels, so
look at a moved label at each size and in each view it is shown in.

- The leader still runs to the state: to the same point while the text stays on that side of it and
  the leader is no more than 45 degrees off, and otherwise by the shortest way from whichever side the
  text is now on. A text that covers its own state has no leader and no dot.
- The chart grows taller to hold a text moved past the map's top or bottom. For one moved past the
  chart's left or right edge the map narrows, or moves, by what the text needs, never below its
  readable size; where that is not enough, the map keeps its size and the text is held at the edge.
- The callouts without an offset keep their places. One that a moved text or its leader is now in the
  way of is placed again, clear of it where it can be, and so is every one when the map narrows or
  moves. Two callouts that both have offsets can overlap.
- A text on, or within 1px of, anything the map draws gets a white plate, 3px larger than the text on
  every side and cut at the chart's edge, drawn over the map and under every callout. It can hide a
  state's abbreviation. Pointing at the plate points at the state beneath, and the legend's hover does
  not dim it.

The same on screen and in the PNG export, which lays the map out at its own width.
`tbl-chart validate` passes but warns when a map with an offset, laid out as in the default PNG export
(920px wide, the title selectors at their defaults), has a text held at the edge, a text on a white
plate (naming the states whose abbreviation the plate meets), or a moved text overlapping another.
Nothing warns on screen.

**Breaks and legend.** The scale's breaks come from the values drawn. With a filtering title
selector (a `year` selector with `column: year`), those are the rows its active option keeps, so
each year has its own breaks and its own legend. The legend sits above the map: the stepped bar
of the [Colour scale](#colour-scale-color_scale) legend, no wider than the card (in the PNG export,
the frame's inner width) unless the card is too narrow even for 12px segments plus the `No data` swatch, for the two end labels side by side or a single class's one label, or (on screen) for a segment's two revealed bounds side by side, with a dashed `No data` swatch on its row when some state has no value;
the swatch and the no-data tiles share one dash. Its numbers
take `value_prefix` and `value_suffix`, group thousands under `thousands_separator`, and show
`axis_decimals` places, else `value_format.decimals` (default 0), with more only where two numbers
would otherwise read the same. Under `axis_units` each is the value in that unit (after
`data_units`), grouped either way: `37230000000` reads `$37.2` under `axis_units: billion` and
`axis_decimals: 1`.
`legend: false` draws no legend, on screen or in the PNG export.

**Hover and keyboard.** Pointing at a state, or focusing it from the keyboard (Tab, or an arrow
key), rings its tile (on the outline, its outline, or DC's circle) and shows a card with the state's name, its value and, below a divider, its
`map.columns.note` cell when that is not blank. The state under the pointer is shown while the
pointer is on one; when it leaves, the state with keyboard focus, if any, is shown again. Focus a
click gives does not hold the card once the pointer leaves. The value is formatted as hover values are (`value_prefix`, `value_suffix`,
`tooltip_decimals`, default 2, or under `tooltip_units` 1 for a value printed with a unit word and 0
for one printed without, `tooltip_units`, `tooltip_significant_digits` and `data_units`); a state with no
value reads `No data`. The arrow
keys move focus to the neighbouring tile in that direction; on the outline, Tab moves through the
states in order of name, and an arrow key to the nearest state in that direction, measured between
the states' centres (Left from Kansas reaches Colorado). Each tile's screen-reader label is its
name and the same value text (`California: $1.2 billion`), followed by its note; the map's own
label is the title as the card shows it, its title-selector tokens filled in. `chrome.tooltip:
false` drops the card. Live only.

**Legend hover.** Pointing at a segment of the legend, or focusing it from the keyboard (each
segment is a stop in the Tab order), highlights the states in that class and dims every other
state, on either layout (on the outline, a state's abbreviation, offshore label and leader dim with
it; `map.labels` callouts never dim); the `No data` swatch does the same for the states with no
value. Pointing at or focusing a state rings its segment, or the `No data` swatch for a state with
no value. A pointed or focused segment, and the segment a pointed or focused state rings, shows its
two bounds under the bar, as the [Colour scale](#colour-scale-color_scale) legend describes, even
where the legend left one out. Leaving restores the map and the legend. Each segment's screen-reader label is its range
and how many states fall in it (`701,400 to 1,703,400: 12 states`; with a list of breaks, the
outer classes read `Under 10` and `20 and over`; under `quantile` or `equal` breaks, a class
holding one value reads as that value),
and the `No data` swatch's is `No data: 1 state`. After a title-selector or menu change the legend
follows that view's breaks. Live only: the PNG export draws the legend without either.

**Card and PNG.** The live card has the title, subtitle, note, source and the Data and Image buttons
of every card. The PNG export draws the title, subtitle, the legend, the map at full size (centred)
or scaled to the frame, then the note and source, in an image as tall as its content, from the rows
the title selectors keep, as on screen. The image is as wide as the map and its callouts, laid out
as in a 1000px frame, or as the legend where that is wider, plus the 40px margins, and at most
1000px: a full-size tile grid with a narrower legend makes a 582px image, and an outline, which
fills the 1000px frame, a 1000px one. A caller's `frame` keeps its width. An export with an
`afterRender` hook and no `frame` is 1000px wide: the hook runs on the map's 920px svg, and the
image keeps all of it, so nothing the hook draws there is cut away. `renderChart` and `renderFigure` throw on a statemap; mount
it with `mountChart`, and export it with `buildExportSvg`.

```yaml
chartType: statemap
title: "Returns filed by state, {year}"
title_selectors:
  year:
    column: year
    default: "2023"
    options: [{ id: "2022" }, { id: "2023" }]
subtitle: Number of individual income tax returns
map:
  columns: { state: state, value: value, note: note }
  color_scale: { hue: blue, classes: 5 }
thousands_separator: true
data: data.csv
```

### Small multiples

Set `columns.facet` to the pane-splitting column, then tune the grid here. A horizontal `bar` or
`stacked` chart's panes follow their own rules: see [Horizontal panes](#horizontal-panes) below. A
horizontal `dumbbell` makes no panes: see **Facets on a horizontal dumbbell** below.

| field | type | notes |
|---|---|---|
| `small_multiples.columns` | integer | Grid column **count** (distinct from the `columns` role map). Default derived (≈ ceil(√n), capped). On [horizontal panes](#horizontal-panes) the default is the number of panes drawn, so they sit in one row, and any other value is a validation error. |
| `small_multiples.mode` | enum | `shared` (one y-scale, y-labels in the left column only — default) \| `per-pane` (each pane its own y-scale, and its own units and number formats where `small_multiples.pane_formats` sets them). **In either mode, panes on a `temporal`, `quarterly` or `numeric` x-axis share one x range** (unless `small_multiples.x_range` is `per-pane`): the union of every pane's own (on a `temporal` or `quarterly` axis that includes any marker, band or callout reaching past a pane's data; a `numeric` axis fits its data), so the panes' axes line up even when one pane's data starts later. A `categorical` x-axis keeps each pane's own categories (to align panes with a category missing, add rows with a blank value for it, plus `x_order`), and a `histogram` keeps its own binning rules. On [horizontal panes](#horizontal-panes) only `shared` is accepted: `per-pane` is a validation error. |
| `small_multiples.x_range` | enum | `shared` (default) \| `per-pane`. `per-pane` draws each pane over its own x range, the one it would have drawn alone, instead of the union of every pane's (see `mode` above): a pane whose data starts later starts its axis later too, on screen and in the PNG export, and its ticks are chosen for its own range (with `x_ticks: data`, its own x values only, in either `mode`). The coordinated cursor draws nothing on a pane whose range does not reach the hovered x: no guide, dot or value. `temporal`, `quarterly` and `numeric` x-axes only: a validation error on a `categorical` x-axis, which already keeps each pane's own categories, and on a `histogram`. |
| `small_multiples.pane_order` | array | Pane render order + inclusion filter. A series whose rows sit only in panes it leaves out is drawn nowhere and gets no legend row. Colours and point markers still count that series, so every drawn series keeps the colour and marker it has with those panes included. A `columns.shape` value (a shape column that is not the series) found only in those panes gets no shape-legend row and, unlike a series, takes no marker position: shapes are numbered over the drawn panes only, as each pane numbers its own. |
| `small_multiples.pane_titles` | object | `{ <facetValue>: "Display title" }`. Falls back to the raw facet value. A title that is empty or only white space draws nothing; beside a real title its pane keeps that title's height, so the plots of a row start level. A row whose titles are all blank takes no room for them, on screen or in the PNG export. |
| `small_multiples.pane_subtitles` | object | `{ <facetValue>: "2025 dollars" }`: a line under that pane's title, for its unit or measure, smaller and lighter than the title, in grey, on screen and in the PNG export. It wraps to the pane's width. Where any pane of a row has one, every pane of the row leaves the same height above its plot, so the plots start level. Blank text draws nothing. A key that is not a facet value in the data is a validation error, and so is the field on [horizontal panes](#horizontal-panes). |
| `small_multiples.pane_formats` | object | `{ <facetValue>: { value_prefix?, value_suffix?, value_format?: { prefix?, suffix?, decimals? }, thousands_separator?, axis_units?, axis_decimals?, valueLabels?: { decimals }, tooltip_decimals?, tooltip_units? } }`: how one pane prints its numbers, so dollars and percent can stand side by side: `{ Dollars: { value_prefix: "$", thousands_separator: true }, Percent: { value_suffix: "%" } }`. **Needs `mode: per-pane`**; under `shared`, and on [horizontal panes](#horizontal-panes), the panes have one value axis and it is a validation error. Each field means what the figure-level field of the same name means, for that pane alone, and replaces it whole: `value_suffix: ""` clears the figure's suffix, `value_format` replaces the figure's object (`valueLabels` alone keeps the figure's other keys). A field the pane does not set, and a pane with no entry, take the figure's. `axis_units` divides that pane's ticks, a waterfall's levels, a dumbbell's gap labels and the `{value}` tokens without a `value_format`, so data in dollars can print in billions beside a pane in percent: `{ Dollars: { value_prefix: "$", axis_units: billion, tooltip_units: billion }, Percent: { value_suffix: "%" } }`. Name the unit in the pane's title or in `pane_subtitles`. A pane can replace the figure's `axis_units` but not switch it off, so where one pane is not scaled set it on the panes that are. No other key is accepted: `data_units` and `tooltip_significant_digits` apply to every pane. It reaches every value the pane prints, on screen and in the PNG export: the value-axis ticks, a waterfall's levels (the only labels `valueLabels.decimals` sets here: a stack's panes print no segment labels or net totals), the `{value}` token of an annotation without its own `value_format`, a dumbbell's gap labels (where the pane's `value_format` also comes before `gap_annotation.format`), and on screen the hover card, the coordinated cursor's values and the value pills. In the legend, the row of a `yAxis` annotation with `facet` prints its `{value}` in that pane's format. One with no `facet` is drawn in every pane, and its row prints the value once for each different format, in pane order: `Target: $2 / 2.0%`. Panes that share a format print it once, as the first of them does, and so does a label whose own `value_format` sets it. The CSV download holds the data as given. A menu option's `patch` changes the figure's format, so not a field the pane sets itself. A key that is not a facet value in the data, or that `pane_order` leaves out, is a validation error. |
| `small_multiples.coordinated_cursor` | boolean | Hovering one pane echoes a secondary cursor on every pane at the same x — under `small_multiples.x_range: per-pane`, on every pane whose own x range reaches it; the others draw nothing. Default true. Three cases coordinate nothing with this field at its default, and each pane hovers with its own card instead: a **scatter** figure; a **histogram** with `small_multiples.mode: per-pane` (its panes bin independently, so there is no shared bin to echo); and a figure that resolves to a single pane of a type other than bar or stacked (**line, area, dotplot, dumbbell, histogram, waterfall**), which has nothing to coordinate and behaves as if this were `false` — but a single **bar or stacked** pane stays coordinated on purpose (the bar-end value pill is that chart type's hover treatment whether or not there are sibling panes), so there `false` is *not* equivalent to the default: it brings back the floating card. On a **line/area** pane the coordinated cursor *replaces* that pane's floating tooltip card with the in-place cursor — guide, per-series dot, value pill — so a reader gets the values from the pills rather than a card, and `overlays[].tooltip` has no card to report into. `test/hover-card-reach.test.ts` and `test/hover-claims-defaults.test.ts` gate each case. A validation error on [horizontal panes](#horizontal-panes), whatever its value. |
| `small_multiples.pane_widths` | enum \| array | How a row's width splits among its columns (vertical bar facets; applied to every row). `equal` (default) — same data width per column. `equal-bar` — each column sized to its bar count so bars render at the same width in a single row (each column's data width follows the span of its category band, which pads its two ends as well as the gaps between categories; `test/export-pane-widths.test.ts` and `test/golden.test.ts` gate it to half a pixel, for single-series and grouped bars, at the default export frame and a 1280×618 one). Multi-row sizes each column to the busiest of its panes. An array like `[2, 1]` sets explicit per-column proportions (length must equal the column count). When set and `columns` is unset, the panes lay out in a single row. A validation error on [horizontal panes](#horizontal-panes), whatever its value. |

**Facets on a horizontal dumbbell.** On a horizontal `dumbbell` (a dumbbell is horizontal unless it
sets `orientation: vertical`), `columns.facet` is a validation error, with or without
`small_multiples`, and `renderChart`, `renderFigure`, `mountChart` and the PNG export throw the same
message rather than draw the chart. Group the rows with `columns.section` instead (see
[Section axis](#section-axis-horizontal-charts)): rename `columns.facet` to `columns.section`,
`small_multiples.pane_order` to `section_order` and `small_multiples.pane_titles` to
`section_labels`, and remove `small_multiples`. That draws the same chart the facet spelling drew
before it was rejected. A `facet` on an `annotations`, `yAxisPolicy.markers` or `overlays` entry is
reported too, since there is no pane to scope it to: remove it.

### Horizontal panes

`columns.facet` on a horizontal `bar` or `stacked` chart makes horizontal panes: one pane per facet
value that `small_multiples.pane_order`, if set, keeps. `small_multiples` may be omitted; the chart
is a faceted one either way, so a missing facet column, a `pane_order` or `pane_titles` key the
data lacks, and an annotation `facet` naming a pane not drawn are errors as on any figure.
Validation adds these rules:

- **At most 3 panes.** More is an error: choose them with `small_multiples.pane_order`.
- **Settings.** `small_multiples.mode: shared` is accepted (State of Tariffs' archived specs carry
  it); `per-pane` is an error. `small_multiples.columns`, if set, must equal the number of panes
  drawn. `pane_widths`, `coordinated_cursor`, `pane_formats` and `pane_subtitles` are errors, whatever
  their value. A value listed
  more than once in `small_multiples.pane_order` is an error: there is one pane per facet value.
- **Shared categories.** Every pane carries the same categories: a pane with no row for a category
  another pane has is an error naming the pane and the category. A row with a blank value cell
  holds the category's place.
- **Sections.** `columns.section` combines with `columns.facet`. A category is identified by its
  section and category, as on the [section axis](#section-axis-horizontal-charts), so a label may
  repeat across sections, and a category must sit in the same section in every pane: one in
  different sections in two panes is missing from each. Each pane carries one value per series for
  a section and category; the same section, category and series in two panes is two rows, not a
  repeat.
- **Shared series.** When `columns.series` is not the facet column, every pane carries the same
  series: a pane with none of a series' rows is an error. A blank series cell is a series of its
  own here, compared like any other. When it is the facet column (each pane coloured by its facet
  value), the rule does not apply.
- These rules read the rows the panes draw: a pane `pane_order` leaves out, a section
  `section_order` leaves out and a series `series_order` leaves out are not compared.
- `annotations.yAxis` and `yAxisPolicy.markers` stay errors, as on every horizontal chart: a
  value-axis reference line is an `annotations.xAxis` entry, which takes `facet`.

The panes sit side by side in one row, in `pane_order`:

- **One label column.** The leftmost pane carries the category labels, in a column to its left as
  wide as a single chart of its rows would make it; the other panes draw none. Every pane's plot is
  the same width, with a 20px gap between one pane and the next.
- **One row order.** Every pane draws the same rows in the same order, so a bar always sits on the
  row its label names: `x_order`, then the order in which the leftmost pane's rows reach the
  categories, whatever order another pane's rows arrive in.
- **Sections.** The section headers sit in the label column, each section's labels indented 14px
  under its header as on the [section axis](#section-axis-horizontal-charts); the other panes draw
  no headers. Every pane groups the same rows into the same sections, in `section_order`, else in
  the order the leftmost pane's rows reach them, and opens the same gap before each section (33px,
  or the smaller one a `renderFigure` height too small for the rows gives), so a section's rows sit at
  the same height in every pane, beside their header. A header longer than the label column runs on
  over the first plots, in the gap; one wider than the whole figure wraps to its width, and every pane
  opens room for the extra lines. On screen and in the PNG alike, it breaks where the PNG breaks a pane
  title (see **Pane titles** below), and shows a hyphen where a line ends at a soft hyphen. A label that repeats across sections in any
  pane's rows is one row per section in every pane.
- **One value axis.** Every pane draws its own value-axis ticks on one shared range, the union of
  the ranges the panes would take alone.
- **Bars.** When `columns.series` is the facet column, each pane draws one bar per row, in its facet
  value's colour. Otherwise each row holds one bar per series (or one stack), each series in the
  same place in every pane: in `series_order`, else in the order the rows first reach the series. A
  blank value cell draws nothing, and its row keeps its place.
- **Height.** Sized like a single chart of one pane's rows, with a bar's room in each row for every
  bar a pane draws there: one per series of the figure on a grouped bar (a blank series cell's
  series counts, as it draws a bar), one on a stack or a pane coloured by its facet. Not multiplied
  by the number of panes. `min_plot_height` floors each pane's plot area.
- **Annotations.** An `annotations.xAxis` line with `facet` draws only in that pane; one without
  draws in every pane. Automatic `top` labels stand above the rows even where no bar is beneath
  them. One stack per home row is computed from all panes together, with at least the highest
  standalone first-baseline rise and the largest fitted line count each label needs. Labels with the same
  original author-list index and home row share a height; filtering out an earlier facet-only
  entry does not change that identity. Separate entries with identical text remain distinct.
  Labels separated by at least 6px horizontally in every pane they share reuse a tier. The
  tiers are computed once, then their room is measured once. At a host-fixed pane height, extra
  top and section-gap room is capped at the historical local allowance and together at half
  the original plot height. Further tiers share the highest baseline that fits, with a validation
  warning; a label taller than the room keeps its standalone clearance and can extend above the SVG. All panes leave the same room above
  their rows and in section gaps. `labelDy` keeps its exact offset from the row; positions other
  than `top` keep their placement. `labelDx` suppresses the new default rise, but still participates
  in the historical collision stack with its horizontal nudge kept.
  The page and PNG export use the same layout.

`renderFigure`, `mountChart` and the PNG export draw horizontal panes. In the live mount:

- **One row.** The grid does not reflow the panes into more rows. A card narrower than the panes
  need draws one chart in their place (see **Narrow cards** below).
- **Pane titles.** Each pane's title (`small_multiples.pane_titles`, else the facet value) sits above
  it in section-header type (13px bold, the heading colour), starting at its plot's left edge.
  However many lines the titles wrap to, every pane's plot starts at the same height.
- **Hover.** Hovering a row in any pane hovers that row in every pane, whatever order each pane's
  data lists its rows in: every pane shades the row (in the leftmost pane the shade runs under the
  label, which turns bold) and shows its value on that row as a single chart would, a value pill
  on the bar, or, on a stack that hovers with its card, the hovered pane's card while the other
  panes shade the row. A blank value cell gets no pill. A row whose cells are all blank in a pane
  draws no shade, pill or card in that pane, whether the pointer is on that pane or another, or
  `setHover` draws it; the row still reports through `onHover` (with no series or values when the
  pointer is on that pane), and the other panes show it. Where only some of a row's cells in a pane
  are blank (a grouped bar missing one series), that pane still shades the row and pills the other
  series. Pinning a legend series dims the other series in every pane.

**Narrow cards.** The panes need the label column, 160px for each pane and 20px between panes. A
live card narrower than that draws one chart in their place, and draws the panes again once the
card is at least 24px wider than that. When `columns.series` is the facet column, that chart is
grouped bars:

- The rows come in the panes' order, sections included. Each row holds one bar per pane drawn, side
  by side in the order the panes' legend lists them. A `stacked` chart draws these as bars, not as
  one stack.
- Each pane's bars take its series colour, as the panes draw them where the panes colour each pane
  by its series (the palette, `series_colors` keyed by the facet value, `series_groups`,
  `highlightSeries` dimming). Where the panes paint every bar in one colour or by category
  (`bar_color`, `category_colors`), the bars take the series colours instead: one colour cannot tell
  the panes apart. So do those of a `barStack.mono` stack, whose panes are shades of one colour. With one pane drawn, its bars are painted as that
  pane paints them, `bar_color` and `category_colors` included.
- The legend lists the panes in the panes' legend order and names each by its title, unless
  `series_labels` has an entry for its facet value, which wins.
- An `annotations.xAxis` line with `facet` runs the full height in the colour its pane's bars are
  drawn, in place of its own `color` (with one pane drawn under `category_colors`, whose bars have
  no one colour, it keeps its own), and its label starts with the pane title: `Total {value}%` at
  `x: "1.9"` on a pane titled "Pre-substitution" reads "Pre-substitution: Total 1.9%". A line keyed
  in the legend (`legend: true`) keeps its label, so its legend row, and a pin on it, carry across
  the switch, unless a keyed line of another pane shares that label: then each starts with its pane
  title too and has a legend row of its own. A line whose pane a title selector leaves undrawn is not drawn. A line without `facet`
  draws as on a single chart.
- A row spans every pane, so a hover reports no `facet` to `onHover`, and `setHover` ignores
  `opts.facet`.
- A normalized stack (`barStack.normalize`) has no such chart: each of its panes is one series, a
  100% bar in every row, which grouped bars cannot draw. Its panes are drawn at every width.

Otherwise (`columns.series` another column, or none), that chart draws each pane as a block of rows:

- Each pane drawn is a block, in `pane_order`, headed by its title as a
  [section](#section-axis-horizontal-charts) is. Its rows come in the panes' row order, each holding
  the series as the panes draw them (side by side, or one stack on a `stacked` chart), in the colours
  the panes draw them in. The legend lists the series in the panes' legend order.
- On a `stacked` chart, a `barStack.mono` stack gives each series the shade it has in every pane, the
  legend is the panes' own, with its net-dot "Total" row when any pane drawn draws net dots, and under
  `netDisplay: auto` only the blocks of a pane that holds a negative value draw net dots. The hover
  mode and the value-pill default follow the signs over the whole chart: when any pane drawn holds a
  negative value, every block hovers as a diverging stack does (absent `barStack.hover`, the card,
  not value pills), an all-positive block included, and a hover that draws value pills
  (`barStack.hover: pills`) keeps them under `valueLabels.show`.
- With `columns.section`, each section of each pane is a block, the panes' sections in order within
  each pane, headed "pane title · section label" ("Pre-substitution · Durables").
- An `annotations.xAxis` line with `facet` keeps its own colour and label, and runs only across its
  pane's block, from the top of its first row to the bottom of its last, never across the gap
  between blocks. With `columns.section` it draws once in each of its pane's blocks, labelled in the
  first, and a line keyed in the legend (`legend: true`) keeps one legend row, so a pin on it carries
  across the switch. A line whose pane a title selector leaves undrawn is not drawn. A line without
  `facet` runs the full height.
- A hover reports the block's pane as `facet` and, with `columns.section`, the row's section as
  `section`, as the panes do: to `onHover`, and in the `ctx` of a `tooltipHeader` hook (both) and a
  `tooltip` hook (`facet`). The `valueLabel` and `afterRender` hooks' `ctx` carry no `facet`: they
  run for the one chart, not for a pane. `setHover(category, { facet })` draws the row in the first
  block of that pane that has it, and nothing when no block of that pane draws it; without
  `opts.facet`, the row in the first block that has it.

Either way:

- The legend is the panes' top legend, whatever `legendPosition` says.
- The header and its title selectors, the legend's pins, `screenChrome` and `cardHeight` carry
  across the switch, and `setHover` / `clearHover` drive whichever is drawn. `onRender` reports the
  one chart, with no `facet`.
- The PNG export always draws the panes.

The PNG export draws them as the live mount does at full width:

- **One row.** The panes sit side by side, 20px apart, across the frame's width, whatever that
  width.
- **Pane titles.** The same titles, in the same type, starting at each plot's left edge, and
  wrapped where the live title wraps: at spaces (not at a no-break space), and inside a word after a
  hyphen, an en dash, a question mark or an ellipsis and on either side of an em dash. A hyphen before
  a digit is a minus sign, with no break after it, unless an unaccented letter or a digit comes before
  it. A slash or an exclamation mark is a break only before a letter such as an accented, Greek or Cyrillic one,
  or before a symbol such as `§` or `©`. A soft hyphen is a break, and shows a hyphen where a line ends at it.
  Most marks, a percent sign among them, are a break before an opening bracket, and so are two signs in a
  row when one is outside ASCII, such as a percent sign and a euro sign. The live title can also break where
  these rules do not reach (between Chinese, Japanese or Korean characters, or beside an emoji), so such a
  title can wrap differently in the PNG. Every pane's plot starts at the same height however many lines the titles wrap to. When every title is blank the panes take no room for them.
- **Height.** Each pane is drawn at the rows' height (with `min_plot_height`), so the image grows
  with the rows. A `frame` with `fitRows` compresses the panes' rows to fit the frame, as on a single
  horizontal chart, down to a floor that leaves room for each row's marks in every pane (a net dot
  one pane draws counts even where another draws none). `fillPanes` has no effect on them.

### Section axis (horizontal charts)

Set `columns.section` to group the category axis into labeled sections, on a horizontal `bar`,
`stacked` or `dumbbell` chart (a dumbbell is horizontal unless it sets `orientation: vertical`).
Validation rejects it on any other chart type and on a vertical chart. Categories are ordered so each
section is contiguous, with a bold section header in the left gutter. The header sits flush left and
its section's category labels are indented 14px under it, as a table indents the rows of a row
group; the left gutter is 14px wider than it would be without sections, so the labels wrap the
same. Two sections are separated
by the usual space between rows plus a fixed 33px that holds the later section's header: the
header's line sits 10px above that section's first bar, with at least 10px between it and the bar
above. The gap does not grow with the row height. Wherever the engine picks the height (which
grows with the rows) the gap is always the full 33px: a live chart and the PNG export. Only a host
that renders at its own explicit height (`renderChart` or `mountChart` `height`) too small for the rows and full gaps gets smaller gaps instead:
together they take at most half the plot, shared equally, so the rows keep the other half, and the
headers may then crowd the rows above them. A
stacked chart still draws one stack per category; its net callout (text or dot) and segment labels
sit on that category's row. `columns.facet` is rejected on a horizontal `dumbbell`, so sections are
how it groups rows (see [Small multiples](#small-multiples)); on a horizontal `bar` or `stacked`
chart sections combine with [horizontal panes](#horizontal-panes).

| field | type | notes |
|---|---|---|
| `columns.section` | string | Column whose distinct values define the sections. |
| `section_order` | array | Section render order along the category axis; also an inclusion filter (like `series_order`): a section it leaves out is not drawn, and its rows do not count toward the value axis, the chart height, a stack's net marker or the legend placement. A series found only in a left-out section gets no legend row but keeps its colour position, so every drawn series keeps the colour it has with that section drawn. A section it names that the section column lacks is a validation error. |
| `section_labels` | object | `{ <sectionValue>: "Display label" }` for the section headers. A key the section column lacks is a validation error, as for `section_order`. |

**Repeated labels.** A row is identified by its section and category together; what it displays is
the category. So the same label may appear in more than one section: "Top 1%" under both "Ranked by
income" and "Ranked by net worth" draws two rows, each reading "Top 1%", and hovering either reports
that row's own values. On a stack each such row is its own stack, with its own net marker and
segment labels. A field that names a category by its label applies to every section
containing it: `x_order` / `category_order` sets the order within each section, an `x_labels` entry
renames the hover card's header for each such row, and a `category_colors` entry colours each such
bar. The same section + category may carry only one value per series; a second row for it is a
validation error. Applies wherever sections do (horizontal bars, stacks and
dumbbells).

### Data

`data` is usually the bare filename. The object forms support a local file or a remote source.

| form | notes |
|---|---|
| `data: data.csv` | String — sugar for `{ file: "data.csv" }`. The common case. |
| `data: { file: "..." }` | Explicit local file, relative to the chart folder. |
| `data: { url: "...", format: "csv"\|"json", map?: {...} }` | Remote source. For JSON, `map` renames source fields onto the tidy shape: `{ timeField, seriesField, valueField }`. For CSV, `map` is ignored, and `tbl-chart validate` warns. |

A local file is always read as CSV, and `{ file }` takes no `format` or `map`.

**Frozen copy for print.** The LaTeX print port cannot fetch a URL, so it reads a copy beside
`chart.yaml`. `tbl-chart freeze <chart.yaml>` fetches the source, validates the chart with it, and
writes two files to commit with the chart. The engine never draws from them: the web chart loads from
the URL as before. For a local file the command writes nothing and prints `nothing to freeze`.

- `data.frozen.csv` holds the rows the chart gets, after `format` and `map` are applied, in the
  [CSV format](#csv-format): UTF-8, a header row, LF line ends. The columns are `time`, `series` and
  `value`, where present, then the rest in the order they first appear. A line break inside a cell is
  kept, as LF. A field a JSON record lacks is an empty cell. Rows a UTF-8 CSV cannot hold unchanged are
  refused, not altered: text with half of a surrogate pair (the error names the row and field), or a
  JSON field name with spaces at its ends.
- `data.frozen.json` describes the copy: `url`; `fetched_at` (ISO 8601, UTC); `sha256`, of the CSV
  file's bytes; `rows`, the row count; and `engine`, its version and commit, as `1.23.0 (<commit>)`.
  The keys `file`, `source_sha256` and `frozen_at` are reserved for local sources the engine does not
  accept today.

If the fetch fails, the chart does not validate with the data, or either file cannot be replaced, the
command exits 1 and leaves an existing copy as it was; should the old CSV then fail to go back, the
error says which file is stale. `tbl-chart validate` warns, and `tbl-chart freeze --check` exits 1,
when a file is missing or cannot be read, when the sidecar is not valid JSON or gives a top-level key twice, when the CSV does not
match `sha256`, or when `url` is not the spec's. Neither command can
tell that the data at the URL has changed, nor that `format` or `map` was edited since: freeze again
after either. The CSV must stay byte for byte as written, or `sha256` stops matching. A copy used in a
document repo must be the real bytes: not in Git LFS, whose content Overleaf's GitHub sync does not
fetch, and with `data.frozen.csv -text` set in `.gitattributes`, so that Git does not convert its line
ends. The rule that puts `*.frozen.csv` in LFS is `budget-lab-charts`' own.

### Catalog

| field | type | notes |
|---|---|---|
| `tags` | array | Free-form facet tags (recorded by consuming repos' catalogs; ignored by the renderer). |

### Print

Read by the print port (the LaTeX package that draws these charts in documents), ignored on the web.
The block changes nothing on the live chart or in the PNG export, and `tbl-chart render` leaves it out
of the page. Every chart type accepts it. What each key does in print is the print port's to document.

| field | type | notes |
|---|---|---|
| `print` | object | The print port's options; an unknown key is a validation error, and so is `null` anywhere in the block. `{}` is valid. |
| `print.size` | enum | `width` \| `page`. `page` is a validation error on a horizontal `bar`, `stacked` or `dumbbell` and on a `timeline`, `treemap` or `statemap`. |
| `print.value_labels` | enum | `end` \| `none`. `end` is a validation error on every chart type but `line`. |
| `print.selectors` | object | `{ <title_selectors key>: [<option id>, ...] }`: a non-empty list of distinct option ids, as text (quote a year: `"2024"`). A key or an id `title_selectors` does not have is a validation error, and so is the field on a chart without `title_selectors`, or more than one id for a selector on a `statemap`. Print draws panels for one selector only: where two or more list several ids, it draws one chart, of the first id listed for each, and `tbl-chart validate` warns, naming the options left out. |
| `print.title` | string | Not empty; needs `title_selectors`. Where exactly one selector prints more than one option, its `{key}` token in the title is a validation error. A selector prints one option when `print.selectors` lists one, when it has only one, or when `print.selectors` leaves it out and it has no `column`. The title is used only where one selector prints as panels: the only one `print.selectors` lists several options for, or, where it lists several for none and the chart has no `controls`, the only one left out that has a `column` and more than one option. Otherwise (always, on a `statemap`) print draws one chart, the title is not used and `tbl-chart validate` warns. |

The print port can refuse a block these rules accept, for reasons that depend on the page.

### Fields a chart type does not draw

These combinations validate and draw nothing, and `tbl-chart validate` warns of each with one
sentence: `<field> draws nothing on chartType "<type>"`, followed by the condition where there is one,
as in `bar_color draws nothing on chartType "bar" with two or more series`. The chart publishes as it
would without the field. A value that asks for nothing (`false`, `{}`, `[]`, `orientation: vertical`,
`series_styles` with no `dashed: true`) does not warn.

| fields | chart types | condition |
|---|---|---|
| `waterfall`, `columns.kind` | `line`, `area`, `bar`, `stacked`, `scatter`, `dotplot`, `histogram`, `dumbbell` |  |
| `histogram`, `columns.x0`, `columns.x1` | `line`, `area`, `bar`, `stacked`, `scatter`, `dotplot`, `waterfall`, `dumbbell` |  |
| `barStack` | `line`, `area`, `bar`, `scatter`, `dotplot`, `waterfall`, `histogram`, `dumbbell` |  |
| `barStack.netLabelColor` | `stacked` |  |
| `valueLabels` | `line`, `area`, `bar`, `scatter`, `dotplot`, `histogram`, `dumbbell` |  |
| `valueLabels.signed` | `stacked`, `waterfall` |  |
| `connector`, `dot_radius`, `gap_annotation`, `series_marker`, `value_format` | `line`, `area`, `bar`, `stacked`, `scatter`, `dotplot`, `waterfall`, `histogram` |  |
| `value_format` | `dumbbell` | without gap_annotation |
| `value_axis_title` | `line`, `area`, `bar`, `stacked`, `scatter`, `dotplot`, `waterfall`, `histogram`, `dumbbell` |  |
| `category_colors` | `line`, `area`, `stacked`, `scatter`, `dotplot`, `histogram`, `dumbbell` |  |
| `category_colors`, `annotations.bands`, `xAxisPolicy.bands` | `bar` | with two or more series |
| `bar_color` | `line`, `area`, `stacked`, `scatter`, `dotplot`, `waterfall`, `dumbbell` |  |
| `bar_color` | `bar`, `histogram` | with two or more series |
| `columns.shape`, `shape_order`, `shape_labels`, `shape_legend_title`, `color_legend_title` | `line`, `area`, `bar`, `stacked`, `waterfall`, `histogram`, `dumbbell` |  |
| `shape_order`, `shape_labels`, `shape_legend_title`, `color_legend_title` | `scatter`, `dotplot` | without columns.shape |
| `orientation` | `line`, `area`, `scatter`, `dotplot`, `histogram` |  |
| `projected_field`, `projected_style` | `bar`, `stacked`, `scatter`, `dotplot`, `waterfall`, `histogram`, `dumbbell` |  |
| `projected_style` | `line`, `area` | without projected_field |
| `confidence_bands` | `area`, `bar`, `stacked`, `waterfall`, `histogram`, `dumbbell` |  |
| `points` | `bar`, `stacked`, `waterfall`, `histogram`, `dumbbell` |  |
| `series_styles` | `area`, `bar`, `stacked`, `scatter`, `dotplot`, `waterfall`, `histogram`, `dumbbell` |  |
| `section_order`, `section_labels` | `line`, `area`, `scatter`, `dotplot`, `waterfall`, `histogram` |  |
| `section_order`, `section_labels` | `bar`, `stacked`, `dumbbell` | without columns.section |
| `x_order`, `category_order` | `scatter`, `histogram` |  |
| `x_order`, `category_order` | `line`, `area` | without a categorical x-axis |
| `annotations.bands`, `xAxisPolicy.bands` | `bar`, `stacked`, `dumbbell` | when horizontal |

*With two or more series* is judged pane by pane, over the series `series_order` keeps: one pane with
a single series is enough to draw the field, so there is no warning. Nor is there one on a chart with
`controls` or a `title_selectors` entry with a `column`, which can leave one series; for bands
where one has `legend: true`, which draws its legend row; or for a `bar_color` or
`category_colors` on a horizontal `stacked` chart whose panes are its series, whose narrow-screen
layout can use them.

Callouts (`annotations.points`) that horizontal grouped bars do not draw have one warning of their
own, which names them; on vertical grouped bars they are drawn.

### Customisation

Everything above this point is `chart.yaml` — data the CLI publishing pipeline JSON-serialises,
together with the data rows, into a standalone HTML bundle it then screenshots with headless
Chromium (`src/cli/index.ts` → `buildStandaloneHtml`). A function cannot survive that
serialisation, so the surface below is **not** part of `chart.yaml` and has no YAML keys — it is
JavaScript, passed directly to `mountChart`/`renderChart`/`renderFigure` by a consumer embedding
the engine itself (not by a published figure). If you are only authoring `chart.yaml`/`data.csv`
for a catalog figure, none of this applies to you.

#### Hooks

`hooks` (a `RenderHooks` object; see `src/spec/hooks.ts`) lets a consumer intercept specific,
narrow pieces of what the engine draws, without forking the renderer. Every hook returns `null` to
mean "engine default" — a hook can handle one case and defer the rest, and passing `hooks: {}` is
byte-identical to passing no `hooks` at all.

| hook | fires for | identical in the PNG export? |
|---|---|---|
| `tickLabel` | one value-axis tick's text | Yes |
| `positionTickLabel` | one numeric x-axis tick's text; **see below** | Yes |
| `valueLabel` | one in-mark value label (stacked segment / net callout, waterfall running total) | Yes |
| `legendKey` | one legend row's key markup | Yes — **but see `ctx.medium` below** |
| `afterRender` | the assembled SVG itself, live and export alike (`ctx.phase` says which) | It runs on both, by construction — but see the note below: the two SVGs usually differ in size |
| `tooltip` | a hover card's content — wherever a card is drawn, which several chart types do not at default settings; **see the reach table below before relying on it** | **No — screen-only, see below** |
| `tooltipHeader` | a hover card's header text (plain text) — wherever `tooltip` reaches | **No — screen-only, see below** |

**`tickLabel`, `valueLabel` and `legendKey` are guaranteed identical between the screen and the
downloaded PNG**, because the export re-renders through the very same builders with the very same
`hooks` object — it does not serialise the live DOM. This is the guarantee
`test/hooks-export-parity.test.ts` gates: it renders all four hooks together and asserts the export's
marks and text match the live render's.

**`positionTickLabel` rewrites the tick labels of a numeric x-axis**, a histogram's and each
small-multiples pane's included, on screen and in the PNG export alike. It is called as
`positionTickLabel(value, ctx)`: `ctx.ticks` holds the tick values the axis draws, including where
the axis picks them itself from `xAxisPolicy.tickCount` or the chart's width; `ctx.affixes` holds
`x_value_prefix` / `x_value_suffix`; and `ctx.rendered` is the default label, affixes applied, which
`null` keeps. A temporal, quarterly or categorical x-axis never calls it. `tickLabel` is never called
for these ticks, so an existing `tickLabel` hook does not start receiving them. With `x_ticks`, the
axis thins its ticks against the width of the default labels, not the hook's text, so the same ticks
are drawn with or without the hook. `test/hooks-position-tick-label.test.ts` gates each of these.

**`afterRender` is guaranteed to RUN on both paths, with `ctx.phase` naming which — not to produce
identical output.** The export re-renders into its own frame, chosen without reference to the card:
the chart is drawn at the export's own chart width (920px, less the right-hand legend column where
there is one, and 280–560px on a vertical `timeline` — see [Timeline options](#timeline-options)) and
at a height the export computes (on most chart types, what the fixed frame leaves after its chrome,
or more where `min_plot_height` asks for it;
on a timeline or a treemap, its content's height, as on screen), where the live chart is sized to
the card. So
the SVG handed to the hook usually differs in size between the two paths, and a hook that positions
or sizes anything off it then lands at different coordinates in the PNG than on screen. The two can
match — a horizontal timeline or a treemap with no right-hand legend, drawn live at 920px, hands the
hook the same-sized SVG on both paths — so a hook should assume neither outcome. (A consumer can also
branch on `ctx.phase` and differ on purpose — but the size difference applies even to a hook that
does not.) Keep an
`afterRender` mutation relative to the SVG's own dimensions if it must survive the trip, and check
the download rather than assuming it matches. `test/hooks-export-parity.test.ts` gates all three:
that the hook fires once per path and both SVGs carry its mutation (a live card under `cardHeight`
that refits draws twice, and the hook runs on both draws: see `cardHeight`), that a chart drawn live at 720px
hands it differently sized SVGs, and that the horizontal timeline and the treemap above hand it the
same size.

**`hooks.tooltip` and `hooks.tooltipHeader` are screen-only.** A static PNG export has no hover
state, so there is nothing for a card's content to be identical *to* — neither hook is invoked
while building an export. Every hover card calls them, on every chart type that draws one, but they
fire **only where a floating card is actually drawn**. Several chart types do not draw one at
default settings: their hover is the in-place coordinated cursor (guide, per-series dot, value
pill) instead, and a hook that replaces card content has no card to replace. Where the hooks fire,
at defaults:

| chart type | hooks fire? | why not |
|---|---|---|
| `dumbbell`, `scatter` | **yes**, standalone and faceted | — |
| `dotplot`, `line` and `area` (on any x-axis), `histogram` | **standalone**, or a faceted figure that resolves to a single pane | a multi-pane figure's coordinated cursor replaces each pane's card |
| `stacked` | **only where `barStack.netDisplay` resolves to a dot** — by default, a stack with a negative value, a single-series one included though it draws no dot — **or with an explicit `barStack.hover: "tooltip"`**; standalone and faceted alike | an all-positive stack hovers with per-segment value pills, not a card |
| `bar` (plain or grouped), `waterfall` | **never at defaults**, except a faceted `waterfall` that resolves to a single pane, which is not coordinated and hovers with the band card; with `coordinated_cursor: false` every pane of either type does too | standalone and in a coordinated pane, `resolveHoverMode` returns `"pills"` whenever the chart is not a stack, ahead of reading `barStack.hover` at all — there these two have no card to hook |
| `treemap` | **yes** (it has no small-multiples form) | — |
| `statemap` | **yes** (it has no small-multiples form) | — |

`test/hover-card-reach.test.ts` gates every row of that table by mounting each chart type at
default settings, standalone and two-pane (plus the single-pane and `coordinated_cursor: false`
cases a row names), and asserting both whether a card appears and whether the hook fires. Where no
card is drawn the hooks are the wrong tool — there is no card to intercept, and neither hook creates
one. The `onHover` **event** reports what the hover resolved whether or not a card is drawn (it
fires ahead of the same gate that suppresses the card); see the events table below.

**`tooltip`'s `ctx.kind` names the card:** `band` (bar, stacked, waterfall), `catline` (dot plot,
dumbbell, categorical-x line and area), `crosshair` (line and area on any other x-axis),
`histogram`, `point` (scatter), `treemap` or `statemap`. On a `band` or `catline` card `ctx.category` is the
hovered category. On a `crosshair`, `histogram` or `point` card it is the card's default header
text, and `ctx.series` / `ctx.values` are the series the card lists and their values. On a
`treemap` card `ctx.category` is the tile's name, and `ctx.series` / `ctx.values` hold its group
(`""` on flat data) and its value. On a `statemap` card `ctx.category` is the state's two-letter
abbreviation, and `ctx.series` / `ctx.values` hold `""` and its value, or nothing for a state with
no value. `ctx.x` is the hovered x on a `crosshair` card, as `onHover`
reports it, and the point's x on a `point` card. The hook's return replaces the card's content.

**`tooltipHeader(ctx)` replaces a card's header text and nothing else:** the rows below it stay, and
so does the marker beside a scatter card's header. It returns plain text, which the engine escapes
(a returned `"<b>"` reads as `<b>`); `null` keeps the default header. `ctx.kind` is as `tooltip`'s,
and `ctx.rendered` is the default header as plain text. `ctx.x` is set on `crosshair` and `point`
cards, `ctx.category` on `band` and `catline` cards, on a `treemap` card (the tile's name) and on a
`statemap` card (the state's abbreviation),
`ctx.series` on `point` cards and on a grouped treemap's (the tile's group), `ctx.section` where the
hovered row has a `columns.section` value, and `ctx.facet` in a small-multiples pane. It runs before
`tooltip`, whose `ctx.rendered` carries the rewritten header. `test/hover-onhover-all.test.ts` gates
both hooks' context and reach.

**`legendKey`'s `ctx.medium` is `"html"` on the live legend and `"svg"` in the export — a returned
string must be written in THAT vocabulary, not just `ctx.rendered` echoed back unconditionally.**
This is the single easiest thing to get wrong here: the live legend is an HTML button, so
`<span>`/`<b>` markup renders there; the export's legend is flat SVG rasterised via
`XMLSerializer → Image → canvas`, and an HTML node placed into that tree lands in the XHTML
namespace and **silently does not paint** — no error, no warning, just a legend key that is
correct on screen and missing from the download. Switch on `ctx.medium` (or simply return
`ctx.rendered` unchanged, which is already written in the right vocabulary for the call you're in).

**`legendKey`'s `ctx.series` on an annotation row is `__annotation:<label>`.** A row keyed from a
band, a `shading` region, a reference line, an overlay or a rug track passes, for example,
`__annotation:US recessions`, live and in the export, so a hook can tell those rows from series rows.

**`legendKey`'s `ctx.series` on a `series_groups` row is `group:<index>`**, the group's position in
`series_groups` counting from 0 (`group:0` for the first group), live and in the export.

**In the export, a `legendKey` row whose markup the hook changes is drawn as returned, on every
chart type.** A hook that returns `null`, or `ctx.rendered` unchanged, gets the default row, exactly
as with no hook. Anything else is placed as written, unwrapped: where the export would wrap the
default row's long label (in a right-hand legend column, for one), the hook's markup is drawn on one
line.

**A throwing hook is handled inconsistently, not uniformly forbidden.** `tickLabel`,
`positionTickLabel`, `valueLabel` and `afterRender` run inside the chart's draw, which catches the throw and shows it as an in-card
`.figure-error`. `legendKey` runs after that, while the legend is built, and nothing catches it. A
throw while `mountChart` is drawing the chart for the first time propagates out of `mountChart`
itself: the card stays in the container with its chart and no legend, no teardown is returned, and
the chart no longer redraws on a resize. A standalone chart no longer redraws on a title-selector
change either; a small-multiples figure still does. A throw on a later redraw (a resize or a
title-selector change) leaves that redraw's chart without a legend, and the error escapes the
redraw uncaught. `tooltip` and `tooltipHeader` run only during a hover, so neither throws out of
`mountChart`; the error escapes the pointer event uncaught, and that move does not update the card. If no card was
showing, none appears. If one was, from an earlier move on which the hook returned, it stays on
screen with that earlier move's content.

`onHover`/`onRender`/`onLegendSelect` are not hooks — they're described under Events below.

#### Events

Three callbacks, each passed alongside `hooks` to `mountChart`, and each **also** dispatched as a
bubbling `CustomEvent` of the same name (`detail` = the same object) from the chart's card root —
so a published standalone figure's host page can observe it with a plain `addEventListener`, with
no callback wired through JavaScript at mount time.

| event | callback | fires | frequency note |
|---|---|---|---|
| Hover | `onHover` | Every chart type that hovers — all but `timeline` — standalone and faceted, whether or not a card is drawn (a coordinated small-multiples pane, `chrome.tooltip: false`). `ctx.kind` names the hover; see the payloads below. | Fires on every `pointermove` (on a scatter point or a treemap tile, once, when the pointer enters it; on a state map, once each time the state it shows changes: see the `statemap` payload below), and once more with `null` when the hover ends: on pointer-leave, and when a redraw (a resize, a title-selector reselect, or a change of a `controls` control or an `annotation_toggles` chip) or the mount's teardown ends the hovered chart's wiring under a still pointer. Consumers wanting less than that should debounce/throttle themselves. |
| Render | `onRender` | Once per mount, once per width-driven resize, once where a `timeline` drawn before its web font loaded is laid out again because the font moves something (phase `"resize"`), once per title-selector reselect, once per change of a `controls` control or an `annotation_toggles` chip (also phase `"reselect"`), and once per area-chart click-to-restack (a reselect that drops a pinned series from an area chart restacks it too, firing `"reselect"` then `"restack"`; moving a selector with `column` to another option clears the pins and restores the stack order within its one `"reselect"`). `ctx.phase` is `"mount" \| "resize" \| "reselect" \| "restack"`. A small-multiples figure fires once **per pane**, except [horizontal panes](#horizontal-panes) a narrow card draws as one chart, which fire once. `ctx` also carries the plot geometry: see **`onRender`'s context** below. | **The `"mount"` phase is asynchronous** — it fires one microtask after `mountChart()` returns, so a consumer's `onRender` cannot itself throw back into `mountChart()`'s caller. `"resize"`/`"reselect"`/`"restack"` fire synchronously, inside the redraw that caused them. A mount torn down before that microtask runs never fires it at all. `ctx.svg` is always the svg **on screen** when the callback runs: a re-render that lands inside that microtask gap (a title-selector change made immediately after `mountChart()` returns) fires `"reselect"` first, and the `"mount"` call that follows reports the new svg rather than the superseded one. |
| Legend select | `onLegendSelect` | Any chart with a legend. Reports the full active/dimmed series set. | Fires on a pin (click), **and also on hover, focus, blur, and the reset button** — issue #30's own gloss for this is "pin/**dim**", so hover-firing is intended, not a bug. A consumer that only cares about pins should debounce or de-duplicate. Pins survive the mount's own redraws (a resize, a title-selector reselect), except that moving a selector with `column` to another option clears them (see **Filtering rows**). A redraw whose legend no longer has a pinned row drops that pin and fires once with the active set that remains, even when that redraw's `onRender` throws, unless that `onRender` tore the mount down. |

**`onHover`'s payload** carries a `kind` naming the hover, and per kind:

- `band` (bar, stacked, waterfall) and `catline` (dot plot, dumbbell, categorical-x line and area):
  `{ kind, category, series, values }`, plus `section` on a chart with `columns.section`: the hovered
  row's section, which tells apart two rows that share a category across sections. `category` and
  `section` are the raw data values, not their `x_labels` / `section_labels` display names. A chart
  without sections has no `section` field.
- `crosshair` (line and area on a temporal, quarterly or numeric x-axis): `{ kind, x, series, values }`
  at the x the crosshair snapped to. `x` is the number on a numeric axis and the data's own x string
  on a temporal or quarterly one.
- `histogram`: `{ kind, bin, values }`: `bin` is the hovered bin's `[x0, x1]` edges, and `values`
  each series' height in it (keyed `""` on a single-series histogram).
- `point` (scatter): `{ kind, x, y, series }`, plus `point_label` where the point has a
  `columns.point_label` cell.
- `treemap`: `{ kind, path, value }`: `path` is the tile's group then its name (its name alone on
  flat data).
- `statemap`: `{ kind, state, value }`: `state` is the state's two-letter abbreviation, and `value`
  its value, or `null` for a state with no value. It names the state the map shows: the one under
  the pointer, else the one with keyboard focus, so a pointer leaving a state while another holds
  keyboard focus reports that one again. It ends with `null` when neither the pointer nor keyboard
  focus is on a state (focus a click gave ends with the pointer's leaving).

Every kind but `treemap` and `statemap` adds `facet` in a small-multiples pane. `test/hover-onhover-all.test.ts`
gates each payload. On [horizontal panes](#horizontal-panes) a hover reports the hovered pane's
`facet` and the row's `category` (and `section`, with `columns.section`), which are the same
whichever pane the pointer is on. A narrow card that draws them as grouped bars (`columns.series` the
facet column) reports no `facet`: a row there spans every pane. One that draws them as blocks
reports the block's pane as `facet`, and its section as `section`.

**`onRender`'s context** is `{ svg, phase, plot, xToPx, yToPx }`, plus `facet`, the pane's facet
value, on each call a small-multiples figure makes per pane (not on the one chart a narrow card draws
in place of horizontal panes). It is for a host placing its own
overlay on the chart:

- `plot` is the plot area, `{ x, y, width, height }` in the svg's own coordinates.
- `xToPx(value)` and `yToPx(value)` return the svg coordinate of a data value on the chart's scales.
  Plot paints some marks half a pixel off that coordinate (an `annotations.xAxis` rule, for one), to
  land strokes on whole pixels. A continuous
  axis takes a number (epoch ms on a date axis) or, on the x-axis, a string in the axis' own format
  (`"2025-03-01"`). A categorical axis takes the category, the raw data value `onHover` reports, and
  returns the centre of its band; where a category repeats across sections, the first section's
  row. Section gaps are included.
- A value outside the axis domain (past a pinned `xAxisPolicy` bound too), a category the chart
  does not draw, or a string that does not parse returns `null`.
- On a `timeline`, `treemap` or `statemap`, `plot`, `xToPx` and `yToPx` are `null`.

The geometry is that of the svg the call reports: the `"mount"` call that follows a reselect describes
the new svg, and under `cardHeight` the refitted one. The converters are read when the call is made
and keep returning that svg's coordinates after a redraw replaces it or the teardown runs; the next
`onRender` hands over new ones. `test/onrender-geometry.test.ts` gates this paragraph and the list
above.

**All three CustomEvents dispatch unconditionally, whether or not a host callback was passed to
`mountChart`.** A published figure has no host callback to gate on, so this is what lets a page
observe it at all — but it is also a real behavioural change on every hover for an existing
embedder that mounts charts today and has never looked at these events.

**A torn-down mount fires nothing further.** Once the teardown `mountChart` returned has been
called, from anywhere, including inside one of these callbacks or `onSelect`, the mount fires no
`onHover`, `onRender`, `onLegendSelect` or `onSelect` and none of their bubbling events. A callback
and its event are one notification: a teardown from inside a callback withholds that callback's own
`tbl-*` / `tbl-title-select` event too. The one exception is the end of a hover the teardown itself
causes: with the pointer on the chart, the teardown sends `onHover(null)` and its bubbling
`tbl-hover` with `detail: null`, both, including when it was called from inside another callback.
Teardown leaves the card on the page, so this covers a click on its legend or title selector too.
A teardown from inside a hook (`tickLabel`, `afterRender` or `legendKey` during a redraw,
`tooltip` or `tooltipHeader` during a hover) or from inside `onHover` stops the redraw or hover where it is: nothing
further is drawn and no hover card is shown. After `tickLabel` or `afterRender` the previous chart
stays; after `legendKey` the new chart is already in place, without its legend.
`test/live-lifecycle.test.ts` and `test/hover-detach.test.ts` gate it.

#### Handle

`mountChart` returns its teardown, a function, as before: calling it still tears the chart down. It
also carries two methods that draw the chart's hover from outside, for a cursor kept in step across
separate charts:

- `setHover(target, opts?)` draws the crosshair, guide or band highlight where the pointer at
  `target` would. On a temporal, quarterly or numeric x-axis the target is an x value, a number
  (epoch milliseconds on a temporal axis) or a string in the axis' own format, and the crosshair snaps to the nearest data x as the pointer's
  does. On a categorical x-axis it is a category, the raw data value `onHover` reports; where a
  category repeats across sections, the first section's row is drawn. A histogram takes an x value
  and shades the bin holding it: a bin holds its lower edge and not its upper one, except the last
  bin, which holds both.
- `clearHover()` takes it down. `setHover(null)` does the same.

Neither fires `onHover` or `tbl-hover`, so two charts linked through `onHover` → `setHover` cannot
loop. No card is shown unless `opts.card` is `true`, and then only where the pointer would show one:
not under `chrome.tooltip: false`, nor on a bar chart that hovers with value pills. A later
`setHover` replaces an earlier one. A target that resolves to nothing (outside the axis domain or,
on a histogram, outside every bin, past a pinned `xAxisPolicy` bound, a category the chart does not
draw, a value that does not parse) draws nothing and clears an earlier hover. On a `timeline`, `scatter`, `treemap` or `statemap` both methods do
nothing, as they do after the teardown, which also takes down a hover drawn this way. A redraw, such
as a title-selector reselect, clears it without `onHover`, and the next `setHover` draws on the new
chart. The pointer hovers as before and takes over from it, firing `onHover` as usual; once it
has, `clearHover()` leaves the pointer's hover alone. On a figure, the pointer on any pane takes over
every pane.

On a small-multiples figure `setHover` draws every pane: as the coordinated cursor draws the panes
beside the one under the pointer or, under `coordinated_cursor: false`, with each pane's own
crosshair. Under `small_multiples.x_range: per-pane`, a pane whose own x range does not reach the x
draws nothing. `opts.facet` draws only the pane with that facet value; a value no pane has draws
nothing. A narrow card that draws [horizontal panes](#horizontal-panes) as grouped bars ignores
`opts.facet` and draws the row across every pane's bars; one that draws them as blocks draws the row
in the first block of the `opts.facet` pane that has it (nothing when none does), and without
`opts.facet` in the first block that has it. On a figure the card is shown only with `opts.facet`. `test/hover-handle.test.ts` gates
this section.

#### `tooltipContainer`

`MountOptions.tooltipContainer` reparents the floating tooltip card into a given element instead of
the default `document.body`. Opt-in: the card is positioned `position: fixed` at the cursor's
viewport coordinates, and a container with `overflow: hidden` or a CSS `transform` on it (or an
ancestor) would clip it or throw off that positioning, which `document.body` never does. Pass a
container only when it is known to have neither, and keep it **stable across the mount's
lifetime** — a fresh element passed in on every re-render leaves the previous one's tooltip div
behind, invisible and unreachable.

#### `height`

`MountOptions.height` sets a standalone chart's height in px, in place of the height the engine
picks. A `timeline`, a `treemap` or a `statemap` ignores it, each taking the height its content needs, as does a
small-multiples figure, whose panes the engine sizes, and the PNG download, which is not handed it.
It wins over the spec's `min_plot_height`: the chart is drawn at exactly this height even where its
plot area comes out shorter than the floor, which applies only to a height the engine picks.

#### `cardHeight`

`MountOptions.cardHeight` is the height in px the whole live card should come to: header, legend,
chart, note, source and download buttons together, for a grid of cards that should line up when one
title wraps and another does not. The engine draws the chart, measures the card, and if the card is
more than 1px off the target draws it once more with the chart taller or shorter, so a wrapped title
or a second legend row takes its space from the plot. It measures again after every redraw, and
whenever the card's size changes at the width already drawn (a web font arriving, or a title that
wraps where the chart is held at its minimum width); a refit there reports `onRender` with phase
`"resize"`. A redraw it makes for the fit fires no `onRender` of its own: the host still gets one per
mount, resize or reselect, with the svg that stays. An `afterRender` hook runs on both draws, the
one the refit replaces included. It measures the card's content, not its box, so
a card the host's layout stretches past its content (a grid row's default `align-items: stretch`)
still fits its content to the target. Beside a right legend, the chart and the legend share a row as
tall as the taller of the two: the chart fills the room the target leaves, and where the legend
alone takes the card past the target, the chart is drawn as tall as the legend and the card comes
out taller than the target. It wins over the spec's `min_plot_height`. The plot area is never drawn
shorter than 120px; where the target would leave less, the plot keeps 120px and the card comes out
taller than the target. A card with no layout when it is drawn (detached, or hidden) is fitted when
its size next changes. A small-multiples figure gives every pane the same height, chosen so the
whole card comes to the target. A `timeline`, a `treemap` or a `statemap` ignores it, each taking the height its
content needs. It must be a finite number greater than 0: anything else throws at mount, as does
passing both `height` and `cardHeight`. Live-only: the PNG export keeps its own frame and is
unchanged by it. `test/card-height.test.ts` gates this section.

#### `screenChrome`

`MountOptions.screenChrome` leaves parts of the live card out, for a page that draws its own chrome
around it: `{ logo, source, note, downloads, data, image }`, each a boolean, each shown unless set
to `false`. `downloads: false` removes the Data and Image buttons. On a chart, `data: false` removes
only the Data button and `image: false` only the Image button; both `false` is `downloads: false`,
and `downloads: false` removes both buttons whatever `data` and `image` say. A chart spec's
`chrome.logo: false` hides the logo as `logo: false` does: with either one `false` there is no logo.
With the logo hidden, the title takes the card's full width, on a chart or a table.
With `note`, `source` and `downloads` all `false`, the line below the card is not drawn. Absent, as
an empty object, or with every flag `true`, the card is exactly as without it. `mountTable` takes
the same option but ignores `data` and `image`; there, a `collapsible.control: footer` Collapse-all
button stays when `downloads` is `false`. Live-only: the Image button exports exactly what it would
without the option, logo, note and source included. `test/screen-chrome.test.ts` and
`test/chrome-logo-downloads.test.ts` gate this section.

#### `mountTable`

`mountTable(container, { spec, rows, ... })` mounts a table card and returns its teardown. Besides
`eyebrow`, `downloadName` and `screenChrome` (above), it takes two live-only options:

- `onRender(ctx)` is called after every draw of the table, and a bubbling `tbl-render` CustomEvent
  with the same `detail` is dispatched from the card root, as with `mountChart`'s `onRender`, so a
  published page can listen without a callback. `ctx` is `{ table, phase, rebuilt }`. `table` is
  every `<table>` on screen, one per pane, in order. `phase` is `"mount"` (once, one microtask after
  `mountTable` returns), `"resize"` (the card's ResizeObserver fired: once when it starts observing,
  just after the mount, and again whenever the card's size changes, its height included, as when a
  collapse shortens it; while the card has no width nothing is drawn and nothing fires), `"fonts"` (the page's webfonts finished loading, for a table with
  `column_width` and wrapping cells: text cells, or `column_wrap`), `"sort"` (a click on a sortable
  header) or `"collapse"` (a group's caret, or the Collapse-all button). `rebuilt` is `true` when
  the draw replaced the `<table>` elements with new ones, so anything a host added to the old ones
  is gone, and `false` when it kept them: a resize or font load that left the layout as it was, a
  sort (rows move in place) or a collapse (rows hide in place). After the teardown has been called
  nothing fires, including a `"mount"` call still waiting on its microtask.
- `headingLevel` (`2` to `6`) makes the title an `h<n>` instead of the default `h3`, and on a
  multi-pane table makes each pane title an `h<n+1>` (`h6` at most) instead of a `<div>`. Any other
  value throws at mount.

`test/table-notes-hook.test.ts` gates this section.

#### `downloadRows`

`MountOptions.downloadRows` sets what the chart card's Data button serves in place of the rows
drawn (the mounted rows, less any that explorer `controls` leave out): an array of rows, or a
function the button calls on each click that returns rows or a string.
Rows are written as CSV as the rows drawn would be; a string is served verbatim as the CSV file.
If the function throws, nothing is downloaded and the button reads "Failed" for a moment. The Image
button still exports the chart drawn from the mounted rows. Small-multiples figures take it too.
`test/download-rows.test.ts` gates this section.

#### `validateChart`

A separate browser bundle, `dist/embed/validate.js` (global `BudgetLabValidate`), carries the
validators `tbl-chart validate` runs, for a page that builds or edits a spec in the browser. The live
bundle (`dist/embed/live.js`, global `BudgetLabChart`) does not carry them. `validate.js` does not
need `live.js`, and the two load in either order with both globals intact. `tbl-chart assets` does
not write it: a published page never validates, so a page that does loads `dist/embed/validate.js`
itself. Each validator returns `{ valid, errors }`, with `errors` an array of strings:

- `BudgetLabValidate.validateChart(spec, rows?)` checks a chart spec against the schema and its
  cross-field rules and, given `rows`, checks the data against the spec.
- `BudgetLabValidate.validateTableSpec(spec)` checks a table spec, and
  `BudgetLabValidate.validateTableData(spec, rows)` checks its data. Call `validateTableData` only
  on a spec `validateTableSpec` accepted, as the CLI does: on any other it can throw.

They return the same errors as the CLI, without the CLI's spec-path prefix, and none of its
warnings. A malformed chart or table spec, `null` included, gets errors back rather than a throw.
The schema check is compiled when the engine is built (`npm run gen:validators`), so no validator
code calls `eval` or `new Function`. `test/bundle-validate.test.ts` gates this section, except that
`test/cli.test.ts` gates what `tbl-chart assets` writes and `test/standalone-bundle.test.ts` the last
sentence.

#### Classes

The coordinated-cursor hover chrome — the shaded band/region a reader sees hovering a bar, stacked
segment, or line-chart point, and its value-pill/axis-label capsules — carries these seven classes,
so a consumer stylesheet can target them without depending on presentation attributes like `rx="3"`
(which two different elements shared before this):

| class | element | drawn on |
|---|---|---|
| `tbl-coord-region` | the shaded band/column `<rect>` | every coordinated-cursor chart type except line and area (any x-axis type), which draw `tbl-coord-guide` instead |
| `tbl-coord-pill` | a value-pill's background `<rect>` | every coordinated-cursor chart type except dumbbell (its coordinated cursor is a pure band echo — no pills) — and on a **waterfall**, one pill per step but a `skip`: signed on a *delta* or `branch` step, its level on a `total` step; a `skip` step gets the shaded region and the axis-label echo but no pill. Also draws the legend-hover/pin value pills on bar, stacked-bar, waterfall and dot-plot. `test/hover-surface-matrix.test.ts` records the waterfall's total and delta steps as separate rows, and `test/waterfall-branch.test.ts` gates the branch step's single pill |
| `tbl-coord-pill-text` | a value-pill's `<text>`, in the colour of its bar or series, or that colour's darker shade where it does not read on the pill (a lightness difference under 42). The pill's plate is white at 0.82 opacity, so on a bar, stack, histogram, waterfall or area the colour has to read on the plate over white and over that same fill, the lines of its [texture](#series-textures) included; on a line or dots, over white. Where the pill stands does not matter: amber `#E69F00` prints as `#985E00` in every pill, rose `#CC79A7` as `#9F507D` on a chart of fills and as it is on a line or dots. A net total's is black | same as `tbl-coord-pill` |
| `tbl-coord-axis-label` | the hovered category's echoed axis-label `<rect>` background | every coordinated-cursor chart type except dumbbell and horizontal bar/stacked/waterfall (which bold the existing axis label instead) — the actively-hovered pane only. On **line/area** it is additionally conditional on there being something to draw: absent `tooltip_x_format` the echo mirrors the pane's x-axis tick rows, so a pane spanning less than a month (a temporal axis ticks on whole months) draws no ticks and no echoed label either, unless `x_ticks` gives it ticks. Setting `tooltip_x_format` draws it regardless, anchored below the plot where there are no tick rows — and where there are, the tick labels the pill covers carry an inline `visibility: hidden` while it shows, removed when the cursor leaves the pane. A **histogram** pane's bin-range echo hides the tick labels it covers the same way, with no field to set; a histogram draws the echo only where the figure coordinates (see `histogram.bin_label`) |
| `tbl-coord-axis-label-text` | that echoed axis label's `<text>` | same as `tbl-coord-axis-label` |
| `tbl-coord-guide` | the vertical guide `<line>` | line charts (any x-axis type) and area charts |
| `tbl-coord-dot` | the hovered point's highlight ring `<circle>` | line charts (any x-axis type), area charts, and dot-plot |

All seven live inside a `g.tbl-coord` wrapper, except `tbl-coord-pill`/`tbl-coord-pill-text`, which
also draw inside a separate `g.tbl-hl-pills` wrapper for the legend-hover/pin pills (same classes,
different group — see `attachHighlightPills`). `chrome.valuePills: false` (see Bar / stacked-bar
options, above) removes `tbl-coord-pill`/`tbl-coord-pill-text` wherever they are drawn — the
bar/stacked-bar band, the legend-gesture pills, and every coordinated-cursor pane's pills, the
hovered pane included. The other five classes are untouched — whichever of the band highlight, the
guide, the hover dots and the axis-label echo a given chart type draws, it still draws, as does the
hit area behind them, matching `chrome.tooltip`'s contract.

The card root itself (the element the events above dispatch from) also carries structural classes:
`figure-card` (every mount, standalone and figure), `chart-<chartType>` (standalone mounts only,
e.g. `chart-scatter`), and `x-<xAxisType>` (every **chart** mount — `x-numeric`, `x-temporal`,
`x-quarterly`, or `x-categorical`, from `spec.xAxisType`; a table mount has no x axis and carries
`figure-card` alone). The x-axis-title breathing-room CSS
(`.x-numeric .figure-x-axis-title`) is keyed to `x-numeric`, not to any chart type, so it applies
uniformly to a numeric-x histogram, scatter, or line and their faceted figures alike.

##### Classes host tools may rely on

These are the classes the host tools (State of Tariffs, the AI Labor Market Tracker, BLSMM) style or
query inside a mounted card, with the element each sits on. `test/dom-contract.test.ts` asserts every
row, so a rename or removal fails the engine's build rather than a tool. "Chart" means a `mountChart`
card, "table" a `mountTable` card. A class listed for one chart type is not promised for another.

| class | element | carried by |
|---|---|---|
| `figure-card` | the card root `<div>` | chart and table |
| `figure-titlebar` | `<div>` holding the title and the logo | chart and table |
| `figure-title` | the title `<h3>`; on a table mounted with `headingLevel`, the `h<n>` it names | chart and table |
| `figure-subtitle` | the subtitle `<p>` | chart and table with a subtitle |
| `figure-logo` | `<div>` holding the logo `<svg>` | chart and table; absent when `MountOptions.screenChrome.logo` is `false`, or on a chart or table whose spec sets `chrome.logo: false` |
| `figure-meta` | `<div>` holding the note, source and downloads | chart and table; absent when there is no note, source or downloads to draw (for instance `screenChrome` setting `note`, `source` and `downloads` all `false`) |
| `figure-meta-text` | `<div>` holding the note and source | wherever `figure-meta` is |
| `figure-note` | the note `<p>` | chart and table with a note; absent when `screenChrome.note` is `false` |
| `figure-source` | the source `<p>` | chart and table with a source; absent when `screenChrome.source` is `false` |
| `figure-source-prefix` | the `Source: ` `<span>` inside `figure-source` | wherever `figure-source` is |
| `figure-downloads` | `<div>` holding the Data and Image buttons | chart and table; absent when `screenChrome.downloads` is `false` (on a chart, also when `data` and `image` are both `false`), except on a table with `collapsible.control: footer`, where it stays and holds only the Collapse-all button |
| `figure-download-btn` | each download `<button>`, and the footer Collapse-all `<button>` of a table with `collapsible.control: footer` | wherever `figure-downloads` is |
| `figure-controls` | the control row `<div>`, after the subtitle and before the legend and plot; screen only, the PNG export draws no control row | chart with `annotation_toggles`, or with `controls` other than menus placed in the title; absent otherwise |
| `tbl-toggles`, `tbl-toggle`, `tbl-toggle-swatch`, `tbl-toggle-label` | the `annotation_toggles` chips: a `<div>` in `figure-controls` holding one `<button role="switch">` per group, each holding the swatch and the label `<span>`s; the button's `aria-checked` is `"true"` or `"false"` | chart with `annotation_toggles` |
| `figure-legend-slot` | `<div>` above the plot that holds the legend; with `legendPosition: "right"` it stays but is empty, and the legend is in `figure-legend-slot--right` | standalone chart |
| `figure-canvas-scroll` | the scroll-wrapper `<div>` around the plot (chart) or the table | standalone chart and table |
| `figure-canvas` | the `<div>` holding the re-rendered `<svg>`, inside `figure-canvas-scroll` | standalone chart |
| `figure-x-axis-title`, `figure-y-axis-title` | `<div>`s holding the axis titles | standalone chart with `x_axis_title` / `y_axis_title` |
| `figure-y-axis-overlay` | `<div>` of `<span>`s mirroring the y tick labels, inside `figure-canvas-scroll` | standalone line chart |
| `figure-error` | `<div>` holding a failed draw's message as text | standalone chart |
| `tblchart` | the plot `<svg>` (`svg.tblchart`) | line and bar charts |
| `tbl-y-tick-label` | the one `<g>` wrapping all the y tick label `<text>`s | line chart |
| `tbl-legend` | the legend `<div>` | multi-series line chart |
| `tbl-legend--vertical` | added to `tbl-legend` | a legend drawn at the right (`legendPosition: "right"`) |
| `tbl-legend-item` | each legend `<button>` | wherever `tbl-legend` is |
| `tbl-legend-swatch` | the key `<span>` inside a legend item | wherever `tbl-legend-item` is, except a row whose `hooks.legendKey` returns markup |
| `tbl-legend-reset` | the reset `<button>`, holding a `span.tbl-legend-reset-icon` | line chart legend; always present, `hidden` until a legend item is pinned |
| `is-pinned` | added to a `tbl-legend-item` while it is pinned | line chart legend |
| `tbl-dimmed` | added to a plot element with `data-series` while a legend item is pinned and its series is not | line chart |
| `tbl-tooltip` | the floating card `<div>`, a child of `document.body` unless `tooltipContainer` is given | shown on hover over a line chart |
| `tbl-tooltip-head`, `tbl-tooltip-row` | `<div>`s: the card header, and one per series | line chart; absent when `hooks.tooltip` returns markup, which replaces the whole card |
| `tbl-tooltip-swatch`, `tbl-tooltip-label`, `tbl-tooltip-value` | the parts of a `tbl-tooltip-row` | line chart, with the same `hooks.tooltip` exception; `tbl-tooltip-label` is also absent for an unnamed single series |
| `tbl-crosshair`, `tbl-crosshair-hit` | the guide `<line>` and the pointer-capture `<rect>` | line chart with a temporal x axis |
| `tbl-catline-guide`, `tbl-catline-hit` | the guide `<line>` and the pointer-capture `<rect>` | line chart with a categorical x axis |
| `inline-select-wrap`, `inline-select`, `inline-select-label`, `inline-select-caret`, `inline-select-popover` | the title-selector widget: a wrapper, its `<button>`, the label and caret `<span>`s, and the option `<ul>` (its `<li>`s take `is-active`) | the `figure-title` of a chart with `title_selectors` |
| `combo`, `combo-box`, `combo-input`, `combo-toggle`, `combo-list` | an explorer menu's combobox: the wrapper `<span>` (also `inline-select-wrap`), the box `<span>` (also `inline-select`), the text `<input role="combobox">`, the chevron `<button>`, and the option `<ul role="listbox">` (also `inline-select-popover`; its `<li role="option">`s take `is-active` for the option chosen) | the `figure-controls` row of a chart with a `menu` or `range` control (a range has two), and the `figure-title` of a chart with a menu placed in the title, whose wrapper there carries `data-control`, the menu's id |
| `tbl-table` | the `<table>` | table |
| `tbl-table--sticky-first` | added to `tbl-table` | a table with `sticky.firstColumn` |
| `tbl-table-stub-header` | the corner `<th>` | table |
| `tbl-table-stub` | each row-label `<th>` | table |
| `is-spanner` | a multi-column banner `<th>` | a table with a banner header level, unless `spanner_rules` is `false` |
| `tbl-table-spanner` | the element inside an `is-spanner` cell | wherever `is-spanner` is (so absent under `spanner_rules: false`) |
| `tbl-table-header-clamp` | the element inside a leaf-column header | a table with `header_max_lines` |
| `is-emphasis` | added to the row-label `<th>` and the `<td>`s of an emphasised row | a table with `emphasis_rows` |
| `tbl-tree-top-parent` | added to the `<tr>` of a depth-0 parent | a table with `stub_depth` |
| `tbl-tree-parent` | added to the `<tr>` of a parent deeper than 0 | a table with `stub_depth` |
| `tbl-tree-heading` | added to the `<tr>` of a `heading` row, beside its `tbl-tree-top-parent` or `tbl-tree-parent` | a table with `stub_depth` and `stub_role` |
| `is-style-bold`, `is-style-italic` | added to the row-label `<th>` and every `<td>` of a row in `row_styles`: `bold` adds the first, `italic` the second, `bold-italic` both | a table with `row_styles` |
| `is-cell-italic`, `is-cell-underline`, `is-cell-fill-1`, `is-cell-fill-2`, `is-cell-fill-3` | added to a value `<td>`, one per style its `cell_style_column` entry names | a table with `cell_style_column` |
| `tbl-table-cell-underline` | the `<span>` holding the figure inside an `is-cell-underline` cell | wherever `is-cell-underline` is |
| `tbl-table-pane-subtitle` | the `<div>` holding a pane's subtitle, in that pane | a multi-pane table with `pane_subtitles` |
| `tbl-table-footnotes` | the `<div>` holding a footnote list: one `<div>` per note, with the id its markers link to, after the `tbl-table-key` `<div>` when there is one; a multi-pane table has one, after the last pane and in none | a table with footnotes, or with a `key` entry listed |
| `tbl-table-key` | the `<div>` holding the notes key, first in its `tbl-table-footnotes` `<div>` | a table with a `key` entry listed |
| `tbl-pane-title` | a pane's title: a `<div>`, or with `headingLevel` the heading one level below the title | a multi-pane table, each pane with a non-empty title |
| `tbl-visually-hidden` | the `<caption>` first in each `<table>` | table |

A paned table carries the table classes in each pane.

#### Two acceptance criteria this deliberately does not ship

Issue #30 also asked for CONFIG-SPEC to publish a **stable-hooks list**, and for a stable hook's
retirement or rename to be called out under an Upgrading heading. The class table above now lists
the classes host tools use and `test/dom-contract.test.ts` gates them, so an accidental rename fails
the engine's build; there is still no retirement policy and no Upgrading commitment, so a deliberate
rework of any hook, event, class, or option named on this page can still break a consumer, the way
`.tbl-legend-swatch.is-dot`'s retirement did in 1.11.0.

---

## `table.yaml`

A table renders from **tidy/long** data: one CSV row per cell, identified by its stub (row) and
header (column) coordinates plus a value. Stub entries nest to form the row hierarchy (all but the
last → row groups; last → the row label), except under `stub_depth`, where a depth column draws the
rows as a tree and the earlier entries draw no group headings (see [Row tree](#row-tree-stub_depth)).
Header entries nest to form the column hierarchy (all but the last → banner tiers; last → the leaf
column). The value column holds a number, a blank, or a text string.

### Required

| field | type | notes |
|---|---|---|
| `title` | string | Table title. |
| `data` | string | Path to the tidy CSV. |
| `stub` | array | Row-nesting columns. Each entry is a CSV column name or `{label: "..."}`; the **last** entry is the row label, earlier ones are nested row groups (under `stub_depth`, columns that identify a row and draw no group headings). |
| `header` | array | Column-nesting CSV column names; the **last** is the leaf column, earlier ones are banner tiers. |
| `value` | string | CSV column holding each cell's value (number, blank, or text). |

### Roles & panes

| field | type | notes |
|---|---|---|
| `pane` | string | Multi-pane: CSV column whose values split the data into vertically stacked sub-tables, each with its own rows **and** column headers. Omit for a single table. |
| `pane_order` | array | Pane render order + inclusion filter. Default: first-seen. |
| `pane_titles` | object | `{ <paneValue>: "Subheading" }` above each pane. Defaults to the pane value. |
| `pane_subtitles` | object | `{ <paneValue>: "Thousands of dollars" }`: a line directly under that pane's title, such as its units, on screen and in the PNG export. It takes the figure subtitle's weight and colour, smaller than the pane title, and renders inline math as other table text does. In the PNG a long subtitle wraps to the figure's width. An entry for a pane not drawn (left out by `pane_order`) draws nothing. A table without `pane` draws no subtitle; the text is still validated. |

### Row tree (`stub_depth`)

| field | type | notes |
|---|---|---|
| `stub_depth` | string | CSV column holding each row's depth, a whole number 0 or more. Turns the stub into a tree drawn in data order. Omit for row groups. |
| `stub_role` | string | CSV column holding each row's role: `heading`, `memo`, or blank (an ordinary row). Only with `stub_depth`. |

With `stub_depth`:

- A row is identified by its stub path (the group columns, then the row label), so a label may
  repeat under different group values and each is its own row. Group columns draw no group
  headings; they still scope `format.groups`.
- Rows draw in the order their stub path first appears in the data. A multi-pane table has one
  tree per pane.
- A row's depth and role are read from its first line, and every line of the row must carry the
  same ones.
- A **parent** is a row whose next non-memo row is deeper: a total over its parts is a parent with
  values. A `heading` row is always a parent. A `memo` row is never a parent, and is skipped when
  finding parents.
- A `heading` row draws its label and empty cells: no value, no dash, no footnote marker, on screen
  and in the PNG export.
- A row's style is fixed by its place in the tree, on screen and in the PNG export. Each level of
  depth indents the row label 14 px further. A depth-0 parent draws, label and values, bold in the
  heading colour, with a rule and a gap above it as a row-group heading has, except as the table's
  first row. A parent at a greater depth draws semibold, and leaves and `memo` rows draw in the
  body style. Sign colouring and `emphasis_rows` still apply on a parent as on any row. Show the
  hierarchy with `stub_depth` alone: there is no need to set per-row styles for it.

Validation errors (an error about a row names it by its stub path, and its pane on a multi-pane
table):

- `stub_depth` or `stub_role` names a column the data lacks; a depth that is not a whole number 0
  or more; a role other than `heading`, `memo`, or blank.
- A depth other than 0 on the first row, or on any row before the first non-memo row; a row more
  than 1 deeper than the previous non-memo row.
- A row whose lines disagree on depth or role.
- A `heading` row with a non-blank value.
- `stub_role` without `stub_depth`; `stub_depth` with `group_order`, `row_order`, `group_notes`,
  `group_labels`, or `collapsible` (rows draw in data order, and there are no group headings).

### Labels

| field | type | notes |
|---|---|---|
| `stub_header` | string \| object | Top-left corner label above the row labels. A string applies to all panes; a `{ <paneValue>: label }` map sets it per pane. Without `stub_width` or `stub_wrap`, the row-label column widens to fit the label, with its `corner_footnote` marker, unwrapped. With `stub_width`, a label that would run past the column's right edge into the next column (drawn from the cell's 8 px left padding, so wider than the column less 8 px, marker included) wraps inside the column, on screen and in the PNG export, and the header grows to hold the lines; a label that only reaches into the cell's right padding stays as it is. A word wider than the column breaks inside it (never inside inline math), and a `corner_footnote` marker stays after the last line. |
| `column_labels` | object | `{ <leafKey>: "Display label" }` — overrides a leaf column's raw header value. |
| `row_labels` | object | `{ <rowValue>: "Display label" }` — overrides a row label (last stub value). Lets math/markup live in the spec while the CSV keeps short plain keys; `row_order`, `emphasis_rows`, and `format.rows` still key off the raw CSV value. |
| `group_labels` | object | `{ <groupValue>: "Display label" }` — overrides a row-group heading (any non-last stub value); `group_notes` and `format.groups` still key off the raw CSV value. |
| `header_labels` | object | `{ <headerValue>: "Display label" }` — applied to banner tiers above the leaves. |
| `sublabels` | object | `{ <leafKey>: "secondary" }` — a small second line under a column label (e.g. units). |

Leaf columns are keyed by their **full header path**, not just the last-tier value, so a leaf value
that repeats under different banners (e.g. the same metric under two different scenario headers)
renders as distinct columns instead of one column silently swallowing the other. `header_labels`,
`column_labels`, `sublabels`, `column_order`, and the `column_width` map still key off the leaf's
raw last-tier value (the display label an author writes), so authoring is unaffected — a rule keyed
by a repeated leaf value applies to every leaf sharing that value.

### Order

| field | type | notes |
|---|---|---|
| `row_order` | array | Row render order; unlisted rows follow in first-seen order. **Scoped within each row group** — it orders leaves inside a group, not across groups. |
| `group_order` | array | Render order for row **groups** (the non-last stub tiers). A flat `string[]` orders the first group tier only; a `string[][]` orders each tier independently (index 0 = first tier, index 1 = second, ...). Unlisted values at a level follow first-seen order. Groups are always gathered by stub path regardless of input row order, so a group's rows render contiguously wherever they appear in the source data (e.g. a scenario-major CSV regroups correctly). |
| `column_order` | array | Leaf-column render order; unlisted leaves follow in first-seen order. On a multi-tier header it is **scoped within each header super-group** — it orders the leaf tier inside a super, not across supers. |
| `column_group_order` | array | The column analogue of `group_order`: render order for header **super-groups** (the non-last header tiers). A flat `string[]` orders the first super tier only; a `string[][]` orders each tier independently. Unlisted values follow first-seen order. Super-groups are always gathered by header path regardless of input row order, so each super `<th>` spans its leaves contiguously (`colspan`). |

### Number formats

`format` resolves per cell with precedence **default → column → group → row**; a cell's own
`cell_decimals_column` entry (see Cell styles) then sets its decimals over all of them. Each rule is a
`FormatRule`:

| FormatRule field | type | notes |
|---|---|---|
| `type` | enum | `number` (default) \| `percent` (×100, adds `%`) \| `currency`. |
| `decimals` | integer | Decimal places, 0 to 10 in every scope (`default`, `columns`, `groups`, `rows`); validation rejects anything else. |
| `thousands` | boolean | Group thousands with `,`. |
| `prefix` | string | e.g. `"$"`. |
| `suffix` | string | e.g. `"pp"` (a `percent` type already adds `%`). |
| `signColor` | boolean | Color negatives red / positives green for this scope. |
| `showPlus` | boolean | Print `+` before a value that rounds above zero (`+5.9`, `+$5.9` with a `prefix`). A value that rounds to zero and a negative value print as without it. |

| field | type | notes |
|---|---|---|
| `format.default` | FormatRule | Applies to all cells. |
| `format.columns` | object | `{ <leafKey>: FormatRule }`. |
| `format.groups` | object | `{ <groupValue>: FormatRule }`. |
| `format.rows` | object | `{ <rowLabel>: FormatRule }`. |
| `format.panes` | object | Multi-pane tables (`pane`): `{ <paneValue>: FormatRule }`, merged over `format.default` for that pane's cells, so a pane of percentages and a pane of dollars can share one spec. `columns`, `groups` and `rows` still override it. Ignored on a table without `pane`. |
| `sign_color` | boolean | Apply sign coloring to all cells (overridable per `FormatRule.signColor`). |

Non-numeric, non-empty values render verbatim as left-aligned **text cells** (no number
formatting), except a mark (`figure_marks`, below) in a column that holds numbers (in that pane, on
a multi-pane table); `column_align` overrides the alignment. In a text cell a **marker glyph stays on the
line of the word it annotates**: the space after a triangle (`▲ ▼ △ ▽ ▶ ◀` and their small forms,
U+25B2 to U+25C5) and the space before a lone trailing `°`, `†` or `‡` render as a no-break space,
so `▲ Income` and `estates °` never wrap apart. Text without those glyphs is untouched.

| field | type | notes |
|---|---|---|
| `figure_marks` | boolean \| array | Non-numeric cell texts (marks) that align as **figures**, not as text. Absent or `true`, the standard set: `*`, `**`, `-`, `--`, `—`, `–`, `~`, `n.a.`, `N/A`, `NA`, `n/a`, `(D)`, `(X)`, `(Z)`, `§`, `†`, `¶`. An array adds its texts to the standard set (`["‡"]`); `false` turns marks off, so every non-numeric cell is a text cell. A cell whose trimmed text equals a mark exactly (case counts) is printed verbatim and, in a column that holds at least one number, aligned as a number is, on screen and in the PNG export; it does not make its column a text column. A number such as `-5` stays a number. In a column with no number (only text, marks or blanks) a mark is a text cell, as above. On a multi-pane table (`pane`) each pane's column is judged on its own cells: a mark aligns as a figure in a pane whose column holds a number and is a text cell in a pane whose column holds none. |

### Cells, footnotes & emphasis

| field | type | notes |
|---|---|---|
| `emphasis_rows` | array | Row labels to render bold/highlighted — styles the **whole row, including the stub** (row label cell), identically in HTML and PNG export. |
| `row_styles` | object | `{ <rowValue>: <style> }`, a style being `bold`, `italic`, or `bold-italic` — for an exceptional row only. Show a table's hierarchy (totals, subtotals, parts) with `stub_depth`, whose rows take their styles from their place in the tree, not with `row_styles`. Styles the **whole row**, the label and every value, live and in the PNG export, with no tint. Keyed by the raw CSV row label, as `emphasis_rows` is; with row groups it styles every row with that label, and a label not in the data does nothing. It adds to the rest: `emphasis_rows` keeps its tint and sign colouring its colours, and on a `stub_depth` parent `italic` adds italic while `bold` sets the bold weight. Any other value is a validation error. |
| `emphasis_column` | string | CSV column holding a per-cell emphasis flag (`yes`/`1`/`true`). A column the data lacks is a validation error. |
| `footnotes` | object | `{ <key>: "text" }` (e.g. `{ a: "revised" }`); rendered as a list below the table. A multi-pane table (`pane`) has one list too, below the last pane, on screen and in the PNG export, and a marker in any pane names its note in that list. A value that is itself a map, as in the removed per-pane form `{ <paneValue>: { <key>: "text" } }`, is a validation error saying per-pane footnote maps were removed: give each note once. |
| `footnote_column` | string | CSV column holding per-cell footnote keys (space- or comma-separated). A column the data lacks is a validation error. |
| `header_footnotes` | object | `{ <leafKey>: "<markers>" }` (e.g. `{ "2001": "1,3" }`) — footnote markers drawn after a column header's label, as a cell's markers are drawn, on screen and in the PNG export. Keyed like the `column_width` map; on a multi-pane table it marks that column in every pane. A key no column has does nothing. The marker counts in the column's width, and under `header_max_lines` it stays with the label's last word when the label wraps; a label clamped to `header_max_lines` ends in an ellipsis with the marker after it, on screen and in the PNG export. |
| `row_footnotes` | object | `{ <rowValue>: "<markers>" }` — footnote markers drawn after a row's label, on screen and in the PNG export. Keyed by the raw CSV row label, as `row_styles` is; with row groups it marks every row with that label. The marker counts in the row-label column's width, and with `stub_wrap` it wraps with the label's last word. |
| `corner_footnote` | string | Footnote markers drawn after the top-left corner label (`stub_header`), or alone in the corner without one, on screen and in the PNG export; on a multi-pane table, in every pane's corner. The marker counts in the row-label column's width. |
| `group_notes` | object | `{ <groupValue>: "note" }` — an italic note under a row-group heading. |

**Marker links and the caption (on screen only).** On screen a footnote marker, in a cell, a column
header, a row label or the corner, links to its note: each marker of a run such as `1,3` or `1 x`
becomes `<a href="#<prefix>-note-<marker>" aria-label="Note <marker>">` (the id percent-encoded in
the `href`), and each line of a footnote list carries the id `<prefix>-note-<marker>`. `<prefix>` is
unique to the mount, so two tables mounted on one page do not share an id. On a multi-pane table a
marker in any pane links to its note in the table's one list. A marker with no note listed stays plain text, and so does one in a
sortable column's header, which sits inside the sort button. A linked marker looks like the plain
marker, and underlines on hover. Every `<table>` starts with a visually hidden `<caption>` (class
`tbl-visually-hidden`) holding the figure title; on a multi-pane table, the figure title, an em dash
and the pane title (the figure title alone for a pane whose title is empty). The PNG export draws
markers as text and has no caption.

### Cell styles

Three optional CSV columns style, annotate and format one cell at a time. Like `footnote_column`,
each is read on the cell's own data row, beside `value`. A blank entry does nothing, and a column the
data lacks is a validation error.

| field | type | notes |
|---|---|---|
| `cell_style_column` | string | CSV column naming each cell's styles, space-separated: `italic`, `underline`, `fill-1` (light green), `fill-2` (light blue), `fill-3` (light red). A style is named, never a colour: the engine sets the three tints, each pale enough for body text at 4.5:1 or more. A cell may take several styles but only one fill. Live and in the PNG export, `italic` sets the cell's figure in italics, `underline` draws a solid line under the figure (not under its footnote marker), and a fill tints the whole cell, over an `emphasis_rows` or `emphasis_column` tint and the row and column hover tints. On a fill, a sign-coloured figure (`sign_color`, `signColor`) takes the darker tier of its green or red that reaches 4.5:1 on that fill where the usual colour does not; an unfilled cell keeps the usual colours. A style changes neither the cell's type nor its alignment: a styled number stays a number in its column's alignment, and a styled mark (`figure_marks`) or blank keeps the figure alignment. Any other value, or two fills on one cell, is a validation error naming the value and the cell. |
| `cell_hover_column` | string | CSV column holding each cell's hover text. A cell with text shows it as its tooltip (`title`), carries it after the value and any footnote marker in its `aria-label` (`450, note a, FY2009 book: 2,677,235`), and takes keyboard focus (`tabindex="0"`). On screen, a tap on the cell or keyboard focus on it opens a small card holding the text at the cell, in the chart hover card's style; one card shows at a time, and a tap elsewhere, Escape, or focus leaving the cell closes it. A mouse press does not open it: the mouse shows the `title`. The PNG export does not draw it. |
| `cell_decimals_column` | string | CSV column holding each cell's decimal places, a whole number from 0 to 6. It sets that cell's `decimals` over every `format` scope, and its sign colour follows the figure it prints; the rest of the rule (`type`, `thousands`, `prefix`, `suffix`) still applies. Text and mark cells are unchanged. Any other value is a validation error. |

### Notes key (`key`)

| field | type | notes |
|---|---|---|
| `key` | array | What a mark or a cell style means, listed under the table. Each entry is `{ mark: "<text>", text: "<meaning>" }` or `{ style: "<style>", text: "<meaning>" }`, the style being one `cell_style_column` names (`italic`, `underline`, `fill-1`, `fill-2`, `fill-3`); e.g. `{ mark: "—", text: "The IRS did not print this cell." }`. Live and in the PNG export, the key is one list above the footnotes, at the footnote list's size and colour, laid out as two columns: each entry's key, then its text. A mark's key is the mark, in body text colour; `italic` and `underline` show the figure `123` in body text colour in that style; a fill shows a 12 px square of its tint. The key column is as wide as the widest key and at least 24 px, and every key is centred in it; every entry's text starts at one left edge, 10 px right of the key column. Entries are 16 px lines with 4 px between entries, each key centred on its entry's lines. An entry is listed only when a cell the table draws shows it: a mark entry when a value cell's whole text is the mark (a footnote marker after it aside), a style entry when a cell's `cell_style_column` entry names the style. A key with no entry listed draws nothing. A multi-pane table has one key, after the last pane: it lists every entry a cell in any pane shows, in `key` order, above the footnotes. A long entry wraps, each line starting at its text's edge. The list does not depend on which groups are collapsed: on screen it is drawn with the table and does not change when a group collapses, and the PNG export lists the same entries, including one shown only in a collapsed group's rows. |

### Layout & interactivity

| field | type | notes |
|---|---|---|
| `stub_width` | number | Px width for the stub (row-label) column. Overrides the computed width. The width holds while the table is at least as wide as its space (the card on screen, the 480 px content width of the PNG export); a narrower single table is stretched to fill that space, and the stub widens in proportion with the data columns. A multi-pane table keeps its stub at this width. |
| `stub_min_width` | number | Minimum stub width — a floor on the auto-sized width, or (with `stub_wrap`) the width labels wrap toward. |
| `stub_wrap` | boolean | Allow row labels to wrap onto multiple lines so the stub can be narrower than the longest label. Default false. |
| `stub_nowrap` | boolean | Keep row labels on one line (the stub is sized to the longest). Default false. |
| `column_width` | number \| object | Px width for data columns: one number for all, or `{ <leafKey>: px }`. The width holds while the table is at least as wide as its space (the card on screen, the 480 px content width of the PNG export); a narrower single table is stretched to fill that space, and every column widens in proportion. A multi-pane table's PNG stretches its data columns the same way, but on screen a multi-pane table does not size its data columns by these widths: they split the width beside the row-label column equally (set `pane_column_width` to keep them). On a single table, on a multi-pane table with `pane_column_width`, and in the PNG export of any table, a column whose cells wrap (text cells, or any cell under `column_wrap`) is never narrower than its widest word plus padding: a narrower width is raised to fit that word, so a word is never split across lines on screen or run into the next column in the PNG export. A number cell never wraps outside `column_wrap`, so it floors the column the same way as one word, footnote marker included: a figure and its marker stay on one line inside their column. Likewise a banner wider than the columns it spans widens them to fit it, past this width. A triangle or trailing marker counts as part of the word it is attached to (see text cells above), and a cell's `footnote_column` marker as part of the cell's last word: the marker stays on that word's line inside the column, on screen and in the PNG export. The table can then be wider than its frame; it scrolls horizontally (pin the row labels with `sticky.firstColumn`). A multi-pane table on screen without `pane_column_width` has neither floor: its equal shares do not widen past the card, so a word wider than its share breaks across lines, a number cell wider than its share runs past it on one line, and a banner wider than the columns it spans does not widen them. |
| `pane_column_width` | boolean | On screen, a multi-pane table gives every data column its own width instead of splitting the width equally: its `column_width` when it has one, otherwise the width its content needs, with the floors described under `column_width` either way. A column takes the widest width it has in any pane, matched across panes by its header path, so it has one width in every pane that has it and panes with the same columns line up; a column only some panes have is sized from those panes. A pane wider than the card overflows it into the pane's horizontal scroll. When the widest pane is narrower than the card, its data columns are stretched to fill the card while the stub keeps its width, as in the PNG export, and every other pane's data columns are stretched by the same factor, so a column keeps one width across panes and a narrower pane stops short of the card's right edge. The PNG export is unchanged: it already sizes these columns by `column_width`. Default false. |
| `column_wrap` | boolean \| object | Wrap **body** data cells onto multiple lines within the column width: `true` (all data columns) or `{ <leafKey>: true }` (named ones). Default false. Pair with `column_width` to cap the width — without a cap the column sizes to its natural width and nothing wraps. Column headers are unaffected (use `header_max_lines` / the `\\` break token for those). |
| `column_align` | enum \| object | Horizontal alignment of a data column's body cells **and** its column header, whatever the cell type: `left`, `center` or `right` for every data column, or `{ <leafKey>: left \| center \| right }` for named ones (keyed like the `column_width` map). Omit for the default: numbers centered, text left. The row-label column is unaffected. Applies on screen and in the PNG export. |
| `header_max_lines` | number | Wrap leaf-column headers to at most N lines. A value below 1 means no limit, as if the field were not set, and a fraction is rounded down (`2.9` allows 2 lines), live and in the PNG. |
| `spanner_rules` | boolean | Draw flanking rules on multi-column banner headers. Default true. |
| `header_tier_rules` | boolean | Draw horizontal rules between header tiers. Default false. |
| `sticky.firstColumn` | boolean | Pin the row-label column during horizontal scroll. |
| `sort` | boolean | Allow interactive column sorting (within row groups). A header click cycles ascending, descending, then data order. With `stub_depth`, the top-level rows and the children of each parent sort, each row moving with every row under it, so a group never splits or mixes with another. A set of siblings sorts only when every one of them has a number in the clicked column; a blank, text, `figure_marks`, or `heading` cell keeps the set in data order, and the rows under it still sort. A `memo` row moves with the nearest non-memo row above it at its own depth, unless a shallower non-memo row comes between them, and stays directly after that row's subtree. Any other memo keeps its slot: under the shallower non-memo row above it, moving with that row, or at the top of the table. |
| `collapsible.default` | enum | Makes row groups collapsible: a caret on each group header toggles that group's rows (a nested group collapses its whole subtree), plus expand-all/collapse-all controls. Baseline state for every group not named in `expanded`/`collapsed`. Default `"expanded"`. Omit `collapsible` entirely for the current plain (non-interactive) group headers. |
| `collapsible.expanded` | array | Group **values** (raw CSV values, matching `group_labels` keying) open despite a `"collapsed"` default. |
| `collapsible.collapsed` | array | Group values closed despite an `"expanded"` default. Wins over `expanded` when a value appears in both. |
| `collapsible.control` | enum | Where the expand-all/collapse-all button goes: `stub-header` (default) — the table's top-left corner cell, the first pane's on a multi-pane table — \| `footer`, beside the download buttons below the table. |

Collapse state survives a resize, and PNG export renders a static snapshot honoring the live
collapse state (or the spec's defaults, when exported without interaction).

### Text

| field | type | notes |
|---|---|---|
| `subtitle` | string | Below the title. |
| `source` | string | Source line below the table. Supports inline links: `[text](url)` renders the text as a link on screen. **The URL needs an explicit `http://`, `https://` or `mailto:` scheme** — anything else (including a bare `www.` or a relative path) is not a link and renders as the literal characters you typed, silently. Nothing else from Markdown is supported, there is no escape syntax, and any incomplete construct is literal text, so existing lines are untouched. A URL longer than 2048 characters is not a link either — the parser stops looking there, which is what keeps a malformed line from being expensive to parse. In a **PNG export** the link text is underlined but not clickable and the URL is not shown — a raster image cannot carry a link target. |
| `notes` | string \| array | Explanatory note(s). An array is **joined into a single note paragraph** (it does not render one paragraph per entry). `\\` starts a new line at that point, on screen and in the PNG export (same token and YAML quoting as below; a block scalar such as `>-` keeps it as written). Inline math is **not** rendered in `notes`. A chart's `note` does not take `\\`. Supports inline links: `[text](url)` renders the text as a link on screen. **The URL needs an explicit `http://`, `https://` or `mailto:` scheme** — anything else (including a bare `www.` or a relative path) is not a link and renders as the literal characters you typed, silently. Nothing else from Markdown is supported, there is no escape syntax, and any incomplete construct is literal text, so existing lines are untouched. A URL longer than 2048 characters is not a link either — the parser stops looking there, which is what keeps a malformed line from being expensive to parse. In a **PNG export** the link text is underlined but not clickable and the URL is not shown — a raster image cannot carry a link target. |
| `chrome.logo` | boolean | `false` leaves the logo out of the live table card, as `mountTable`'s `screenChrome.logo: false` does; either one set to `false` hides it. The PNG export keeps the logo. Default `true`. |

### Print options

Read by the print port (the LaTeX package that draws these tables in documents), ignored on the web.
The block changes nothing on the live table or in the PNG export, and `tbl-chart render` leaves it out
of the page. What each key does in print is the print port's to document.

| field | type | notes |
|---|---|---|
| `print` | object | The print port's options; an unknown key is a validation error, and so is `null` anywhere in the block. `{}` is valid. |
| `print.width` | enum | `natural` \| `full`. |
| `print.stub_width` | number \| string | A fraction of the text width (above 0, at most 1), or points as text: `120pt`, `60.5 pt`. |
| `print.column_widths` | object | `{ <column key>: width }`, each width as in `print.stub_width`. The key is the column's value in the last `header` field, as in `column_width`; one the table has no column for is a validation error. |

### Inline math & special characters

Any table text — cell values, row/column labels, headers, sublabels, group labels & notes, the
stub-header corner — may contain inline math using the **same MathJax delimiters as the TBL
website**:

- `\( … \)` — inline math (also `\[ … \]` and `$$ … $$`).
- `\$` — a literal dollar sign, but only outside a math delimiter and only in text that is parsed
  for math. Inside math it keeps its backslash: `\(\text{Cost \$5}\)` renders `Cost \$5`. On
  screen, a string that contains math or a `\\` break is parsed whole, so every `\$` outside its
  math is a dollar sign; the table's `notes` line is the exception, as it is never parsed for math.
  In the PNG export, text that runs to more than one line (at a `\\`, or by wrapping) can be parsed line by line, so a `\$` on a line
  with no math of its own can keep its backslash: a cell `Cost \$5 \\ \(x\)` reads `Cost $5` on
  screen and `Cost \$5` in the PNG. A string with neither math nor a break is drawn as written,
  backslash included: `Cost \$5` renders `Cost \$5`. A dollar sign in plain text needs no escape
  (see below).
- `\\` — a **hard line break** (anywhere text renders: cells, row/column labels, headers, group
  labels & notes, and the table's `notes` line). It splits the text onto a new line at that exact point, and it works even in a
  one-line (`stub_nowrap` / non-wrapping) cell — a break forces two lines there without turning on
  general wrapping. Recognized only **outside** a math delimiter: `\\(` reads as a break then a
  literal `(`. Leading/trailing/consecutive `\\` produce empty lines.
- Bare `$`, `_`, `^`, `*` are **only** special inside a delimiter, so ordinary text (including
  currency like `$2.50`) needs no escaping and renders unchanged.

> **YAML/CSV escaping for `\\`.** In **CSV** (row/stub labels) there is no escaping, so `\\` is two
> literal characters and works directly. In **double-quoted YAML** `\\` collapses to a single
> backslash — use **single-quoted** YAML (`'Line one \\ line two'`) or write `\\\\`. This mirrors
> the existing inline-math YAML gotcha.

Inside a delimiter, the supported **linear** subset of LaTeX is:

| Feature | Syntax | Example → render |
|---|---|---|
| Greek letters | `\sigma`, `\theta`, `\Sigma`, … | `\(\sigma\)` → σ |
| Subscript | `_{…}` / `_x` | `\(r_{ai}\)` → r with subscript *ai* |
| Superscript | `^{…}` / `^x` | `\(x^2\)` → x² |
| Stacked sub+super | `_{}^{}` on one base | `\(\theta_1^K\)` → θ with K above, 1 below |
| Inline italic | `\textit{…}` / `\mathit{…}` | `\(\textit{abc}\)` → *abc* |
| Operators / relations | `\cdot \times \leq \geq \approx \pm \sum \int …` | `\(\sigma \leq 1\)` → σ ≤ 1 |

Latin letters and lowercase Greek render italic (math variables); digits, uppercase Greek, and symbols upright.

A wrapping cell may break **inside** an inline-math run that contains spaces (e.g. a long
`\(\textit{…}\)` phrase): each line keeps the run's styling, on screen and in the PNG export.

**Not supported:** two-dimensional constructs — `\frac`, `\sqrt`, matrices, `\binom`, over/under
braces. These are **rejected at validation** with a clear message (they are never silently
mis-rendered). For displayed equations needing them, use a real MathJax block on the page.

---

## Series textures

`series_patterns` gives a series a hatch **in addition to** its color, so color, lightness and
texture are three independent things a fill can say. The color the mark is actually painted stays
the pattern's **ground**, so adding a texture does not change the series' color.

The six values are matplotlib's hatch characters, and each is a picture of its own result:

| value | renders |
|---|---|
| `"/"` | diagonal lines, ascending left→right |
| `"\\"` | diagonal lines, descending left→right |
| `"\|"` | vertical lines |
| `"-"` | horizontal lines |
| `"+"` | vertical and horizontal, crossed |
| `"x"` | both diagonals, crossed |

```yaml
series_colors:
  collectedNew: blue
  lostToBehavior: "#58A3E7"
series_patterns:
  lostToBehavior: "/"
```

**Always quote the value.** Bare `-` is a YAML sequence indicator and bare `|` a block-scalar
indicator; `/` and `\` are safest quoted too.

Notes:

- **An unrecognized value is rejected at load**, never rendered flat. Density repeats (`"//"`) are
  deliberately unsupported: more ink per unit area reads as a darker shade, which is what the tonal
  scale already controls precisely through `series_colors`.
- **On an `area`, a textured series needs a value.** A chart, pane, title-selector option or menu
  option where every `value` cell of a textured series is blank is a validation error, because an
  area with no values draws nothing to texture. The other filled types accept it.
- The texture reaches the chart, the legend key, the **PNG export** — the export re-renders from the
  spec, so a texture applied by a consumer's stylesheet would not — and the hover tooltip **on the
  chart types that draw one**. That last clause is narrow: textures are restricted to the filled
  types (`bar`, `stacked`, `area`, `histogram`, `waterfall`), and of those only these hover with a
  card at default settings: a standalone `area` or `histogram`; a faceted `area`, `histogram` or
  `waterfall` whose facet resolves to a single pane; and a stacked chart whose `netDisplay` resolves
  to a dot. (A `per-pane` histogram and `coordinated_cursor: false` add more; see
  `small_multiples.coordinated_cursor`.) `bar` never does, and neither does a standalone `waterfall`
  or a multi-pane faceted `area`, `histogram` or `waterfall` — its coordinated cursor replaces the
  card. There the texture reaches the marks and the legend, and the hover shows in-place value pills
  with no key to texture. (At default settings such a stack keeps its card in a pane too — there the
  coordinated cursor is a band echo only — so the pane's card keys the texture just as the
  standalone one does.)
- **Every filled chart type keys with a square chip**, textured or not — `bar`, `stacked`, `area`,
  `histogram`, `waterfall`. `area` moved to a chip in 1.11.0: an area is a filled region, so a line
  swatch misrepresented it, and a 3px line cannot hold the glyph. The **line swatch** is now
  `chartType: line` alone; the point types key with their own marks instead — `scatter` and
  `dotplot` with the series' symbol (or a rounded colour chip when `columns.shape` is a separate
  channel), `dumbbell` with its dot or ring.
- **Histogram bars draw at `fill-opacity: 0.5`** — every histogram, single- and multi-series alike,
  because a solid bin reads too heavy and the transparency is what lets overlapping series blend.
  A texture inherits it, so ground and band are both muted, exactly as a flat fill is. On a
  multi-series histogram the texture still separates the series where they overlap, which is the
  point, but judge it on your own data: a texture cannot rescue a mark whose colour is already
  translucent.
- A legend/tooltip key draws **one centred instance** of the texture in a 14px square — a *glyph*,
  not a patch of the chart's tiling. `"/"` reads as three bands (ground, mark, ground), `"+"` as a
  plus, `"x"` as an x. A tiled key can only show a fraction of one period at that size, which is an
  edge with no direction in it. `test/hatch-glyph.test.ts` locks the coordinates;
  `test/hatch-legend-legibility.test.ts` rasterises the real legend and measures all six from their
  pixels.
- The geometry is deliberately **coarse** — a 16px period with a 7px band, so the ground and the
  hatch read as two colors banded together rather than as pinstripes over a color. The crossed
  characters (`"+"`, `"x"`) use a thinner 4px line, because crossing two directions overlaps
  their ink; that puts all six characters at the same ~44% coverage, so they differ only in
  **direction**, never in weight.
- **The band color is derived, not authored.** You supply the base color and the character; the
  engine resolves the band as **three tonal tiers** along that color's own hue ramp — darker
  normally, lighter when the ground is too dark to darken. That keeps every pair inside one hue
  family and on the Style-Guide ramp. `test/hatch.test.ts` gates the result across all **80**
  hue-family colors an author can name (8 tiers × 8 families — the 7 hues and grey —, the 7 bases
  and their `-light` variants, plus `navy` and `sky`), holding every pair **between 20 and 33 ΔL\***; measured today
  they run 21.6 (`red-50`) to 32.5 (`sky`). `navy` and `sky` borrow blue's ramp; a raw `"#hex"` off
  every ramp gets an equivalent 28 L\* step instead.
- **The ground is whatever the mark is PAINTED, not its `series_colors` entry.** `bar_color`,
  `category_colors`, `highlightSeries` dimming and the title-selector accent each override a fill
  without going through the series color map, and each becomes the ground of the texture laid over
  it — so an amber `bar_color` bar hatches amber, a `category_colors` "Total" bar gets its own
  pattern in its own color rather than the rest of the series', and a dimmed series hatches grey.
  The band is then derived from that color, so the pair stays on the ramp the ground sits on. The
  **chart, the legend key, the hover tooltip and the PNG export** all draw the texture the chart
  resolved while painting the mark — one resolved texture, handed to the other three, not four
  derivations that have to match — so none of them can show a texture on a ground the chart does not
  paint. (The tooltip is in that list only where the chart type draws a tooltip at all; see the
  note above.) The tooltip re-grounds per hovered mark. A bar-backed legend row includes every
  distinct painted fill, including `category_colors`, in pane order and, within each pane, in
  first-appearance order along the category axis. One fill keeps the plain 14px key. Two to four fills use adjacent 14px-square
  tiles (28, 42 or 56px wide), each with the texture painted over that fill. More than four fills
  produce a text-only row labelled with the series name followed by “(varied fills)”; no sample
  colour is substituted. In mixed-fill keys, `none` stays unfilled, with an outline only when the bar has one;
  `currentColor` resolves to the chart's text colour. Translucent colour values retain their alpha.
  Newly constructed painted-fill keys also retain the mark's `fill-opacity`, including the 0.5
  opacity of mixed histogram tiles. Uniform series keys keep their historical appearance, including
  opaque histogram keys and the series-colour fallback for untextured `bar_color: none`.
  This changes neither legend-presence rules nor whole-series hover and pin behavior. Existing
  series-group keys remain unchanged when every member keeps its own series colour.
- **A small-multiples figure has ONE legend over N panes**, so its key takes the texture a pane
  actually painted rather than re-deriving one, and a series any pane paints is keyed. A series is
  assigned its color once for the whole figure, but `bar_color` and `category_colors` paint only a
  pane with one series: the shared bar key includes the fills across all panes by the rule above. Where a pane draws a
  **tooltip** of its own, it keys from that pane — which among the texturable types, in a multi-pane
  figure at default settings, means a stacked pane whose `netDisplay` resolves to a dot; there every
  other filled type's pane hovers with the coordinated cursor and has no key to texture.
- **The color under a texture must be one a band can be derived from**, such as a palette name, a
  `"#hex"` of 3, 4, 6 or 8 digits, or a comma-form `rgb(0,114,178)`.
  Since the band is derived from the ground's own lightness, a string whose lightness cannot be read
  would leave the band equal to the ground, i.e. a flat block where a texture was asked for. That
  flat block never reaches a published chart: the texture fails at validation or at render instead.
  A name the engine cannot paint at all (a typo like `blue-450`) fails **validation**, texture or no
  texture. A string it can paint but derives no band from — `currentColor`, `none`, a CSS `var(--…)`, the
  modern color functions (`oklch`, `color-mix`, …), the SPACE-separated function forms
  (`rgb(0 114 178)`), an `rgb()` with fractional channels — renders without a texture. Under one,
  validating the chart with its data (`validateChart`, or `tbl-chart validate`) rejects it where it
  is the color actually painted under the texture: through `series_colors`, `bar_color`,
  `category_colors`, `waterfall.colors` or a title-selector option's `color`. The error names the
  field and the series. `validateSpec` alone, without the data, does not check this. A color that
  another field overrides is not painted, so it passes: a `series_colors` entry under a `bar_color`,
  or `bar_color` on a chart with several series.
- Coarse bands need room: a segment much under ~30px along the stacking axis shows less than
  two full periods and reads as a partial band rather than a texture.
- **With `barStack.mono`, a texture borrows a neighbour's shade.** A mono stack spends consecutive
  tiers of one ramp on the segments themselves, and a band is three tiers from its ground — so a
  textured segment's band is exactly the color of the segment three places along the stack. It is
  still a legible pair, but the texture stops reading as a channel independent of the shade.
  Texture **one** segment of a mono stack rather than several.

---

## Colors

Anywhere a color is accepted (`series_colors`, annotation `color`, …), the value is either a
**named color** from the palette or a CSS color (see below), except `barStack.mono.base`, which
takes only a hue with a tonal scale (see the end of this section):

- **Categorical hues:** `blue`, `amber`, `violet`, `green`, `red`, `rose`, `russet` — and a
  `-light` variant of each (e.g. `blue-light`).
- **Tonal tiers:** `<hue>-<tier>` for tiers `50 100 200 300 400 500 600 700`, lightest to darkest
  (e.g. `blue-200`, `violet-700`). Through the middle of the ramp the tiers are near-iso-lightness
  across hues — tiers 200–500 spread only ~1 L\*, so `blue-200` and `amber-200` are equally light,
  which is what makes a tier the right way to relate two series in one hue family. The extremes
  drift: tier 50 spreads 7.8 L\* across the seven hues and tier 700 spreads 5.8, so two series
  related at `-50` or `-700` will not read as equally light.
- **Grey tiers:** `grey-<tier>` (or `gray-<tier>`) for the same eight tiers: pure neutral greys at
  the tiers' lightness, `grey-50` `#D4D4D4` through `grey-700` `#262626`. Grey is not a categorical
  hue, so no series is ever given a grey automatically; it appears only where a spec names it, in a
  colour field, `series_ramp: grey` or `barStack.mono.base: grey`. The plain `grey` neutral below is
  `#6D6D6D`, which is not one of the tiers.
- **Aliases:** `purple`→violet, `pink`→rose, `yellow`→amber, `brown`→russet — each with `-light`
  and each with the full tier set (`purple-600` = `violet-600`); `gray`→grey, with the grey tiers
  (`gray-200` = `grey-200`).
- **Neutrals and brand:** `black`, `grey` (`gray`), `navy`, `sky`.

A value that is not a palette name reaches the renderer unchanged. Validation accepts it in these
forms, ignoring case and surrounding spaces:

- **Hex:** `#` and 3, 4, 6 or 8 hex digits, e.g. `"#1A1A2E"`. A 5- or 7-digit value (`"#12345"`)
  is not valid CSS and is rejected.
- **CSS functions:** `rgb`, `rgba`, `hsl`, `hsla`, `hwb`, `lab`, `lch`, `oklab`, `oklch`, `color`,
  `color-mix`, `var` or `url`, followed by parentheses. The contents of `rgb()`, `rgba()`, `hsl()`
  and `hsla()` get a syntax check: three channels and an optional alpha, comma-separated
  (`rgb(0,114,178)`) or space-separated (`rgb(0 114 178 / 50%)`), so `rgb(foo)` is rejected. In the
  space form the channels must be separated by whitespace. A nested function such as `var()` or
  `calc()` inside them, a relative color (`rgb(from …)`), and the contents of the other functions are
  not checked.
- **CSS keywords:** the names Observable Plot recognises, such as `steelblue`, `transparent`, `none`
  and `currentColor`. Plot's list omits `yellowgreen`, so that one is rejected.

A no-break space or any other Unicode space, in or around one of these, is rejected, because browsers
drop such a color. The contents of `url()` and `var()` are exempt.

A `url()`, and a `var()` with no fallback that is a color, resolve only on a page that defines them. The PNG
export and print do not have the page's stylesheet: in the PNG such a color comes out as the chart's text color or is not
drawn. With a fallback (`var(--brand, #0072B2)`) the PNG paints the fallback, though the page may define another color,
and print cannot draw it. `color-mix()`, `calc()` and relative colors the PNG paints as the live chart does, unless a
`var()` is inside, but print cannot draw them yet. `tbl-chart validate` and the browser console warn of each such color,
naming the field. `currentColor` is drawn everywhere, as the chart's text color.

Where the engine picks a color by the one beneath or beside it (the ink of a value label, a treemap
label or a callout over bars, the darker shade of a level's label, a flattened legend swatch), it reads
every `rgb()` and `hsl()` a browser paints (`none`, a hue in `deg`, `rad`, `grad` or `turn` and fractional
channels included), and `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()` and `color()` as the sRGB color they convert to by the CSS
Color 4 formulas, with each channel cut to sRGB's range: `oklch(40% 0.1 20)` is treated as `#742D31`.
The darker shade of a translucent color (a callout's, a level's, a hover pill's) is that of the color it makes over white; a
color at alpha 0 is kept, and its text is not seen.
`color()` is read in `srgb`, `srgb-linear`, `display-p3`, `a98-rgb`, `prophoto-rgb`, `rec2020`, `xyz`,
`xyz-d50` and `xyz-d65`. `var()`, `url()`, `color-mix()`, `currentColor`, relative colors and anything with
`calc()` in it cannot be read: a segment label, treemap label or callout on one of them alone is drawn in
the heading color.

Palette names, unlike these, are matched exactly: `"Blue"` is not the palette's blue but the CSS
keyword, painted CSS blue (`#0000FF`).

A value in none of these forms is **rejected at load**. It is not a
cosmetic slip: an unresolvable string reaches Plot as a constant fill, Plot reads a string it cannot
parse as a *column name*, and the marks it colored are dropped — so a one-character typo
(`blue-450`, `sky-300`, `blu`) used to publish a chart frame with nothing drawn in it. The error
names the field, the value, and the near miss.

`barStack.mono.base` accepts only a hue with a tonal scale, the 7 categorical hues or `grey` (or an
alias) — it pulls that hue's tonal scale, so a hex has no scale to pull and is rejected too.

### Palette

Series without a `series_colors` entry take palette colours by position: the seven categorical
hues, then their seven `-light` variants. By default the 15th series and on repeat the light
variants from the start, so the 15th series is drawn in the 8th series' colour.

`palette: extended` keeps the first 14 colours and gives the 15th series and on hues the engine
computes, aimed at the average lightness and chroma of the seven categorical hues. A hue that sRGB
cannot show at that chroma is clipped into sRGB, so it comes out less saturated and slightly
lighter than the rest (five of the first 19 computed colours, all blue-greens). Through the 33rd
series, each computed colour differs from each of the other 32 colours by at least 10 (CIE76 ΔE);
past that the colours come closer together, though no two are the same through the 900th series.
They are deterministic: the same series get the same colours on every render, and adding a series
never changes the colour of an earlier one. Computed colours are not palette tokens and have no
names a figure can set. `series_colors` still overrides any series, and the override does not move
another series' colour. In small multiples a series has the same colour in every pane and in the figure legend. The PNG
export draws the same colours as the live chart. `palette: extended` cannot be combined with
`series_ramp`; the pair is a validation error.

`series_ramp: <hue>` colours the series with shades of one hue instead, for series that have an
order: the first series is tier `100`, the last tier `700`, and the rest are evenly spaced between,
each darker than the one before. The order is `series_order`, or without it the order the series
first appear in the data. A series found only in a section that `section_order` leaves out keeps
its colour position (see [Section axis](#section-axis-horizontal-charts)), so it still takes a shade
and the drawn series can stop short of `700`. A single series is tier `400`. With up to seven series every shade is a
tonal tier: three series are `100`, `400` and `700`, seven are `100` through `700`. With more than
seven, a series that falls between two tiers takes a shade the engine computes between them (CIELAB
interpolation), which is not a palette token. A series with a `series_colors` entry keeps that
colour and takes no shade, so the other series still run from `100` to `700`: eight series with
one of them set to `black` give the other seven tiers `100` through `700`. In small multiples a
series has the same shade in every pane and in the figure legend, and the PNG export draws the same
shades as the live chart. `series_ramp` applies to the chart types `palette: extended` does except
the treemap, where it is a validation error (a treemap already shades each group's tiles around
the group's colour). It is also a validation error with `palette: extended` or `barStack.mono`.

---

## CSV format

**Charts** use long format. Columns are named freely and mapped via `columns:`; absent that block,
the engine expects `time`, `series`, `value`. A timeline has no value column: it takes one row per
event, with `time` and `label` by default — see [Timeline options](#timeline-options). A treemap takes
one row per tile: its name in `time`, its size in `value` and, optionally, its group in `series` —
see [Treemap options](#treemap-options). A state map takes one row per state, with `state` and
`value` by default — see [State map](#state-map-charttype-statemap).

| role | content |
|---|---|
| x (`time`) | x-value. Must parse per `xAxisType`: a number for `numeric`; a date in the [date grammar](#dates) for `temporal` and `quarterly` (a bare `YYYY` is the right spelling for an annual series — see the note under `annotations.points` row tokens on why an annual series belongs on a temporal axis rather than a numeric one); any **non-empty** string for `categorical` (a blank or whitespace-only cell is a validation error, not an unnamed category). |
| series | Series identifier; each distinct value is a separate line/segment/band. Omit the column for a single-series chart. |
| value | Numeric y-value. May be empty for missing observations — except on a treemap, where a blank value is a validation error. A cell holding only whitespace is not empty: validation rejects it as not numeric, as it does in the other numeric columns it reads (confidence bounds, a `column` overlay's column, `histogram.weight`). |

The file is comma-separated, with a header row naming the columns. A cell holding a comma, a quote
or a line break is wrapped in double quotes, with a quote inside it doubled (`""`). Line endings may
be LF, CRLF or CR, and a leading byte-order mark is ignored. A row with fewer cells than the header
reads the missing ones as empty. A file that cannot be read unambiguously is an error naming the
line: a quoted cell with no closing quote, text after a closing quote, two columns with the same
non-blank name, or a non-empty cell past the last named column. Blank column names may repeat (the
stray empty columns a spreadsheet can export).

Optional chart columns: confidence-bound columns (if `confidence_bands` references them), the facet
column (if `columns.facet` is set), the shape column (if `columns.shape` is set), the point-label
column (if `columns.point_label` is set), the section column (if `columns.section` is set), and on a
waterfall the kind column (if `columns.kind` is set).

**Tables** also use tidy/long data: one row per cell, with the `stub`, `header`, and `value`
columns (plus optional `pane`, `emphasis_column`, `footnote_column`, `cell_style_column`,
`cell_hover_column`, `cell_decimals_column`). The `value` column may hold
numbers, blanks, or text strings.

Validation parses every row and fails on malformed x-values, missing required columns, a
small-multiples figure with no panes (every facet cell is blank in the sections drawn), a chart
other than a histogram with no row in the sections drawn, or referenced keys that don't appear in the data. The no-panes and
no-row checks cover the opening view, each option of a `title_selectors` entry with a `column`, and
each option of a `menu` control with a `column`, the other menus at their defaults; a figure that
yields no panes only under two menus' picks together is not reported. Where the chart does not read a field, a key the data
lacks changes nothing, so some fields are checked only on some charts: `highlightSeries` on a bar
or histogram, the only chart types that accept it; `series_marker` and `gap_annotation` on a dumbbell; `barStack.stackOrder` on a stacked
chart; `series_styles` and `confidence_bands` on every chart type but a histogram; `shape_order` and
`shape_labels` with `columns.shape`, except on a histogram; `section_order` and `section_labels`
with `columns.section`; `x_order`, `category_order` and `category_colors` on a categorical x-axis;
and `x_labels` on a dumbbell, a standalone categorical line, area or dot plot, or a chart whose
callout label uses `{x}`.

### Control characters

A control character is a validation error in any string or key of the spec, and in any cell of a data column
the spec reads: U+0000 to U+0008, U+000B, U+000C, U+000E to U+001F, and U+007F to U+009F. Tab, line feed and
carriage return are accepted. The error names the field, or the data row and column, and the character.

The rule does not depend on what is drawn. It covers every row, including one that `series_order`,
`pane_order`, a selector or a menu leaves out; a cell that a label map such as `series_labels` renames; and a
number's cell. The columns it reads are those the spec names in any field, and those read by default:
`time`, `value` and `series`; on a timeline `time`, `label` and `series`; on a state map `state` and `value`.
Other columns in the file are not checked.

### Dates

One grammar applies wherever a date is read: a data x cell, a timeline `end` cell, and every x
coordinate in the spec — `annotations.xAxis[].x`, `annotations.bands[].start`/`end`,
`annotations.points[].x`, `shading[].from`/`to`, `rug.tracks[].intervals[].from`/`to`, a timeline's
`xAxisPolicy.min`/`max`, and the legacy `xAxisPolicy.markers`/`bands`.

- **`temporal`:** `YYYY-MM-DD` naming a real calendar day, or a bare `YYYY` (read as that year's
  1 January). `2024-02-29` is accepted; `2023-02-29`, `2024-02-30` and `2024-13-01` are not, and
  neither is any other spelling — `2024-1-1`, `2024/01/01`, `March 1, 2024`, a timestamp.
- **`quarterly`:** `YYYYQ1` to `YYYYQ4`. `2024Q5` and `2024q1` are rejected.

`tbl-chart validate` reports a value outside the grammar and names where it is. `renderChart` does
not validate, but it does not guess either: a malformed date makes it throw an `Error` whose message
names the value, e.g. `temporal x value: expected YYYY-MM-DD or YYYY, got "March 1, 2024"`.

---

## Minimal examples

**Single-series line:**

```yaml
chartType: line
title: "Median hours worked"
xAxisType: temporal
data: data.csv
# columns omitted → time / value, no series
```

**Stacked area with annotations:**

```yaml
chartType: area
title: "Effective tariff rate by authority"
subtitle: "Percent"
xAxisType: temporal
series_order: [Base Rate, Section 301, Section 232]
annotations:
  xAxis:
    - { x: "2025-04-02", label: "April 2 announcement" }
  bands:
    - { start: "2026-04-01", end: "2026-12-31", label: "Assumes no further changes" }
  points:
    - { x: "2025-04-11", series: Section 232, label: "Peak", connector: true, dx: -16 }
data: data.csv
```

**Scatter with callouts keyed to observations:**

```yaml
chartType: scatter
title: "Deficit reduction vs. debt trajectory"
xAxisType: numeric
columns: { x: debt_change_pp, value: deficit_reduction_pct_gdp, series: era, point_label: period }
annotations:
  points:
    - { point: "2025b", label: "{point_label}", connector: true }
    - { point: "2026a", label: "{point_label}: {value}", value_format: { suffix: "% of GDP", decimals: 1 } }
data: data.csv
```

**Timeline of spans and point events:**

```yaml
chartType: timeline
title: "Tax law milestones"
xAxisType: temporal
columns: { x: start, end: end, label: event }   # end: blank = point, "ongoing" = open-ended
data: data.csv
```

**Treemap of shares:**

```yaml
chartType: treemap
title: "Share of total annual expenditures"
xAxisType: categorical
columns: { x: category, value: amount }   # add series: <column> to group the tiles
data: data.csv
```

**Table:**

```yaml
title: "Budget score"
data: data.csv
stub: [proposal, { label: method }]   # proposal → row group, method → row label
header: [period]                       # one leaf column per period value
value: value
format:
  default: { type: currency, decimals: 1, prefix: "$" }
sticky: { firstColumn: true }
source: "The Budget Lab"
```
