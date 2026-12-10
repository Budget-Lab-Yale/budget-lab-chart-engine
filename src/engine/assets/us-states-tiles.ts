// Tile-grid places for the statemap's "tiles" layout: 12 columns by 8 rows, row 0 at top, col 0 at
// left, keyed by state abbreviation. Copied from the IRS Data Book's STATE_GRID
// (irs-databook interactive/code/figure_tool/site_map.R), so the engine draws the grid that site
// already publishes.

export const STATE_TILES: Readonly<Record<string, { row: number; col: number }>> = Object.freeze({
  AK: { row: 0, col: 0 }, ME: { row: 0, col: 11 },
  VT: { row: 1, col: 10 }, NH: { row: 1, col: 11 },
  WA: { row: 2, col: 1 }, ID: { row: 2, col: 2 }, MT: { row: 2, col: 3 }, ND: { row: 2, col: 4 },
  MN: { row: 2, col: 5 }, IL: { row: 2, col: 6 }, WI: { row: 2, col: 7 }, MI: { row: 2, col: 8 },
  NY: { row: 2, col: 9 }, RI: { row: 2, col: 10 }, MA: { row: 2, col: 11 },
  OR: { row: 3, col: 1 }, NV: { row: 3, col: 2 }, WY: { row: 3, col: 3 }, SD: { row: 3, col: 4 },
  IA: { row: 3, col: 5 }, IN: { row: 3, col: 6 }, OH: { row: 3, col: 7 }, PA: { row: 3, col: 8 },
  NJ: { row: 3, col: 9 }, CT: { row: 3, col: 10 },
  CA: { row: 4, col: 1 }, UT: { row: 4, col: 2 }, CO: { row: 4, col: 3 }, NE: { row: 4, col: 4 },
  MO: { row: 4, col: 5 }, KY: { row: 4, col: 6 }, WV: { row: 4, col: 7 }, VA: { row: 4, col: 8 },
  MD: { row: 4, col: 9 }, DE: { row: 4, col: 10 },
  AZ: { row: 5, col: 2 }, NM: { row: 5, col: 3 }, KS: { row: 5, col: 4 }, AR: { row: 5, col: 5 },
  TN: { row: 5, col: 6 }, NC: { row: 5, col: 7 }, SC: { row: 5, col: 8 }, DC: { row: 5, col: 9 },
  OK: { row: 6, col: 4 }, LA: { row: 6, col: 5 }, MS: { row: 6, col: 6 }, AL: { row: 6, col: 7 },
  GA: { row: 6, col: 8 },
  HI: { row: 7, col: 0 }, TX: { row: 7, col: 4 }, FL: { row: 7, col: 9 },
});
