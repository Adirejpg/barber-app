/**
 * Pure slot computation — no I/O, so it is easy to test exhaustively.
 * All values are epoch milliseconds.
 */

export interface Interval {
  start: number;
  end: number;
}

const MIN = 60_000;

/** Merges overlapping/adjacent intervals. */
export function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = [...list].filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

/** `block` minus every interval in `busy`. */
export function subtractIntervals(block: Interval, busy: Interval[]): Interval[] {
  let free: Interval[] = [{ ...block }];
  for (const b of mergeIntervals(busy)) {
    const next: Interval[] = [];
    for (const f of free) {
      if (b.end <= f.start || b.start >= f.end) {
        next.push(f);
        continue;
      }
      if (b.start > f.start) next.push({ start: f.start, end: b.start });
      if (b.end < f.end) next.push({ start: b.end, end: f.end });
    }
    free = next;
  }
  return free;
}

export interface SlotInput {
  /** Working blocks for the day (absolute times). */
  workBlocks: Interval[];
  /** Appointments and time off. */
  busy: Interval[];
  durationMin: number;
  stepMin: number;
  /** No slot may start before this instant (now + minimum notice). */
  earliest: number;
}

/**
 * Candidate start times for one staff member on one day.
 *
 * Slots sit on a grid of `stepMin` measured from the start of each working
 * block. In addition, a slot is offered right when a free gap opens (e.g. as
 * a 20-minute service ends at 10:20), so the barber isn't left with dead gaps.
 */
export function computeSlots({ workBlocks, busy, durationMin, stepMin, earliest }: SlotInput): number[] {
  const dur = durationMin * MIN;
  const step = stepMin * MIN;
  const starts = new Set<number>();

  for (const block of mergeIntervals(workBlocks)) {
    for (const seg of subtractIntervals(block, busy)) {
      if (seg.start >= earliest && seg.start + dur <= seg.end) starts.add(seg.start);

      const from = Math.max(seg.start, earliest);
      // First grid point (relative to block start) at or after `from`.
      let t = block.start + Math.ceil((from - block.start) / step) * step;
      for (; t + dur <= seg.end; t += step) starts.add(t);
    }
  }
  return [...starts].sort((a, b) => a - b);
}
