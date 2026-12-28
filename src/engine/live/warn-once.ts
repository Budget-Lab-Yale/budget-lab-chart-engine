/** The console warnings of one mounted figure: each text once, however often a resize or a control redraws it. */
export function createWarnOnce(): (warnings: string[]) => void {
  const said = new Set<string>();
  return (warnings) => {
    for (const w of warnings) {
      if (said.has(w)) continue;
      said.add(w);
      console.warn(w);
    }
  };
}
