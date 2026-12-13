/** Split-view scrolling (plan 5.2): matching points on both sides — the top of a source line and the
 *  top of the preview block rendered from it — and straight lines between them. */
export type Anchor = { source: number; preview: number };
export type Side = keyof Anchor;

/** The usable anchors: both tops first, then points that go down on both sides (a block whose two
 *  positions disagree with the order is skipped), then both ends of the scroll range. */
export function anchorsBetween(points: Anchor[], sourceEnd: number, previewEnd: number): Anchor[] {
  const anchors: Anchor[] = [{ source: 0, preview: 0 }];
  for (const point of [...points].sort((a, b) => a.source - b.source || a.preview - b.preview)) {
    const last = anchors[anchors.length - 1];
    if (point.source <= last.source || point.preview <= last.preview) continue;
    if (point.source >= sourceEnd || point.preview >= previewEnd) continue;
    anchors.push(point);
  }
  anchors.push({ source: Math.max(0, sourceEnd), preview: Math.max(0, previewEnd) });
  return anchors;
}

/** Where the other side should be when `from` is scrolled to `value`. */
export function mapScroll(anchors: Anchor[], value: number, from: Side): number {
  const to: Side = from === "source" ? "preview" : "source";
  if (!anchors.length) return 0;
  if (value <= anchors[0][from]) return anchors[0][to];
  for (let index = 1; index < anchors.length; index++) {
    const start = anchors[index - 1], end = anchors[index];
    if (value > end[from]) continue;
    const span = end[from] - start[from];
    return span > 0 ? start[to] + (value - start[from]) / span * (end[to] - start[to]) : end[to];
  }
  return anchors[anchors.length - 1][to];
}
