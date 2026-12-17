/**
 * Volume automation: a gain envelope per track, in timeline time. A host lowers looped music under
 * speech with it ("ducking"); a person draws it on the track's lane. Pure, so it is unit-tested
 * (tests/automation.test.ts) and shared by playback and the offline mix, which therefore match.
 *
 * The envelope is a list of points `{ at_ms, value }`, `value` a linear multiplier from 0 (silent)
 * to 2 (1 is unchanged). Between points the value moves in a straight line; before the first point
 * and after the last it holds. No points: no effect. It multiplies with the track fader, the clip
 * gain and the clip fades.
 */
import { MAX_DURATION_MS, clamp, type Timeline, type Track } from "./timeline";

export interface AutomationPoint {
  /** Where on the timeline, in milliseconds. */
  at_ms: number;
  /** A linear multiplier: 0 is silent, 1 is unchanged, at most `MAX_AUTOMATION_GAIN`. */
  value: number;
}

export interface TrackAutomation {
  /** The track's volume envelope. */
  gain?: AutomationPoint[];
}

export const MAX_AUTOMATION_GAIN = 2;
/** More points than any drawn or planned envelope needs; a stored envelope is cut to this. */
export const MAX_AUTOMATION_POINTS = 5000;

/**
 * Points made safe to use: non-numbers dropped, times rounded to whole milliseconds and kept on the
 * timeline, values kept from 0 to `MAX_AUTOMATION_GAIN`, sorted by time (points at the same time keep
 * their order, which makes a step), and at most `MAX_AUTOMATION_POINTS`.
 */
export function normaliseAutomation(points: readonly unknown[] | null | undefined): AutomationPoint[] {
  if (!Array.isArray(points)) return [];
  const out: AutomationPoint[] = [];
  for (const p of points) {
    if (!p || typeof p !== "object") continue;
    const { at_ms, value } = p as Partial<AutomationPoint>;
    if (typeof at_ms !== "number" || typeof value !== "number" || !Number.isFinite(at_ms) || !Number.isFinite(value)) continue;
    out.push({ at_ms: Math.round(clamp(at_ms, 0, MAX_DURATION_MS)), value: clamp(value, 0, MAX_AUTOMATION_GAIN) });
  }
  // a stable sort keeps two points at one time in the order given (a step)
  return out.map((p, i) => [p, i] as const).sort((a, b) => a[0].at_ms - b[0].at_ms || a[1] - b[1]).map(([p]) => p).slice(0, MAX_AUTOMATION_POINTS);
}

/** A track's automation as stored, normalised; an empty envelope is left out altogether. */
export function normaliseTrackAutomation(raw: unknown): TrackAutomation | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const gain = normaliseAutomation((raw as TrackAutomation).gain);
  return gain.length ? { gain } : undefined;
}

/** The envelope's value at a moment (ms): straight lines between points, held flat outside them, 1 with no points. */
export function gainAt(points: readonly AutomationPoint[] | null | undefined, at_ms: number): number {
  if (!points || points.length === 0) return 1;
  const first = points[0]!;
  if (at_ms < first.at_ms) return first.value;
  const last = points[points.length - 1]!;
  if (at_ms >= last.at_ms) return last.value;
  // the last point at or before `at_ms` (so a step at a time takes the later value there)
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid]!.at_ms <= at_ms) lo = mid;
    else hi = mid - 1;
  }
  const a = points[lo]!;
  const b = points[lo + 1]!;
  if (b.at_ms === a.at_ms) return b.value;
  return a.value + ((b.value - a.value) * (at_ms - a.at_ms)) / (b.at_ms - a.at_ms);
}

/** A track's volume envelope (empty when it has none). */
export function trackGain(track: Pick<Track, "automation">): AutomationPoint[] {
  return track.automation?.gain ?? [];
}

/** Change a track's envelope; the same timeline back when nothing changed (so it is no undo step). */
function withGain(timeline: Timeline, trackId: string, fn: (points: AutomationPoint[]) => AutomationPoint[]): Timeline {
  const found = timeline.tracks.find((t) => t.id === trackId);
  if (!found) return timeline;
  const before = trackGain(found);
  const after = fn(before);
  if (after === before) return timeline;
  return {
    ...timeline,
    tracks: timeline.tracks.map((t) => {
      if (t.id !== trackId) return t;
      const gain = after;
      const { automation: _drop, ...rest } = t;
      return gain.length ? { ...rest, automation: { ...t.automation, gain } } : rest;
    }),
  };
}

/** Replace a track's volume envelope (normalised; an empty list removes it). */
export function setTrackAutomation(timeline: Timeline, trackId: string, points: readonly AutomationPoint[]): Timeline {
  return withGain(timeline, trackId, () => normaliseAutomation(points));
}

/** Add a point to a track's envelope; returns the timeline and the new point's index. */
export function addAutomationPoint(timeline: Timeline, trackId: string, point: AutomationPoint): { timeline: Timeline; index: number } {
  const clean = normaliseAutomation([point])[0];
  const t = timeline.tracks.find((tr) => tr.id === trackId);
  if (!clean || !t) return { timeline, index: -1 };
  const points = trackGain(t);
  if (points.length >= MAX_AUTOMATION_POINTS) return { timeline, index: -1 };
  // after any point at the same time, so a click on a step adds after it
  let index = points.findIndex((p) => p.at_ms > clean.at_ms);
  if (index === -1) index = points.length;
  return { timeline: withGain(timeline, trackId, (ps) => [...ps.slice(0, index), clean, ...ps.slice(index)]), index };
}

/**
 * Move a point of a track's envelope. It stays between its neighbours (so its index never
 * changes while it is dragged) and on the timeline; its value stays from 0 to the maximum.
 */
export function moveAutomationPoint(timeline: Timeline, trackId: string, index: number, to: Partial<AutomationPoint>): Timeline {
  return withGain(timeline, trackId, (ps) => {
    const p = ps[index];
    if (!p) return ps;
    const lo = ps[index - 1]?.at_ms ?? 0;
    const hi = ps[index + 1]?.at_ms ?? MAX_DURATION_MS;
    const at = to.at_ms !== undefined && Number.isFinite(to.at_ms) ? Math.round(clamp(to.at_ms, lo, hi)) : p.at_ms;
    const value = to.value !== undefined && Number.isFinite(to.value) ? clamp(to.value, 0, MAX_AUTOMATION_GAIN) : p.value;
    if (at === p.at_ms && value === p.value) return ps;
    return ps.map((q, i) => (i === index ? { at_ms: at, value } : q));
  });
}

/** Remove a point of a track's envelope (the last one removed takes the envelope away). */
export function removeAutomationPoint(timeline: Timeline, trackId: string, index: number): Timeline {
  return withGain(timeline, trackId, (ps) => (index >= 0 && index < ps.length ? ps.filter((_, i) => i !== index) : ps));
}

/** A stretch of the timeline, in milliseconds (for example where someone speaks). */
export interface TimeSpan {
  start_ms: number;
  end_ms: number;
}

export interface DuckOptions {
  /** The value under the spans, 0 to 2 (for example 0.25). */
  level: number;
  /** How long the volume takes to go down (and, without `releaseMs`, back up). Default 250. */
  rampMs?: number;
  /** How long the volume takes to come back up. Default `rampMs`. */
  releaseMs?: number;
  /**
   * Where the ramps go. `"outside"` (default): the volume is already down when a span starts and
   * starts coming up when it ends. `"centre"`: each ramp is centred on the span's edge.
   */
  align?: "outside" | "centre";
  /** The timeline's length: spans are cut to it, and nothing is placed after it. */
  lengthMs?: number;
}

/**
 * An envelope that lowers a track to `level` under each span and brings it back to 1 between them.
 * Spans are sorted and joined where they overlap or where the volume would not have time to come
 * all the way back up between them. A span reaching the start begins lowered; one reaching the end
 * stays lowered. Spans that are empty (or wholly after `lengthMs`) are ignored.
 */
export function duckEnvelope(spans: readonly TimeSpan[], options: DuckOptions): AutomationPoint[] {
  const level = clamp(Number.isFinite(options.level) ? options.level : 1, 0, MAX_AUTOMATION_GAIN);
  const down = Math.max(0, options.rampMs ?? 250);
  const up = Math.max(0, options.releaseMs ?? down);
  const centre = options.align === "centre";
  const length = options.lengthMs !== undefined && Number.isFinite(options.lengthMs) ? Math.max(0, options.lengthMs) : MAX_DURATION_MS;
  const clean = spans
    .filter((s) => Number.isFinite(s.start_ms) && Number.isFinite(s.end_ms))
    .map((s) => ({ start: clamp(s.start_ms, 0, length), end: clamp(s.end_ms, 0, length) }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);
  // each span as the stretch of change: [down starts, down done, up starts, up done]
  type Dip = { a: number; b: number; c: number; d: number };
  const dips: Dip[] = [];
  for (const s of clean) {
    const dip: Dip = centre
      ? { a: s.start - down / 2, b: s.start + down / 2, c: s.end - up / 2, d: s.end + up / 2 }
      : { a: s.start - down, b: s.start, c: s.end, d: s.end + up };
    const last = dips[dips.length - 1];
    if (last && dip.a <= last.d) {
      // no time to come back up: stay down across both
      last.c = Math.max(last.c, dip.c);
      last.d = Math.max(last.d, dip.d);
    } else dips.push(dip);
  }
  const out: AutomationPoint[] = [];
  for (const dip of dips) {
    // a ramp that would cross the other one meets it halfway
    if (dip.c < dip.b) dip.b = dip.c = (dip.b + dip.c) / 2;
    if (dip.a <= 0) out.push({ at_ms: 0, value: level });
    else out.push({ at_ms: dip.a, value: 1 }, { at_ms: dip.b, value: level });
    if (dip.d >= length) {
      if (dip.c < length) out.push({ at_ms: dip.c, value: level });
    } else out.push({ at_ms: Math.max(0, dip.c), value: level }, { at_ms: dip.d, value: 1 });
  }
  return normaliseAutomation(out);
}

/**
 * Schedule an envelope on a Web Audio parameter (a gain), from timeline time `fromMs`, which plays at
 * context time `startAt`; `atOf` turns timeline time into context time. Anything already scheduled
 * on the parameter from `startAt` on is replaced. `scale` multiplies every value.
 */
export function scheduleAutomation(param: AudioParam, points: readonly AutomationPoint[], fromMs: number, startAt: number, atOf: (ms: number) => number, scale = 1): void {
  param.cancelScheduledValues(startAt);
  param.setValueAtTime(gainAt(points, fromMs) * scale, startAt);
  for (const p of points) {
    if (p.at_ms <= fromMs) continue;
    param.linearRampToValueAtTime(p.value * scale, atOf(p.at_ms));
  }
}
