import { X } from "lucide-react";
import { IconButton } from "../ui/controls";
import { contentOf, type Edit, markupOf, named, number, points, setArg, setArgs } from "./code";
import { FILL_COLORS } from "./colors";
import {
  drawName,
  FREE,
  HEADS,
  headsCode,
  isClosed,
  knownColor,
  lineColor,
  placesOf,
  radii,
  readHeads,
  textOf,
} from "./draw";
import { Check, Colors, Group, NumberBox, Pick, TextBox } from "./fields";
import type { Item } from "./figure";
import type { PanelProps } from "./panel";
import { dropPlace, setPlace } from "./places";
import { StrokeFields } from "./StrokeFields";

const CLOSED = new Set(["rect", "circle", "circle-through", "polygon", "n-star"]);
const OPEN = new Set([
  "line",
  "hobby",
  "catmull",
  "bezier",
  "bezier-through",
  "arc",
  "arc-through",
]);
const ANCHORS = {
  "": "Centered on its point",
  west: "Right of its point",
  east: "Left of its point",
  south: "Above its point",
  north: "Below its point",
  "south-west": "Above, to the right",
  "south-east": "Above, to the left",
  "north-west": "Below, to the right",
  "north-east": "Below, to the left",
};

export function DrawPanel(props: PanelProps) {
  const item = props.item === null ? null : props.figure.items[props.item];
  if (item?.call) return <ShapePanel key={item.i} {...props} shape={item} />;
  return props.item === null ? <CanvasSettings {...props} /> : null;
}

function ShapePanel({ figure, shape, edit, focusKey }: PanelProps & { shape: Item }) {
  const { text } = figure;
  const { fn, call } = shape;
  if (!call) return null;
  const set = (values: Record<string, string | null>) => edit(setArgs(text, call, values));
  const label = textOf(shape);
  const markup = label ? markupOf(label.value) : null;
  const closed = CLOSED.has(fn) || (FREE.has(fn) && isClosed(shape));
  const heads = OPEN.has(fn) && !closed ? readHeads(call) : null;
  const known = CLOSED.has(fn) || OPEN.has(fn) || fn === "grid" || fn === "angle";
  const degrees = (name: string, title: string, usual: number) => (
    <NumberBox
      label={title}
      unit="°"
      step={5}
      value={named(call, name) ? number(named(call, name), "deg") : usual}
      onChange={(n) => set({ [name]: n === usual && name === "angle" ? null : `${n}deg` })}
    />
  );
  const r = fn === "circle" && placesOf(shape).length === 1 ? radii(call) : null;
  const angleLabel = fn === "angle" || fn === "right-angle" ? named(call, "label") : undefined;
  return (
    <>
      <Group title={drawName(shape)}>
        {label && markup !== null && (
          <TextBox
            label="Text"
            value={markup}
            lines={2}
            focusKey={focusKey}
            hint="Typst markup works, such as $x^2$ or *bold*."
            onChange={(t) => {
              const code = contentOf(t);
              if (code) edit([{ from: label.value.from, to: label.value.to, insert: code }], true);
              return code !== null;
            }}
          />
        )}
        {fn === "content" && (
          <>
            <Pick
              label="Where it is"
              value={anchorOf(named(call, "anchor"))}
              options={ANCHORS}
              onChange={(a) => {
                const pad = named(call, "padding");
                // A little air between the point and the text.
                set({
                  anchor: a ? `"${a}"` : null,
                  ...(a && !pad
                    ? { padding: "0.1" }
                    : a || pad?.code !== "0.1"
                      ? {}
                      : { padding: null }),
                });
              }}
            />
            {degrees("angle", "Turned by", 0)}
          </>
        )}
        {fn === "angle" && (
          <TextBox
            label="Text"
            value={markupOf(angleLabel) ?? ""}
            focusKey={focusKey}
            onChange={(t) => {
              const code = t.trim() ? contentOf(t) : "none";
              if (code) edit(setArg(text, call, "label", code), true);
              return code !== null;
            }}
          />
        )}
        {(fn === "angle" || fn === "arc" || fn === "polygon" || fn === "n-star") && (
          <NumberBox
            label="Radius"
            min={0.05}
            step={0.25}
            value={named(call, "radius") ? number(named(call, "radius")) : fn === "angle" ? 0.5 : 1}
            onChange={(n) => set({ radius: String(n) })}
          />
        )}
        {fn === "arc" && named(call, "start") && named(call, "stop") && (
          <div className="flex gap-2">
            {degrees("start", "From", 0)}
            {degrees("stop", "To", 90)}
          </div>
        )}
        {r &&
          (named(call, "radius")?.type === "array" ? (
            <div className="flex gap-2">
              <NumberBox
                label="Width"
                min={0.05}
                step={0.25}
                value={r[0] * 2}
                onChange={(n) => set({ radius: `(${n / 2}, ${r[1]})` })}
              />
              <NumberBox
                label="Height"
                min={0.05}
                step={0.25}
                value={r[1] * 2}
                onChange={(n) => set({ radius: `(${r[0]}, ${n / 2})` })}
              />
            </div>
          ) : (
            <NumberBox
              label="Radius"
              min={0.05}
              step={0.25}
              value={r[0]}
              onChange={(n) => set({ radius: String(n) })}
            />
          ))}
        {fn === "rect" && (
          <NumberBox
            label="Rounded corners"
            min={0}
            step={0.1}
            value={named(call, "radius") ? number(named(call, "radius")) : 0}
            onChange={(n) => set({ radius: n ? String(n) : null })}
          />
        )}
        {fn === "grid" && (
          <NumberBox
            label="Distance of the lines"
            min={0.05}
            step={0.25}
            value={named(call, "step") ? number(named(call, "step")) : 1}
            onChange={(n) => set({ step: String(n) })}
          />
        )}
      </Group>
      {known && (
        <Group>
          {heads && (
            <div className="flex gap-2">
              {(["start", "end"] as const).map((side) => (
                <Pick
                  key={side}
                  label={side === "start" ? "Start" : "End"}
                  value={heads[side]}
                  options={HEADS}
                  onChange={(h) =>
                    set({ mark: headsCode({ ...heads, [side]: h }, lineColor(call)) })
                  }
                />
              ))}
            </div>
          )}
          <StrokeFields
            label="Line"
            none={closed}
            value={named(call, "stroke")}
            onChange={(stroke) => {
              // Arrowheads have the color of their line.
              const edits: Edit[] = setArgs(text, call, { stroke });
              const paint = /(?:^|\+ )((?:rgb|luma)\(.*\)|[a-z]+(?:\.\w+\(.*\))?)$/.exec(
                stroke ?? "",
              );
              const inside = /paint: (.+?)(?:, (?:thickness|dash):|\)$)/.exec(stroke ?? "");
              const mark = heads && headsCode(heads, inside?.[1] ?? paint?.[1] ?? "black");
              edit(mark ? setArgs(text, call, { stroke, mark }) : edits);
            }}
          />
          {(closed || fn === "hobby" || fn === "arc") && (
            <Colors
              label="Fill"
              value={knownColor(named(call, "fill"))}
              none="No fill"
              swatches={FILL_COLORS}
              onChange={(fill) => set({ fill })}
            />
          )}
          {FREE.has(fn) && (
            <Check
              label="Closed"
              value={isClosed(shape)}
              onChange={(on) => set({ close: on ? "true" : null, ...(on ? { mark: null } : {}) })}
            />
          )}
        </Group>
      )}
      <PointList figure={figure} shape={shape} edit={edit} />
    </>
  );
}
const anchorOf = (v: ReturnType<typeof named>) => {
  if (!v) return "";
  if (v.type !== "string") return null;
  const a = v.value === "center" ? "" : v.value;
  return a in ANCHORS ? a : null;
};

/** The numbers behind the handles, for those who want a place exactly. */
export function PointList({
  figure,
  shape,
  edit,
  places = placesOf(shape),
  least = FREE.has(shape.fn) ? 2 : 99,
}: ListProps & { places?: ReturnType<typeof placesOf>; least?: number }) {
  const { call } = shape;
  if (!call || !places.length || places.length > 24) return null;
  return (
    <details className="border-t border-line px-4 py-4">
      <summary className="cursor-pointer text-sm font-bold">
        {places.length === 1 ? "Position" : "Points"}
      </summary>
      <ol className="flex flex-col gap-2 pt-3">
        {places.map((p, k) => {
          const { at } = p;
          const move = (axis: 0 | 1) => (n: number) => {
            if (!at) return;
            const to: [number, number] = axis ? [at[0], n] : [n, at[1]];
            edit(setPlace(places, k, to, at));
          };
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a point has no other name
            <li key={k} className="flex items-end gap-2">
              {at ? (
                <>
                  <NumberBox
                    label={p.kind === "rel" ? "Right by" : "x"}
                    step={0.25}
                    value={at[0]}
                    onChange={move(0)}
                  />
                  <NumberBox
                    label={p.kind === "rel" ? "Up by" : "y"}
                    step={0.25}
                    value={at[1]}
                    onChange={move(1)}
                  />
                </>
              ) : (
                <code className="min-w-0 flex-1 truncate py-2 text-[13px] text-muted">
                  {p.arg.value.code}
                </code>
              )}
              {places.length > least && (
                <IconButton
                  label={`Remove point ${k + 1}`}
                  onPress={() => edit(dropPlace(figure, call, places, k))}
                >
                  <X />
                </IconButton>
              )}
            </li>
          );
        })}
      </ol>
    </details>
  );
}
type ListProps = { figure: PanelProps["figure"]; shape: Item; edit: PanelProps["edit"] };

/** What applies to the whole canvas. */
export function CanvasSettings({ figure, edit }: PanelProps) {
  const { text, call } = figure;
  const length = named(call, "length");
  const size = length ? points(length) : 72 / 2.54;
  return (
    <Group title="Whole figure">
      <NumberBox
        label="One unit is"
        unit="cm"
        min={0.1}
        step={0.1}
        value={size === null ? null : (size * 2.54) / 72}
        onChange={(n) => {
          // The body has to stay the last argument.
          const first = call.args[0];
          if (length || !first) edit(setArg(text, call, "length", `${n}cm`));
          else edit([{ from: first.from, to: first.from, insert: `length: ${n}cm, ` }]);
        }}
      />
      <p className="text-[13px] text-muted">
        Changes the size of the whole figure. The thickness of lines and the text stay as they are.
      </p>
    </Group>
  );
}
