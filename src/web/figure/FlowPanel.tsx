import { ArrowLeftRight } from "lucide-react";
import { Button } from "../ui/controls";
import { type Edit, named, number, setArg, setArgs } from "./code";
import { css, FILL_COLORS } from "./colors";
import { Check, Choice, Colors, Group, NumberBox, Pick, TextBox } from "./fields";
import { append, remove } from "./figure";
import {
  type ClassBox,
  classCode,
  type FlowEdge,
  type FlowNode,
  HEADS,
  LINES,
  labelOf,
  readClass,
  readFlow,
  readMarks,
  setEdgeLabel,
  setLabel,
  setMarks,
  spots,
} from "./flow";
import { shapeIcon } from "./icons";
import type { PanelProps } from "./panel";
import { StrokeFields } from "./StrokeFields";

const SHAPES: [id: string, name: string][] = [
  ["rect", "Rectangle"],
  ["rounded", "Rounded rectangle"],
  ["pill", "Pill"],
  ["circle", "Circle"],
  ["ellipse", "Ellipse"],
  ["diamond", "Diamond"],
  ["parallelogram", "Parallelogram"],
  ["cylinder", "Cylinder"],
  ["hexagon", "Hexagon"],
];

export function FlowPanel(props: PanelProps) {
  const flow = readFlow(props.figure);
  const node = flow.nodes.find((n) => n.item.i === props.item);
  if (node) return <NodePanel key={node.item.i} {...props} node={node} />;
  const edge = flow.edges.find((e) => e.item.i === props.item);
  if (edge) return <EdgePanel key={edge.item.i} {...props} edge={edge} />;
  return props.item === null ? <FlowSettings {...props} /> : null;
}

function NodePanel({ figure, node, edit, focusKey }: PanelProps & { node: FlowNode }) {
  const { text } = figure;
  const { call } = node;
  const set = (values: Record<string, string | null>) => edit(setArgs(text, call, values));
  const box = readClass(node.body);
  const fill = named(call, "fill");
  const label = labelOf(node.body);
  const rounded = named(call, "corner-radius");
  const shape = node.shape === "rect" && rounded ? "rounded" : node.shape;
  return (
    <>
      <Group>
        {box ? (
          <ClassFields
            box={box}
            focusKey={focusKey}
            onChange={(next) => {
              const { body } = node;
              if (body)
                edit([{ from: body.value.from, to: body.value.to, insert: classCode(next) }], true);
            }}
          />
        ) : label === null ? null : (
          <TextBox
            label="Text"
            value={label}
            lines={2}
            focusKey={focusKey}
            hint="Typst markup works, such as $x^2$ or *bold*."
            onChange={(t) => {
              const edits = setLabel(text, node, t);
              if (edits) edit(edits, true);
              return edits !== null;
            }}
          />
        )}
      </Group>
      {!box && (
        <Group>
          <Choice
            label="Shape"
            value={SHAPES.some(([id]) => id === shape) ? shape : null}
            options={SHAPES.map(([id, name]) => ({ id, name, icon: shapeIcon(id) }))}
            onChange={(id) =>
              set({
                shape: id === "rect" || id === "rounded" ? null : `"${id}"`,
                "corner-radius": id === "rounded" ? (rounded?.code ?? "4pt") : null,
              })
            }
          />
          <Colors
            label="Fill"
            value={fill ? (fill.code === "none" ? null : fill.code) : null}
            none="No fill"
            swatches={FILL_COLORS}
            onChange={(c) => set({ fill: c })}
          />
          <StrokeFields
            label="Border"
            value={named(call, "stroke")}
            none
            onChange={(stroke) => set({ stroke })}
          />
          <div>
            <Check
              label="Double border"
              value={Boolean(named(call, "extrude"))}
              onChange={(on) => set({ extrude: on ? "(0, 3)" : null })}
            />
            <StartCheck figure={figure} node={node} edit={edit} />
          </div>
        </Group>
      )}
    </>
  );
}

function ClassFields({
  box,
  focusKey,
  onChange,
}: {
  box: ClassBox;
  focusKey: number;
  onChange: (box: ClassBox) => void;
}) {
  const names = box.members.length === 2 ? ["Attributes", "Methods"] : ["Methods"];
  return (
    <>
      <TextBox
        label="Name"
        value={box.name}
        focusKey={focusKey}
        onChange={(name) => {
          onChange({ ...box, name: name.replaceAll("\n", " ") });
          return true;
        }}
      />
      {box.members.map((m, k) => (
        <TextBox
          key={names[k] ?? k}
          label={names[k] ?? "More"}
          value={m}
          lines={3}
          mono
          {...(k === 0 ? { hint: "One per line. Shown exactly as typed." } : {})}
          onChange={(text) => {
            onChange({ ...box, members: box.members.map((x, j) => (j === k ? text : x)) });
            return true;
          }}
        />
      ))}
      <Pick
        label="Kind"
        value={
          ["", "interface", "abstract", "enumeration"].includes(box.stereotype)
            ? box.stereotype
            : null
        }
        options={{
          "": "Class",
          abstract: "Abstract class",
          interface: "Interface",
          enumeration: "Enumeration",
        }}
        onChange={(stereotype) => onChange({ ...box, stereotype })}
      />
    </>
  );
}

/** The arrow from nowhere that marks where a state machine begins. */
function StartCheck({
  figure,
  node,
  edit,
}: Omit<PanelProps, "geometry" | "item" | "focusKey"> & { node: FlowNode }) {
  const { uv } = node;
  if (node.shape !== "circle" || !uv) return null;
  const flow = readFlow(figure);
  const start = flow.edges.find((e) => {
    const at = spots(flow, e, (n) => n.uv);
    return at.length === 2 && at[1]?.node === node && at[0] && !at[0].node;
  });
  return (
    <Check
      label="Start state"
      value={Boolean(start)}
      onChange={(on) => {
        if (!on) {
          if (start) edit(remove(figure, [start.item.i]));
          return;
        }
        const name = node.name ?? "start";
        const edits: Edit[] = node.name ? [] : setArg(figure.text, node.call, "name", "<start>");
        edit([
          ...edits,
          ...append(figure, [
            `edge((${Number((uv[0] - 0.7).toFixed(2))}, ${uv[1]}), <${name}>, "-|>")`,
          ]),
        ]);
      }}
    />
  );
}

const ROUTES = {
  straight: "Straight",
  curved: "Curved",
  "-|": "Across, then along",
  "|-": "Along, then across",
  "-|-": "Step across",
  "|-|": "Step along",
};
const TURNS = { top: "Above", bottom: "Below", left: "Left", right: "Right" };

function EdgePanel({ figure, edge, edit, focusKey }: PanelProps & { edge: FlowEdge }) {
  const { text } = figure;
  const { call } = edge;
  const set = (values: Record<string, string | null>) => edit(setArgs(text, call, values));
  const marks = readMarks(edge);
  const label = labelOf(edge.label);
  const loop = named(call, "loop");
  const corner = named(call, "corner");
  const bend = number(named(call, "bend"), "deg");
  const route = corner
    ? corner.type === "string" && corner.value in ROUTES
      ? corner.value
      : null
    : named(call, "bend")
      ? bend === null
        ? null
        : "curved"
      : "straight";
  const side = edge.side?.value;
  return (
    <>
      <Group>
        {label !== null && (
          <TextBox
            label="Text"
            value={label}
            focusKey={focusKey}
            onChange={(t) => {
              const edits = setEdgeLabel(text, edge, t);
              if (edits) edit(edits, true);
              return edits !== null;
            }}
          />
        )}
        {label !== null && label !== "" && edge.side?.name !== null && (
          <Pick
            label="Text is"
            value={side ? (side.code in SIDES ? side.code : null) : ""}
            options={SIDES}
            onChange={(s) => set({ "label-side": s || null })}
          />
        )}
      </Group>
      <Group>
        {marks ? (
          <>
            <div className="flex items-end gap-2">
              <Pick
                label="Start"
                value={marks.start}
                options={HEADS}
                onChange={(start) => edit(setMarks(text, edge, { ...marks, start }))}
              />
              <Button
                look="quiet"
                aria-label="Swap start and end"
                className="h-9 px-2"
                onPress={() =>
                  edit(setMarks(text, edge, { ...marks, start: marks.end, end: marks.start }))
                }
              >
                <ArrowLeftRight />
              </Button>
              <Pick
                label="End"
                value={marks.end}
                options={HEADS}
                onChange={(end) => edit(setMarks(text, edge, { ...marks, end }))}
              />
            </div>
            <Pick
              label="Line"
              value={marks.line}
              options={LINES}
              onChange={(line) => edit(setMarks(text, edge, { ...marks, line }))}
            />
          </>
        ) : (
          <p className="text-sm text-muted">
            The arrowheads are set in the code, in a way this panel cannot show.
          </p>
        )}
        {loop ? (
          <Pick
            label="Where the loop is"
            value={loop.code in TURNS ? loop.code : null}
            options={TURNS}
            onChange={(t) => set({ loop: t })}
          />
        ) : (
          edge.ends.length === 2 && (
            <div className="flex gap-2">
              <Pick
                label="Way"
                value={route}
                options={ROUTES}
                onChange={(r) =>
                  set({
                    bend: r === "curved" ? "30deg" : null,
                    corner: r === "straight" || r === "curved" ? null : `"${r}"`,
                  })
                }
              />
              {route === "curved" && (
                <NumberBox
                  label="Bend"
                  unit="°"
                  value={bend}
                  step={5}
                  onChange={(n) => set({ bend: `${n}deg` })}
                />
              )}
            </div>
          )
        )}
        <StrokeFields
          label="Line"
          value={named(call, "stroke")}
          dashes={false}
          onChange={(stroke) => set({ stroke })}
        />
      </Group>
    </>
  );
}
const SIDES = {
  "": "Beside the line",
  left: "On the left",
  right: "On the right",
  center: "On the line",
};

function FlowSettings({ figure, edit }: PanelProps) {
  const { text, call, form } = figure;
  if (form === "block" && !call.inside) return null;
  const set = (values: Record<string, string | null>) => edit(setArgs(text, call, values));
  const spacing = named(call, "spacing");
  const em = (v: typeof spacing) => number(v, "em");
  const [across, down] =
    spacing?.type === "array"
      ? [em(spacing.items[0]), em(spacing.items[1])]
      : spacing
        ? [em(spacing), em(spacing)]
        : [3, 3];
  const fill = named(call, "node-fill");
  return (
    <>
      <Group title="All boxes">
        <Colors
          label="Fill"
          value={fill && css(fill.code) ? fill.code : null}
          none="No fill"
          swatches={FILL_COLORS}
          onChange={(c) => set({ "node-fill": c })}
        />
        <StrokeFields
          label="Border"
          value={named(call, "node-stroke")}
          onChange={(c) => set({ "node-stroke": c })}
        />
      </Group>
      <Group title="Space between boxes">
        <div className="flex gap-2">
          <NumberBox
            label="Columns"
            unit="em"
            value={across}
            min={0}
            onChange={(n) => set({ spacing: `(${n}em, ${down ?? 2.5}em)` })}
          />
          <NumberBox
            label="Rows"
            unit="em"
            value={down}
            min={0}
            onChange={(n) => set({ spacing: `(${across ?? 3}em, ${n}em)` })}
          />
        </div>
      </Group>
    </>
  );
}
