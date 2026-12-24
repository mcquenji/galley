import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cx } from "../ui/controls";
import { type Canvas, type Change, distance, type Gesture, type Tool } from "./kind";
import { type Drawing, flatten, pathData, type XY } from "./probe";

interface View {
  /** Where the figure's origin is on the screen, in pixels. */
  x: number;
  y: number;
  /** Pixels per point. */
  k: number;
}
const MIN = 0.3;
const MAX = 12;
const clampZoom = (k: number) => Math.min(MAX, Math.max(MIN, k));

type Action =
  | { type: "pan"; from: XY; view: View }
  | { type: "move"; items: number[]; from: XY }
  | { type: "handle"; item: number; handle: string }
  | { type: "place" }
  | { type: "frame"; from: XY };

export interface StageProps {
  drawing: Drawing | null;
  canvas: Canvas | null;
  selected: number[];
  onSelect: (items: number[]) => void;
  tool: Tool | null;
  /** The tool did its work, or was put away. */
  onToolDone: () => void;
  onChange: (change: Change) => void;
  onOpen: (i: number) => void;
  /** A right click, after what is there was selected. */
  onMenu?: (e: ReactMouseEvent) => void;
  usual: string | null;
  /** Names for people who cannot see the canvas. */
  nameOf: (i: number) => string;
  busy: boolean;
  /** Shows all of every new picture, until someone zooms or moves it. */
  follow?: boolean;
}

export function Stage(props: StageProps) {
  const { drawing, canvas, selected, tool, busy } = props;
  const host = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [sketch, setSketch] = useState<Gesture | null>(null);
  /** Stays until Typst has drawn what the gesture did. */
  const [waiting, setWaiting] = useState<Gesture | null>(null);
  const [places, setPlaces] = useState<XY[]>([]);
  const [frame, setFrame] = useState<[XY, XY] | null>(null);
  const [holding, setHolding] = useState(false);
  const action = useRef<Action | null>(null);
  const pointers = useRef(new Map<number, XY>());
  const pinch = useRef<{ size: number; view: View; middle: XY } | null>(null);
  const start = useRef<{ at: XY; moved: boolean; touch: boolean } | null>(null);
  const trail = useRef<XY[]>([]);
  const pin = useRef<XY | null>(null);
  const moved = useRef(false);
  const live = useRef(props);
  live.current = props;

  const unit = drawing?.geometry?.unit ?? 28.35;
  const toScreen = useCallback(
    (p: XY): XY => (view ? [view.x + view.k * unit * p[0], view.y - view.k * unit * p[1]] : [0, 0]),
    [view, unit],
  );
  const toWorld = (s: XY): XY =>
    view ? [(s[0] - view.x) / (view.k * unit), (view.y - s[1]) / (view.k * unit)] : [0, 0];
  const local = (e: { clientX: number; clientY: number }): XY => {
    const r = host.current?.getBoundingClientRect();
    return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)];
  };

  // ── The view ───────────────────────────────────────────────────────────

  const showAll = useCallback(() => {
    const el = host.current;
    if (!el || !drawing) return;
    moved.current = false;
    const { clientWidth: w, clientHeight: h } = el;
    const k = clampZoom(
      Math.min((w - 40) / drawing.width, (h - 60) / drawing.height, w < 640 ? 1.7 : 2.2),
    );
    setView({
      k,
      x: (w - drawing.width * k) / 2 + drawing.origin[0] * k,
      y: (h - drawing.height * k) / 2 + drawing.origin[1] * k,
    });
  }, [drawing]);
  const zoom = useCallback((by: number, around?: XY) => {
    moved.current = true;
    setView((v) => {
      const el = host.current;
      if (!v || !el) return v;
      const [cx0, cy0] = around ?? [el.clientWidth / 2, el.clientHeight / 2];
      const k = clampZoom(v.k * by);
      const f = k / v.k;
      return { k, x: cx0 - (cx0 - v.x) * f, y: cy0 - (cy0 - v.y) * f };
    });
  }, []);

  // A new row or a wider box shifts everything else. What was just touched stays put.
  const before = useRef<{ drawing: Drawing; canvas: Canvas | null } | null>(null);
  useLayoutEffect(() => {
    if (!drawing) return;
    const old = before.current;
    if (old?.drawing === drawing) return;
    before.current = { drawing, canvas };
    setWaiting(null);
    if (!view || (props.follow && !moved.current)) return showAll();
    if (!old?.canvas?.cell || !canvas?.world) return;
    const el = host.current;
    const middle: XY = [(el?.clientWidth ?? 0) / 2, (el?.clientHeight ?? 0) / 2];
    const p = pin.current ?? toWorld(middle);
    pin.current = null;
    const next = canvas.world(old.canvas.cell(p));
    setView({
      ...view,
      x: view.x - (next[0] - p[0]) * view.k * unit,
      y: view.y + (next[1] - p[1]) * view.k * unit,
    });
  });
  useEffect(() => {
    if (before.current && canvas) before.current = { ...before.current, canvas };
  }, [canvas]);

  useEffect(() => {
    const el = host.current;
    if (!el || !props.follow) return;
    const o = new ResizeObserver(() => !moved.current && showAll());
    o.observe(el);
    return () => o.disconnect();
  }, [props.follow, showAll]);

  // A panel that opens over the lower part must not hide what it is about.
  const touched = selected[0];
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the selection or the size changes
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const show = () => {
      const { canvas, drawing, selected } = live.current;
      const b = canvas?.geometry.items[selected[0] ?? -1]?.box;
      if (!b || !drawing) return;
      const unit = drawing.geometry?.unit ?? 1;
      setView((v) => {
        if (!v) return v;
        const y = v.y - ((b[0][1] + b[1][1]) / 2) * v.k * unit;
        const over = y - (el.clientHeight - 95);
        return over > 0 ? { ...v, y: v.y - over } : v;
      });
    };
    const o = new ResizeObserver(show);
    o.observe(el);
    return () => o.disconnect();
  }, [touched]);

  // The page must not scroll or zoom instead, which React's own listener cannot prevent.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025)), [
          e.clientX - r.left,
          e.clientY - r.top,
        ]);
      } else {
        const f = e.deltaMode ? 20 : 1;
        moved.current = true;
        const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
        setView((v) => v && { ...v, x: v.x - dx * f, y: v.y - dy * f });
      }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoom]);

  // ── What is where ──────────────────────────────────────────────────────

  const shapes = useMemo(() => {
    const items = canvas?.geometry.items ?? {};
    return Object.entries(items)
      .map(([i, p]) => ({
        i: Number(i),
        box: p.box,
        lines: p.paths.map((path) => ({ closed: path[1], points: flatten(path) })),
      }))
      .filter((s) => s.box && canvas?.selectable(s.i))
      .reverse();
  }, [canvas]);
  const itemAt = (p: XY, touch: boolean, only?: (i: number) => boolean) => {
    if (!view) return null;
    const reach = (touch ? 14 : 7) / (view.k * unit);
    const near = shapes.filter(
      ({ i, box }) =>
        box &&
        (!only || only(i)) &&
        p[0] > box[0][0] - reach &&
        p[0] < box[1][0] + reach &&
        p[1] > box[0][1] - reach &&
        p[1] < box[1][1] + reach,
    );
    // Right on a line counts more than somewhere inside a large shape.
    let best: { i: number; d: number } | null = null;
    for (const s of near)
      for (const l of s.lines) {
        const d = toLine(p, l.points);
        if (d < reach && (!best || d < best.d - reach / 4)) best = { i: s.i, d };
      }
    let inside: { i: number; size: number } | null = null;
    for (const s of near)
      for (const l of s.lines) {
        if (!l.closed || !contains(l.points, p)) continue;
        const [[x0, y0], [x1, y1]] = s.box ?? [
          [0, 0],
          [0, 0],
        ];
        const size = (x1 - x0) * (y1 - y0);
        if (!inside || size < inside.size) inside = { i: s.i, size };
      }
    if (best && inside && best.i !== inside.i) return best.d < reach / 2 ? best.i : inside.i;
    return best?.i ?? inside?.i ?? null;
  };
  const connectable = (p: XY, touch: boolean) =>
    itemAt(p, touch, (i) => canvas?.connects?.(i) ?? false);

  const only = selected.length === 1 ? (selected[0] ?? null) : null;
  const handles = useMemo(
    () => (canvas && only !== null && !tool ? canvas.handles(only) : []),
    [canvas, only, tool],
  );
  const handleAt = (s: XY, touch: boolean) => {
    const reach = touch ? 22 : 11;
    return handles
      .filter((h) => h.look !== "fixed")
      .map((h) => ({ h, d: distance(toScreen(h.at), s) }))
      .filter((x) => x.d < reach)
      .sort((a, b) => a.d - b.d)[0]?.h;
  };

  // ── Gestures ───────────────────────────────────────────────────────────

  const commit = (g: Gesture | null, at?: XY) => {
    setSketch(null);
    if (!g?.change) return;
    pin.current = at ?? null;
    setWaiting(g);
    live.current.onChange(g.change);
  };
  const placing = (list: XY[], free: boolean, touch: boolean) =>
    tool && canvas
      ? canvas.place(
          tool.id,
          list,
          free,
          list.map((p) => connectable(p, touch)),
        )
      : null;
  const putAway = useCallback(() => {
    setPlaces([]);
    setSketch(null);
    live.current.onToolDone();
  }, []);
  const add = (p: XY, free: boolean, touch: boolean) => {
    if (!tool || !canvas) return;
    if (tool.places === "trail") return;
    // Kept as they were aimed at, whether that was on the grid or not.
    const list = [...places, tool.places === "many" ? canvas.snap(p, free) : p];
    if (tool.places === "many" || list.length < tool.places) {
      setPlaces(list);
      setSketch(placing(list, free, touch));
      return;
    }
    const g = placing(list, free, touch);
    // Nothing would come of it, as with a line that ends where it starts.
    if (!g?.change) return;
    commit(g, p);
    putAway();
  };
  const finishMany = useCallback(() => {
    const { tool, canvas } = live.current;
    if (!tool || !canvas) return;
    const g = canvas.place(
      tool.id,
      places,
      true,
      places.map(() => null),
    );
    if (g.change) {
      setWaiting(g);
      live.current.onChange(g.change);
    }
    putAway();
  }, [places, putAway]);
  // Another tool begins from scratch.
  // biome-ignore lint/correctness/useExhaustiveDependencies: that is what this is for
  useEffect(() => {
    setPlaces([]);
    setSketch(null);
  }, [tool?.id]);

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button > 1 || !view) return;
    const s = local(e);
    const touch = e.pointerType !== "mouse";
    host.current?.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, s);
    if (pointers.current.size === 2) {
      moved.current = true;
      const [a = s, b = s] = [...pointers.current.values()];
      pinch.current = { size: distance(a, b), view, middle: mid(a, b) };
      action.current = null;
      setSketch(null);
      setFrame(null);
      return;
    }
    if (pointers.current.size > 1) return;
    start.current = { at: s, moved: false, touch };
    const p = toWorld(s);
    if (e.button === 1) action.current = { type: "pan", from: s, view };
    else if (tool) {
      action.current = { type: "place" };
      trail.current = [p];
      if (tool.places !== "trail") setSketch(placing([...places, p], e.altKey, touch));
    } else {
      const h = handleAt(s, touch);
      const i = h ? null : itemAt(p, touch);
      if (h && only !== null) action.current = { type: "handle", item: only, handle: h.id };
      else if (i === null)
        action.current = e.shiftKey ? { type: "frame", from: s } : { type: "pan", from: s, view };
      else {
        const known = selected.includes(i);
        if (e.shiftKey) props.onSelect(known ? selected.filter((x) => x !== i) : [...selected, i]);
        else if (!known && !touch) props.onSelect([i]);
        // With a finger, only what is selected can be moved. Anything else is scrolled past.
        action.current =
          touch && !known
            ? { type: "pan", from: s, view }
            : { type: "move", items: known ? selected : [i], from: p };
      }
    }
    setHolding(true);
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!view) return;
    const s = local(e);
    const touch = e.pointerType !== "mouse";
    const p = toWorld(s);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, s);
    if (pinch.current && pointers.current.size >= 2) {
      const [a = s, b = s] = [...pointers.current.values()];
      const { size, view: v, middle } = pinch.current;
      const k = clampZoom((v.k * distance(a, b)) / Math.max(20, size));
      const m = mid(a, b);
      const f = k / v.k;
      setView({ k, x: m[0] - (middle[0] - v.x) * f, y: m[1] - (middle[1] - v.y) * f });
      return;
    }
    const a = action.current;
    if (!a) {
      if (touch) return;
      if (tool) setSketch(placing([...places, p], e.altKey, touch));
      else setHover(handleAt(s, touch) ? null : itemAt(p, touch));
      return;
    }
    if (start.current && !start.current.moved) {
      if (distance(start.current.at, s) < (touch ? 8 : 4)) return;
      start.current.moved = true;
    }
    if (a.type === "pan") {
      moved.current = true;
      setView({ ...a.view, x: a.view.x + s[0] - a.from[0], y: a.view.y + s[1] - a.from[1] });
    } else if (a.type === "frame") setFrame([a.from, s]);
    else if (a.type === "move") setSketch(canvas?.move(a.items, a.from, p, e.altKey) ?? null);
    else if (a.type === "handle")
      setSketch(canvas?.drag(a.item, a.handle, p, e.altKey, connectable(p, touch)) ?? null);
    else if (tool?.places === "trail") {
      trail.current.push(p);
      setSketch(placing(trail.current, true, touch));
    } else {
      const began = tool?.places !== 1 && !places.length && start.current;
      const list = began ? [toWorld(began.at), p] : [...places, p];
      setSketch(placing(list, e.altKey, touch));
    }
  };

  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pinch.current) {
      if (!pointers.current.size) pinch.current = null;
      return;
    }
    const a = action.current;
    const began = start.current;
    action.current = null;
    start.current = null;
    setHolding(false);
    if (!a || !began || !view) return;
    const s = local(e);
    const p = toWorld(s);
    const { touch, moved } = began;
    const i = itemAt(p, touch);
    if (a.type === "pan" && !moved) props.onSelect(i === null ? [] : [i]);
    else if (a.type === "frame") {
      setFrame(null);
      if (!moved) return;
      const [x0, y0] = toWorld([Math.min(a.from[0], s[0]), Math.max(a.from[1], s[1])]);
      const [x1, y1] = toWorld([Math.max(a.from[0], s[0]), Math.min(a.from[1], s[1])]);
      props.onSelect(
        shapes
          .filter(
            ({ box: b }) => b && b[0][0] >= x0 && b[0][1] >= y0 && b[1][0] <= x1 && b[1][1] <= y1,
          )
          .map((x) => x.i),
      );
    } else if (a.type === "move") {
      if (moved && canvas) {
        const g = canvas.move(a.items, a.from, p, e.altKey);
        commit(g, p);
      } else if (!e.shiftKey && selected.length > 1 && i !== null) props.onSelect([i]);
    } else if (a.type === "handle" && canvas) {
      if (moved) commit(canvas.drag(a.item, a.handle, p, e.altKey, connectable(p, touch)), p);
      else {
        const change = canvas.press(a.item, a.handle);
        if (change) commit({ change }, p);
      }
    } else if (a.type === "place" && tool?.places === "trail") {
      // The pen stays in the hand for the next stroke.
      const g = moved ? placing(trail.current, true, touch) : null;
      if (g?.change) commit({ ...g, change: { ...g.change, select: [] } }, p);
      else setSketch(null);
    } else if (a.type === "place") {
      const first = toWorld(began.at);
      // Dragging sets two places at once: where it began, and where it ended.
      if (moved && tool && tool.places !== 1 && !places.length) {
        if (tool.places === 2) {
          const g = placing([first, p], e.altKey, touch);
          if (g?.change) {
            commit(g, p);
            putAway();
          } else setSketch(null);
        } else setPlaces([first, p].map((q) => canvas?.snap(q, e.altKey) ?? q));
      } else add(p, e.altKey, touch);
    }
  };
  const onCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (!pointers.current.size) pinch.current = null;
    action.current = null;
    setHolding(false);
    setSketch(null);
    setFrame(null);
  };
  const onDouble = (e: React.MouseEvent) => {
    if (tool?.places === "many") return finishMany();
    if (tool || !canvas) return;
    const p = toWorld(local(e));
    const i = itemAt(p, false);
    if (i !== null) return props.onOpen(i);
    if (props.usual) commit(canvas.place(props.usual, [p], e.altKey, [null]), p);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== host.current || !canvas) return;
    const by = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    }[e.key];
    const mod = e.ctrlKey || e.metaKey;
    const center = (): XY | undefined => {
      const b = canvas.geometry.items[selected[0] ?? -1]?.box;
      return b ? mid(b[0], b[1]) : undefined;
    };
    const does = (change: Change | null) => {
      e.preventDefault();
      if (change) commit({ change }, center());
    };
    if (e.key === "Escape" && (tool || places.length || selected.length)) {
      e.preventDefault();
      e.stopPropagation();
      if (tool) putAway();
      else props.onSelect([]);
    } else if (e.key === "Enter" && tool?.places === "many" && places.length > 1) {
      e.preventDefault();
      finishMany();
    } else if (e.key === "Enter" && only !== null) {
      e.preventDefault();
      props.onOpen(only);
    } else if (e.key === "Tab" && shapes.length && !mod) {
      // Through the items first, then on to the next control.
      const order = shapes.map((x) => x.i).sort((a, b) => a - b);
      const at = only === null ? (e.shiftKey ? order.length : -1) : order.indexOf(only);
      const next = order[at + (e.shiftKey ? -1 : 1)];
      if (next === undefined) return props.onSelect([]);
      e.preventDefault();
      // Or the dialog would move the focus.
      e.stopPropagation();
      props.onSelect([next]);
    } else if (only !== null && !tool && !mod && !e.altKey && /^[^\s]$/u.test(e.key)) {
      // Typing goes to the item's text, which is selected and so replaced.
      props.onOpen(only);
    } else if (!selected.length) return;
    else if (by) does(canvas.nudge(selected, by[0] ?? 0, by[1] ?? 0, e.altKey));
    else if (e.key === "Delete" || e.key === "Backspace") does(canvas.remove(selected));
    else if (mod && e.key.toLowerCase() === "d") does(canvas.duplicate(selected));
  };

  // ── Drawing ────────────────────────────────────────────────────────────

  const shown = sketch ?? waiting;
  const outline = (i: number) => {
    const p = canvas?.outline?.(i) ?? canvas?.geometry.items[i]?.paths;
    return p?.length ? pathData(p, toScreen) : "";
  };
  const image = drawing &&
    view && {
      left: view.x - drawing.origin[0] * view.k,
      top: view.y - drawing.origin[1] * view.k,
      width: drawing.width * view.k,
      height: drawing.height * view.k,
    };
  const shift = shown?.shift;
  const moving = shift && (shift[0] || shift[1]) ? selected : [];
  const cut = moving
    .map((i) => canvas?.geometry.items[i]?.box)
    .flatMap((b) => {
      if (!b || !image) return [];
      const [x0, y1] = toScreen(b[0]);
      const [x1, y0] = toScreen(b[1]);
      const [l, t, r, d] = [
        x0 - image.left - 2,
        y0 - image.top - 2,
        x1 - image.left + 2,
        y1 - image.top + 2,
      ];
      return [`M${l} ${t}H${r}V${d}H${l}Z`];
    })
    .join("");
  const dim = moving.map((i) => canvas?.geometry.items[i]?.box).filter((b) => b != null);

  const grid = canvas ?? before.current?.canvas;
  return (
    <>
      <div
        ref={host}
        // The arrow keys and the pointer do things here that no plain element knows.
        role="application"
        aria-label={
          only !== null
            ? `Figure. Selected: ${props.nameOf(only)}. Arrow keys move it, Enter edits it, Delete removes it.`
            : "Figure. Press Tab to go through its parts."
        }
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it handles the keyboard like a control
        tabIndex={0}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onCancel}
        onPointerLeave={() => {
          setHover(null);
          if (!action.current && !places.length) setSketch(null);
        }}
        onDoubleClick={onDouble}
        onContextMenu={(e) => {
          if (!props.onMenu || !view || action.current) return;
          // The menu key is about what is selected, wherever the pointer may be.
          if (e.button === 2 || !selected.length) {
            const i = tool ? null : itemAt(toWorld(local(e)), false);
            if (i === null) props.onSelect([]);
            else if (!selected.includes(i)) props.onSelect([i]);
          }
          props.onMenu(e);
        }}
        onKeyDown={onKey}
        className={cx(
          "figure-stage absolute inset-0 touch-none overflow-hidden outline-none select-none",
          tool
            ? "cursor-crosshair"
            : holding && action.current?.type === "pan"
              ? "cursor-grabbing"
              : hover !== null
                ? "cursor-pointer"
                : "cursor-default",
        )}
      >
        {view && grid && (
          <Guides canvas={grid} view={view} unit={unit} strong={holding || tool !== null} />
        )}
        {image && (
          <img
            src={drawing.url}
            alt=""
            draggable={false}
            style={image}
            className="pointer-events-none absolute max-w-none"
          />
        )}
        <svg
          className="pointer-events-none absolute inset-0 size-full overflow-visible"
          aria-hidden="true"
        >
          {dim.map((b, n) => {
            const [x0, y1] = toScreen(b[0]);
            const [x1, y0] = toScreen(b[1]);
            return (
              <rect
                // biome-ignore lint/suspicious/noArrayIndexKey: they have no other name
                key={n}
                x={x0 - 1}
                y={y0 - 1}
                width={x1 - x0 + 2}
                height={y1 - y0 + 2}
                className="fill-white opacity-75"
              />
            );
          })}
        </svg>
        {image && cut && shift && view && (
          <img
            src={drawing.url}
            alt=""
            draggable={false}
            style={{
              ...image,
              clipPath: `path("${cut}")`,
              transform: `translate(${shift[0] * view.k * unit}px, ${-shift[1] * view.k * unit}px)`,
            }}
            className="pointer-events-none absolute max-w-none"
          />
        )}
        <svg
          className="pointer-events-none absolute inset-0 size-full overflow-visible"
          aria-hidden="true"
        >
          {hover !== null && !selected.includes(hover) && !tool && (
            <path d={outline(hover)} className="figure-hover" />
          )}
          {!moving.length &&
            selected.map((i) => <path key={i} d={outline(i)} className="figure-selected" />)}
          {shown?.over != null && <path d={outline(shown.over)} className="figure-target" />}
          {only !== null && canvas && !shown && (
            <path d={pathData(canvas.aids(only), toScreen)} className="figure-aid" />
          )}
          {shown?.paths && <path d={pathData(shown.paths, toScreen)} className="figure-sketch" />}
          {places.map((p, n) => {
            const [x, y] = toScreen(canvas?.snap(p, false) ?? p);
            // biome-ignore lint/suspicious/noArrayIndexKey: places are only ever added
            return <circle key={n} cx={x} cy={y} r="3.5" className="figure-place" />;
          })}
          {!shown &&
            handles.map((h) => {
              const [x, y] = toScreen(h.at);
              return h.look === "plus" ? (
                <g key={h.id} transform={`translate(${x} ${y})`} className="figure-plus">
                  <circle r="9" />
                  <path d="M-4 0H4M0-4V4" />
                </g>
              ) : (
                <circle
                  key={h.id}
                  cx={x}
                  cy={y}
                  r={h.look === "fixed" ? 3 : 5.5}
                  className={h.look === "fixed" ? "figure-fixed" : "figure-handle"}
                />
              );
            })}
          {frame && (
            <rect
              x={Math.min(frame[0][0], frame[1][0])}
              y={Math.min(frame[0][1], frame[1][1])}
              width={Math.abs(frame[0][0] - frame[1][0])}
              height={Math.abs(frame[0][1] - frame[1][1])}
              className="figure-frame"
            />
          )}
        </svg>
      </div>
      <StageTools
        zoom={zoom}
        showAll={showAll}
        busy={busy}
        hint={tool ? (tool.hint[Math.min(places.length, tool.hint.length - 1)] ?? null) : null}
        finish={tool?.places === "many" && places.length > 1 ? finishMany : null}
        cancel={tool ? putAway : null}
      />
    </>
  );
}

function StageTools({
  zoom,
  showAll,
  busy,
  hint,
  finish,
  cancel,
}: {
  zoom: (by: number) => void;
  showAll: () => void;
  busy: boolean;
  hint: string | null;
  finish: (() => void) | null;
  cancel: (() => void) | null;
}) {
  const button =
    "grid h-9 min-w-9 place-items-center px-2 text-sm font-medium text-[#10262e] hover:bg-[#e6eef1] pointer-coarse:h-11 pointer-coarse:min-w-11";
  return (
    <>
      {hint && (
        <div className="absolute inset-x-3 top-3 mx-auto flex w-fit items-center gap-1 rounded-lg bg-[#10262e] py-1 pr-1 pl-3.5 text-sm font-medium text-white shadow-lg">
          <span role="status">{hint}</span>
          {finish && (
            <button
              type="button"
              onClick={finish}
              className="rounded-md px-2.5 py-1.5 font-semibold text-[#4cc9ea] hover:bg-white/10"
            >
              Finish
            </button>
          )}
          {cancel && (
            <button
              type="button"
              onClick={cancel}
              className="rounded-md px-2.5 py-1.5 hover:bg-white/10"
            >
              Cancel
            </button>
          )}
        </div>
      )}
      <div className="absolute right-3 bottom-3 flex overflow-hidden rounded-lg border border-[#c2d1d7] bg-white">
        <button
          type="button"
          aria-label="Zoom out"
          className={cx(button, "pointer-coarse:hidden")}
          onClick={() => zoom(1 / 1.3)}
        >
          −
        </button>
        <button
          type="button"
          className={cx(button, "border-x border-[#c2d1d7] pointer-coarse:border-0")}
          onClick={showAll}
        >
          Fit
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          className={cx(button, "pointer-coarse:hidden")}
          onClick={() => zoom(1.3)}
        >
          +
        </button>
      </div>
      <span
        aria-hidden="true"
        className={cx(
          "absolute inset-x-0 top-0 h-0.5 origin-left bg-[#00a5cc] transition-opacity duration-300",
          busy ? "figure-busy opacity-100 delay-300" : "opacity-0",
        )}
      />
    </>
  );
}

/** Non-photo blue: layout artists drew their guides in it because the camera did not see it. */
function Guides({
  canvas,
  view,
  unit,
  strong,
}: {
  canvas: Canvas;
  view: View;
  unit: number;
  strong: boolean;
}) {
  const { guides } = canvas;
  if ("step" in guides) {
    let size = guides.step * unit * view.k;
    while (size < 9) size *= 2;
    const at = (v: number, n: number) => ((v % n) + n) % n;
    const big = unit * view.k;
    return (
      <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
        <defs>
          <pattern
            id="figure-small"
            width={size}
            height={size}
            patternUnits="userSpaceOnUse"
            x={at(view.x, size)}
            y={at(view.y, size)}
          >
            <path d={`M0 0H${size}M0 0V${size}`} className="figure-guide opacity-40" />
          </pattern>
          <pattern
            id="figure-big"
            width={big}
            height={big}
            patternUnits="userSpaceOnUse"
            x={at(view.x, big)}
            y={at(view.y, big)}
          >
            <path d={`M0 0H${big}M0 0V${big}`} className="figure-guide" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#figure-small)" />
        <rect width="100%" height="100%" fill="url(#figure-big)" />
        <path d={`M${view.x} 0V9999M0 ${view.y}H9999`} className="figure-axis" />
      </svg>
    );
  }
  return (
    <svg
      className={cx(
        "pointer-events-none absolute inset-0 size-full transition-opacity duration-150",
        strong ? "opacity-100" : "opacity-45",
      )}
      aria-hidden="true"
    >
      {guides.x.map((x) => (
        <path key={x} d={`M${view.x + x * unit * view.k} 0V9999`} className="figure-guide" />
      ))}
      {guides.y.map((y) => (
        <path key={y} d={`M0 ${view.y - y * unit * view.k}H9999`} className="figure-guide" />
      ))}
    </svg>
  );
}

const mid = (a: XY, b: XY): XY => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function toLine(p: XY, points: XY[]) {
  let best = Number.POSITIVE_INFINITY;
  for (let n = 1; n < points.length; n++) {
    const a = points[n - 1] ?? p;
    const b = points[n] ?? p;
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const size = dx * dx + dy * dy;
    const t = size ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / size)) : 0;
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return best;
}
function contains(points: XY[], [x, y]: XY) {
  let inside = false;
  for (let n = 0, m = points.length - 1; n < points.length; m = n++) {
    const [ax = 0, ay = 0] = points[n] ?? [];
    const [bx = 0, by = 0] = points[m] ?? [];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
