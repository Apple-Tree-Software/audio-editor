import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { MAX_AUTOMATION_GAIN, addAutomationPoint, moveAutomationPoint, removeAutomationPoint, trackGain } from "../core/automation";
import { clamp, formatTime, type Timeline, type Track } from "../core/timeline";
import { useEditor } from "./context";

interface Props {
  timeline: Timeline;
  track: Track;
  zoom: number;
  /** The lane's size in pixels. */
  width: number;
  height: number;
  /** A time under the pointer, snapped as clips are (when snapping is on). */
  settle: (ms: number) => number;
  /** How far Left and Right move a point (ms), and with Shift. */
  nudge: number;
  bigNudge: number;
  /** A point to give the keyboard focus to (just added from the track's button). */
  focusIndex: number | null;
  onFocused: () => void;
  onLive: (next: Timeline) => void;
  onCommit: (before: Timeline) => void;
  onEdit: (next: Timeline) => void;
}

type Drag = { index: number; before: Timeline; x: number; y: number; moved: boolean };
const PAD = 6;

/**
 * A track's volume automation over its lane: the envelope as a line, and its points as buttons. A
 * click on the lane adds a point there; a point is dragged to move it, or moved with the arrow keys,
 * and removed with Delete, Backspace or a double-click. Every change is one undo step.
 */
export function AutomationLane({ timeline, track, zoom, width, height, settle, nudge, bigNudge, focusIndex, onFocused, onLive, onCommit, onEdit }: Props) {
  const { t } = useEditor();
  const layer = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const points = trackGain(track);
  const px = (ms: number) => (ms / 1000) * zoom;
  const yOf = (v: number) => PAD + (1 - v / MAX_AUTOMATION_GAIN) * (height - 2 * PAD);
  const valueOf = (y: number) => clamp((1 - (y - PAD) / (height - 2 * PAD)) * MAX_AUTOMATION_GAIN, 0, MAX_AUTOMATION_GAIN);
  const round = (v: number) => Math.round(v * 100) / 100;

  // focus a point after it was added or a neighbour removed (the buttons are keyed by position)
  useEffect(() => {
    if (focusIndex === null) return;
    const buttons = layer.current?.querySelectorAll<HTMLButtonElement>(".ae-automation__point");
    const target = buttons?.[Math.min(focusIndex, buttons.length - 1)];
    if (target) target.focus();
    else layer.current?.focus();
    onFocused();
  }, [focusIndex, onFocused, points.length]);

  const where = (event: { clientX: number; clientY: number }) => {
    const rect = layer.current!.getBoundingClientRect();
    return { at_ms: settle(Math.max(0, ((event.clientX - rect.left) / zoom) * 1000)), value: round(valueOf(event.clientY - rect.top)) };
  };

  function add(event: MouseEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (event.target !== event.currentTarget && !(event.target instanceof SVGElement)) return;
    const added = addAutomationPoint(timeline, track.id, where(event));
    if (added.index >= 0) onEdit(added.timeline);
  }

  function down(event: PointerEvent<HTMLButtonElement>, index: number) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { index, before: timeline, x: event.clientX, y: event.clientY, moved: false };
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || (!d.moved && Math.abs(event.clientX - d.x) < 3 && Math.abs(event.clientY - d.y) < 3)) return;
    d.moved = true;
    onLive(moveAutomationPoint(d.before, track.id, d.index, where(event)));
  }
  function up() {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) onCommit(d.before);
  }

  function key(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const p = points[index];
    if (!p) return;
    let next: Timeline | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const step = event.shiftKey ? bigNudge : nudge;
      next = moveAutomationPoint(timeline, track.id, index, { at_ms: p.at_ms + (event.key === "ArrowLeft" ? -step : step) });
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const step = event.shiftKey ? 0.25 : 0.05;
      next = moveAutomationPoint(timeline, track.id, index, { value: round(p.value + (event.key === "ArrowDown" ? -step : step)) });
    } else if (event.key === "Delete" || event.key === "Backspace") {
      next = removeAutomationPoint(timeline, track.id, index);
      focusAfterRemove.current = Math.max(0, index - 1);
    } else return;
    event.preventDefault();
    event.stopPropagation();
    if (next !== timeline) onEdit(next);
  }

  const focusAfterRemove = useRef<number | null>(null);
  useEffect(() => {
    if (focusAfterRemove.current === null) return;
    const index = focusAfterRemove.current;
    focusAfterRemove.current = null;
    const buttons = layer.current?.querySelectorAll<HTMLButtonElement>(".ae-automation__point");
    const target = buttons?.[Math.min(index, buttons.length - 1)];
    if (target) target.focus();
    else layer.current?.focus();
  }, [points.length]);

  function remove(event: MouseEvent<HTMLButtonElement>, index: number) {
    event.stopPropagation();
    event.preventDefault();
    onEdit(removeAutomationPoint(timeline, track.id, index));
  }

  const line = points.length
    ? [`0,${yOf(points[0]!.value)}`, ...points.map((p) => `${px(p.at_ms)},${yOf(p.value)}`), `${Math.max(width, px(points[points.length - 1]!.at_ms))},${yOf(points[points.length - 1]!.value)}`].join(" ")
    : `0,${yOf(1)} ${width},${yOf(1)}`;

  return (
    <div ref={layer} className="ae-automation" data-empty={points.length === 0 || undefined} role="group" tabIndex={-1} aria-label={t("automationNamed", { name: track.name })} title={t("automationHelp")}
      onClick={add} onPointerDown={(e) => e.stopPropagation()}>
      <svg className="ae-automation__line" width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <polyline points={line} />
      </svg>
      {points.map((p, i) => (
        <button
          key={i}
          type="button"
          className="ae-automation__point"
          data-index={i}
          style={{ left: px(p.at_ms), top: yOf(p.value) }}
          aria-label={t("automationPoint", { time: formatTime(p.at_ms), percent: Math.round(p.value * 100) })}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => remove(e, i)}
          onPointerDown={(e) => down(e, i)}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onKeyDown={(e) => key(e, i)}
        />
      ))}
    </div>
  );
}
