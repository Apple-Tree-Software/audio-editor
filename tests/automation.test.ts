import { describe, expect, it } from "vitest";
import {
  MAX_AUTOMATION_GAIN, MAX_AUTOMATION_POINTS, addAutomationPoint, duckEnvelope, gainAt, moveAutomationPoint, normaliseAutomation, removeAutomationPoint, scheduleAutomation, setTrackAutomation, trackGain,
  type AutomationPoint,
} from "../src/core/automation";
import { emptyTimeline, normaliseTimeline, type Timeline } from "../src/core/timeline";

const pts = (...pairs: [number, number][]): AutomationPoint[] => pairs.map(([at_ms, value]) => ({ at_ms, value }));

describe("gainAt", () => {
  it("is 1 with no points", () => {
    expect(gainAt([], 500)).toBe(1);
    expect(gainAt(undefined, 500)).toBe(1);
  });
  it("holds flat before the first and after the last point", () => {
    const p = pts([1000, 0.5], [2000, 0.2]);
    expect(gainAt(p, 0)).toBe(0.5);
    expect(gainAt(p, 999)).toBe(0.5);
    expect(gainAt(p, 2000)).toBe(0.2);
    expect(gainAt(p, 99_999)).toBe(0.2);
  });
  it("interpolates linearly between points", () => {
    const p = pts([0, 1], [1000, 0], [3000, 2]);
    expect(gainAt(p, 250)).toBeCloseTo(0.75);
    expect(gainAt(p, 1000)).toBe(0);
    expect(gainAt(p, 2000)).toBeCloseTo(1);
    expect(gainAt(p, 2500)).toBeCloseTo(1.5);
  });
  it("takes the later value at a step (two points at one time)", () => {
    const p = pts([0, 1], [1000, 1], [1000, 0.25], [2000, 0.25]);
    expect(gainAt(p, 999)).toBeCloseTo(1);
    expect(gainAt(p, 1000)).toBe(0.25);
    expect(gainAt(p, 1500)).toBe(0.25);
  });
  it("is a single value with one point", () => {
    expect(gainAt(pts([400, 0.3]), 0)).toBe(0.3);
    expect(gainAt(pts([400, 0.3]), 1000)).toBe(0.3);
  });
});

describe("normaliseAutomation", () => {
  it("sorts, clamps, rounds and drops what is not a number", () => {
    const raw = [
      { at_ms: 2000, value: 3 },
      { at_ms: -50, value: -1 },
      { at_ms: Number.NaN, value: 1 },
      { at_ms: 500.6, value: Number.POSITIVE_INFINITY },
      { at_ms: 700.4, value: 0.5 },
      null,
      "x",
      { at_ms: "10", value: 1 },
    ];
    expect(normaliseAutomation(raw)).toEqual(pts([0, 0], [700, 0.5], [2000, MAX_AUTOMATION_GAIN]));
  });
  it("keeps points at the same time in the order given", () => {
    expect(normaliseAutomation(pts([1000, 0.2], [0, 1], [1000, 0.8]))).toEqual(pts([0, 1], [1000, 0.2], [1000, 0.8]));
  });
  it("caps the number of points", () => {
    const many = Array.from({ length: MAX_AUTOMATION_POINTS + 10 }, (_, i) => ({ at_ms: i, value: 1 }));
    expect(normaliseAutomation(many)).toHaveLength(MAX_AUTOMATION_POINTS);
  });
  it("is applied when a project is loaded, and an empty envelope is left out", () => {
    const tl = normaliseTimeline({
      assets: [],
      tracks: [
        { id: "t1", kind: "audio", name: "Music", clips: [], automation: { gain: [{ at_ms: 3000, value: 0.2 }, { at_ms: 1000, value: 9 }] } },
        { id: "t2", kind: "audio", name: "Voice", clips: [], automation: { gain: [] } },
        { id: "t3", kind: "audio", name: "Bad", clips: [], automation: "nonsense" as never },
      ] as never,
    });
    expect(tl.tracks[0]!.automation).toEqual({ gain: pts([1000, 2], [3000, 0.2]) });
    expect("automation" in tl.tracks[1]!).toBe(false);
    expect("automation" in tl.tracks[2]!).toBe(false);
  });
});

describe("editing a track's envelope", () => {
  const base = (): { tl: Timeline; id: string } => { const tl = emptyTimeline(); return { tl, id: tl.tracks[0]!.id }; };

  it("adds points in time order and reports where", () => {
    const { tl, id } = base();
    let r = addAutomationPoint(tl, id, { at_ms: 2000, value: 0.5 });
    expect(r.index).toBe(0);
    r = addAutomationPoint(r.timeline, id, { at_ms: 1000, value: 1 });
    expect(r.index).toBe(0);
    r = addAutomationPoint(r.timeline, id, { at_ms: 3000, value: 5 });
    expect(r.index).toBe(2);
    expect(trackGain(r.timeline.tracks[0]!)).toEqual(pts([1000, 1], [2000, 0.5], [3000, 2]));
    expect(tl.tracks[0]!.automation).toBeUndefined(); // the original is untouched
  });

  it("moves a point only between its neighbours, and keeps the value in range", () => {
    const { tl, id } = base();
    const withPoints = setTrackAutomation(tl, id, pts([1000, 1], [2000, 0.5], [3000, 1]));
    let next = moveAutomationPoint(withPoints, id, 1, { at_ms: 5000, value: -1 });
    expect(trackGain(next.tracks[0]!)[1]).toEqual({ at_ms: 3000, value: 0 });
    next = moveAutomationPoint(withPoints, id, 1, { at_ms: 10 });
    expect(trackGain(next.tracks[0]!)[1]).toEqual({ at_ms: 1000, value: 0.5 });
    next = moveAutomationPoint(withPoints, id, 0, { at_ms: -400 });
    expect(trackGain(next.tracks[0]!)[0]!.at_ms).toBe(0);
    expect(moveAutomationPoint(withPoints, id, 1, { at_ms: 2000, value: 0.5 })).toBe(withPoints); // no change, no undo step
  });

  it("removes points, and the last one takes the envelope away", () => {
    const { tl, id } = base();
    let next = setTrackAutomation(tl, id, pts([0, 1], [1000, 0.2]));
    next = removeAutomationPoint(next, id, 0);
    expect(trackGain(next.tracks[0]!)).toEqual(pts([1000, 0.2]));
    next = removeAutomationPoint(next, id, 0);
    expect("automation" in next.tracks[0]!).toBe(false);
    expect(removeAutomationPoint(next, id, 3)).toBe(next);
  });

  it("setTrackAutomation normalises", () => {
    const { tl, id } = base();
    const next = setTrackAutomation(tl, id, pts([500, 4], [100, 0.5]));
    expect(trackGain(next.tracks[0]!)).toEqual(pts([100, 0.5], [500, 2]));
    expect("automation" in setTrackAutomation(next, id, []).tracks[0]!).toBe(false);
  });
});

describe("duckEnvelope", () => {
  it("lowers the volume under each span with ramps outside it", () => {
    const env = duckEnvelope([{ start_ms: 2000, end_ms: 4000 }], { level: 0.25, rampMs: 300 });
    expect(env).toEqual(pts([1700, 1], [2000, 0.25], [4000, 0.25], [4300, 1]));
    expect(gainAt(env, 1000)).toBe(1);
    expect(gainAt(env, 3000)).toBe(0.25);
    expect(gainAt(env, 9000)).toBe(1);
  });
  it("centres the ramps on the edges when asked", () => {
    expect(duckEnvelope([{ start_ms: 2000, end_ms: 4000 }], { level: 0.5, rampMs: 400, align: "centre" })).toEqual(pts([1800, 1], [2200, 0.5], [3800, 0.5], [4200, 1]));
  });
  it("joins spans that are too close to come back up between, and sorts them", () => {
    const env = duckEnvelope([{ start_ms: 5000, end_ms: 6000 }, { start_ms: 1000, end_ms: 2000 }, { start_ms: 2300, end_ms: 3000 }], { level: 0.2, rampMs: 250 });
    expect(env).toEqual(pts([750, 1], [1000, 0.2], [3000, 0.2], [3250, 1], [4750, 1], [5000, 0.2], [6000, 0.2], [6250, 1]));
  });
  it("starts lowered at the very start and stays lowered at the end", () => {
    const env = duckEnvelope([{ start_ms: 0, end_ms: 1000 }, { start_ms: 8000, end_ms: 12_000 }], { level: 0.3, rampMs: 200, lengthMs: 10_000 });
    expect(env).toEqual(pts([0, 0.3], [1000, 0.3], [1200, 1], [7800, 1], [8000, 0.3]));
    expect(gainAt(env, 11_000)).toBe(0.3);
  });
  it("uses a separate release, ignores empty spans and spans after the end", () => {
    const env = duckEnvelope([{ start_ms: 1000, end_ms: 1000 }, { start_ms: 2000, end_ms: 3000 }, { start_ms: 20_000, end_ms: 21_000 }], { level: 0, rampMs: 100, releaseMs: 500, lengthMs: 10_000 });
    expect(env).toEqual(pts([1900, 1], [2000, 0], [3000, 0], [3500, 1]));
    expect(duckEnvelope([], { level: 0.2 })).toEqual([]);
  });
  it("never goes below the level or above 1, and is smooth (no jumps)", () => {
    const env = duckEnvelope([{ start_ms: 1000, end_ms: 1100 }, { start_ms: 1500, end_ms: 4000 }, { start_ms: 7000, end_ms: 7050 }], { level: 0.35, rampMs: 400, align: "centre" });
    for (let at = 0; at < 9000; at += 5) {
      const v = gainAt(env, at);
      expect(v).toBeGreaterThanOrEqual(0.35 - 1e-9);
      expect(v).toBeLessThanOrEqual(1 + 1e-9);
      expect(Math.abs(gainAt(env, at + 5) - v)).toBeLessThan(0.05);
    }
  });
});

/** A stand-in AudioParam that records events and evaluates them the way Web Audio does. */
class FakeParam {
  events: { type: "set" | "ramp"; value: number; time: number }[] = [];
  cancelled: number[] = [];
  setValueAtTime(value: number, time: number) { this.events.push({ type: "set", value, time }); return this; }
  linearRampToValueAtTime(value: number, time: number) { this.events.push({ type: "ramp", value, time }); return this; }
  cancelScheduledValues(time: number) { this.cancelled.push(time); this.events = this.events.filter((e) => e.time < time); return this; }
  valueAt(time: number): number {
    let value = 1;
    let prev: { value: number; time: number } | null = null;
    for (const e of this.events) {
      if (e.time > time) {
        if (e.type === "ramp" && prev) return prev.value + ((e.value - prev.value) * (time - prev.time)) / (e.time - prev.time);
        return value;
      }
      value = e.value;
      prev = e;
    }
    return value;
  }
}

describe("scheduleAutomation (what playback and the mix do)", () => {
  const env = pts([1000, 1], [2000, 0.2], [2000, 0.6], [4000, 0.6], [5000, 1.5]);

  it("matches gainAt from the start", () => {
    const param = new FakeParam();
    const startAt = 10;
    scheduleAutomation(param as unknown as AudioParam, env, 0, startAt, (ms) => startAt + ms / 1000);
    for (let ms = 0; ms <= 6000; ms += 37) expect(param.valueAt(startAt + ms / 1000)).toBeCloseTo(gainAt(env, ms), 6);
  });

  it("matches gainAt from the middle of a ramp (a seek, or an edit while playing)", () => {
    const param = new FakeParam();
    const fromMs = 4300;
    const startAt = 2;
    scheduleAutomation(param as unknown as AudioParam, env, fromMs, startAt, (ms) => startAt + (ms - fromMs) / 1000);
    expect(param.cancelled).toEqual([startAt]);
    expect(param.events[0]).toEqual({ type: "set", value: gainAt(env, fromMs), time: startAt });
    for (let ms = fromMs; ms <= 6000; ms += 23) expect(param.valueAt(startAt + (ms - fromMs) / 1000)).toBeCloseTo(gainAt(env, ms), 6);
  });

  it("sets 1 and nothing else with no points, and can scale", () => {
    const param = new FakeParam();
    scheduleAutomation(param as unknown as AudioParam, [], 0, 0, (ms) => ms / 1000);
    expect(param.events).toEqual([{ type: "set", value: 1, time: 0 }]);
    const scaled = new FakeParam();
    scheduleAutomation(scaled as unknown as AudioParam, pts([0, 0.5]), 0, 0, (ms) => ms / 1000, 2);
    expect(scaled.valueAt(5)).toBe(1);
  });
});
