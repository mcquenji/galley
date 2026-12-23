import { ArrowLeftRight, FlipVertical2, RotateCcw, RotateCw } from "lucide-react";
import { Button, IconButton } from "../ui/controls";
import {
  flip,
  noteCode,
  placesOf,
  readNote,
  reverse,
  rotate,
  setVariant,
  setWay,
  variantOf,
  type Way,
  WIRES,
  wayOf,
} from "./circuit";
import { contentOf, markupOf, named, number, setArg, setArgs } from "./code";
import { CanvasSettings, DrawPanel, PointList } from "./DrawPanel";
import { Check, Group, NumberBox, Pick, TextBox } from "./fields";
import type { Item } from "./figure";
import type { PanelProps } from "./panel";
import { type Part, partOf } from "./parts";
import { StrokeFields } from "./StrokeFields";

export function CircuitPanel(props: PanelProps) {
  const { figure } = props;
  const item = props.item === null ? null : figure.items[props.item];
  if (props.item === null) return <CircuitSettings {...props} />;
  if (!item?.call) return null;
  const part = partOf(item.fn);
  if (part) return <PartPanel key={item.i} {...props} shape={item} part={part} />;
  if (WIRES.has(item.fn)) return <WirePanel key={item.i} {...props} shape={item} />;
  if (item.fn === "node") return <NodePanel key={item.i} {...props} shape={item} />;
  return <DrawPanel {...props} />;
}

const LOGIC = new Set(["land", "lor", "lnand", "lnor", "lxor", "lxnor"]);
const ENDS = {
  "": "Nothing",
  "*-*": "Dots",
  "*-": "Dot at the start",
  "-*": "Dot at the end",
  "o-o": "Terminals",
  "o-": "Terminal at the start",
  "-o": "Terminal at the end",
};

function PartPanel({
  figure,
  shape,
  part,
  edit,
  focusKey,
}: PanelProps & { shape: Item; part: Part }) {
  const { text } = figure;
  const { call, fn } = shape;
  if (!call) return null;
  const between = placesOf(shape).length === 2;
  const set = (values: Record<string, string | null>) => edit(setArgs(text, call, values));
  const inputs = named(call, "inputs");
  const flipped = flip(text, call);
  return (
    <>
      <Group title={part.name}>
        <NoteField
          name="label"
          title="Text"
          focusKey={focusKey}
          figure={figure}
          shape={shape}
          edit={edit}
        />
        <div className="flex flex-wrap gap-1">
          {between ? (
            <Button className="px-3" onPress={() => edit(reverse(shape))}>
              <ArrowLeftRight /> Swap the ends
            </Button>
          ) : (
            <>
              <IconButton label="Turn left" onPress={() => edit(rotate(figure, call, 90))}>
                <RotateCcw />
              </IconButton>
              <IconButton label="Turn right" onPress={() => edit(rotate(figure, call, -90))}>
                <RotateCw />
              </IconButton>
              <IconButton
                label="Flip"
                isDisabled={!flipped.length}
                onPress={() => edit(flip(text, call))}
              >
                <FlipVertical2 />
              </IconButton>
            </>
          )}
        </div>
        {LOGIC.has(fn) && (
          <NumberBox
            label="Inputs"
            step={1}
            min={1}
            value={inputs ? number(inputs) : 2}
            onChange={(n) =>
              Number.isInteger(n) && n <= 8 && set({ inputs: n === 2 ? null : `${n}` })
            }
          />
        )}
        {fn === "switch" && <Flag name="closed" label="Closed" {...{ figure, shape, edit }} />}
        {(fn === "npn" || fn === "pnp" || fn === "nmos" || fn === "pmos") && (
          <Flag name="envelope" label="With a circle" {...{ figure, shape, edit }} />
        )}
        {fn === "opamp" && (
          <Flag name="invert" label="Plus above minus" {...{ figure, shape, edit }} />
        )}
        {(fn === "resistor" || fn === "capacitor" || fn === "inductor") && (
          <Flag name="variable" label="Adjustable" {...{ figure, shape, edit }} />
        )}
      </Group>
      {between && (
        <Group title="Current and voltage">
          <NoteField name="i" title="Current" {...{ figure, shape, edit }} arrow />
          <NoteField name="u" title="Voltage" {...{ figure, shape, edit }} arrow />
          <Pick
            label="At its ends"
            value={endsOf(named(call, "n"))}
            options={ENDS}
            onChange={(n) => set({ n: n ? `"${n}"` : null })}
          />
        </Group>
      )}
      <PointList figure={figure} shape={shape} edit={edit} places={placesOf(shape)} least={99} />
    </>
  );
}
const endsOf = (v: ReturnType<typeof named>) =>
  !v || v.code === "none" ? "" : v.type === "string" && v.value in ENDS ? v.value : null;

type Field = Omit<PanelProps, "geometry" | "item" | "focusKey"> & { shape: Item };

function Flag({ name, label, figure, shape, edit }: Field & { name: string; label: string }) {
  const { call } = shape;
  const v = call && named(call, name);
  if (!call || (v && v.type !== "word")) return null;
  return (
    <Check
      label={label}
      value={v?.code === "true"}
      onChange={(on) => edit(setArg(figure.text, call, name, on ? "true" : null))}
    />
  );
}

/** Text beside a component, which side it is on, and the direction of its arrow. */
function NoteField({
  name,
  title,
  figure,
  shape,
  edit,
  focusKey,
  arrow,
}: Field & { name: string; title: string; focusKey?: number; arrow?: boolean }) {
  const { call } = shape;
  if (!call) return null;
  const note = readNote(named(call, name));
  const markup = markupOf(note.content ?? undefined);
  if (markup === null) return null;
  const { anchor, invert } = note.rest;
  const usual = arrow ? "north-east" : "north";
  const side = anchor?.type === "string" ? anchor.value : anchor ? null : usual;
  const below = side?.replace("north", "south") ?? null;
  const label = readNote(named(call, "label"));
  const namedAbove = label.content && !label.rest.anchor?.code.includes("south");
  const set = (values: Record<string, string | null>) =>
    edit(setArg(figure.text, call, name, noteCode(note, null, values)));
  return (
    <div className="flex flex-col gap-2">
      <TextBox
        label={title}
        value={markup}
        {...(focusKey === undefined ? {} : { focusKey })}
        {...(arrow ? { placeholder: name === "i" ? "$I$" : "$U$" } : {})}
        onChange={(t) => {
          const code = t.trim() ? contentOf(t) : null;
          if (t.trim() && code === null) return false;
          // A new voltage goes below, because the name is usually above.
          const place: Record<string, string> =
            name === "u" && !note.content && namedAbove ? { anchor: '"south-east"' } : {};
          edit(setArg(figure.text, call, name, code && noteCode(note, code, place)), true);
          return true;
        }}
      />
      {markup !== "" && (
        <div className="flex flex-wrap gap-x-4">
          {below !== null && (
            <Check
              label="On the other side"
              value={side?.startsWith("south") ?? false}
              onChange={(on) => set({ anchor: on ? `"${below}"` : null })}
            />
          )}
          {arrow && (!invert || invert.type === "word") && (
            <Check
              label="Turn the arrow"
              value={invert?.code === "true"}
              onChange={(on) => set({ invert: on ? "true" : null })}
            />
          )}
        </div>
      )}
    </div>
  );
}

const WAYS: Record<Way, string> = {
  direct: "Straight",
  x: "Across, then along",
  y: "Along, then across",
  zx: "Step across",
  zy: "Step along",
};
function WirePanel({ figure, shape, edit }: PanelProps & { shape: Item }) {
  const { text } = figure;
  const { call } = shape;
  if (!call) return null;
  const bits = named(call, "bits");
  return (
    <>
      <Group title="Wire">
        <Pick
          label="Way"
          value={wayOf(shape)}
          options={WAYS}
          onChange={(w) => edit(setWay(text, shape, w as Way))}
        />
        <NoteField name="i" title="Current" {...{ figure, shape, edit }} arrow />
        <Check
          label="Several lines (bus)"
          value={Boolean(bits) && bits?.code !== "0"}
          onChange={(on) => edit(setArg(text, call, "bits", on ? "1" : null))}
        />
        <StrokeFields
          label="Line"
          value={named(call, "stroke")}
          onChange={(stroke) => edit(setArg(text, call, "stroke", stroke))}
        />
      </Group>
      <PointList figure={figure} shape={shape} edit={edit} places={placesOf(shape)} least={2} />
    </>
  );
}

function NodePanel({ figure, shape, edit, focusKey }: PanelProps & { shape: Item }) {
  const { call } = shape;
  if (!call) return null;
  const fill = named(call, "fill");
  return (
    <>
      <Group title="Connection">
        <NoteField name="label" title="Text" {...{ figure, shape, edit, focusKey }} />
        {(!fill || fill.type === "word") && (
          <Check
            label="Filled"
            value={fill?.code !== "false"}
            onChange={(on) => edit(setArg(figure.text, call, "fill", on ? null : "false"))}
          />
        )}
      </Group>
      <PointList figure={figure} shape={shape} edit={edit} places={placesOf(shape)} least={99} />
    </>
  );
}

function CircuitSettings(props: PanelProps) {
  const { figure, edit } = props;
  const variant = variantOf(figure);
  return (
    <>
      <Group title="Symbols">
        <Pick
          label="Standard"
          value={variant?.value ?? "iec"}
          options={{ iec: "IEC (Europe)", ieee: "IEEE (America)" }}
          onChange={(v) => edit(setVariant(figure, v))}
        />
      </Group>
      <CanvasSettings {...props} />
    </>
  );
}
