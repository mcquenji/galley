import { ChevronLeft, Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { Button, cx, IconButton } from "../ui/controls";
import {
  contentOf,
  isExpression,
  markupOf,
  named,
  number,
  points,
  setArg,
  type Value,
} from "./code";
import { css, readStroke, strokeCode } from "./colors";
import { Check, Colors, Group, NumberBox, Pick, TextBox } from "./fields";
import { append, type Figure, type Item } from "./figure";
import { numberCode, numberText } from "./formula";
import { plotIcon } from "./icons";
import type { PanelProps } from "./panel";
import {
  type Curve,
  CYCLE,
  canAdd,
  changeKind,
  EMPTY,
  LEGENDS,
  legendCode,
  limitsCode,
  namesCode,
  newSeries,
  paste,
  type Row,
  readLegend,
  readLimits,
  readNames,
  readSeries,
  readTable,
  SERIES,
  type Series,
  type SeriesKind,
  setCell,
  setFormula,
  setOption,
  setRange,
  setRows,
  usualColor,
} from "./plot";

type Props = Omit<PanelProps, "geometry">;
const KINDS = Object.keys(SERIES) as SeriesKind[];

/** What a list or a heading calls some data. */
export function seriesName(item: Item) {
  const s = readSeries(item);
  const label = item.call && markupOf(named(item.call, "label"));
  if (label) return label.replace(/\n/g, " ").replace(/^\$(.*)\$$/, "$1");
  if (!s) return item.fn || "Code";
  if (s.curve) return s.curve.formula ?? "Function";
  const n = s.rows?.length;
  return n === undefined ? SERIES[s.kind].name : `${n} ${n === 1 ? "value" : "values"}`;
}

/** Everything that is plotted, and ways to add more. */
export function PlotList({
  figure,
  selected,
  onSelect,
  edit,
}: {
  figure: Figure;
  selected: number | null;
  onSelect: (item: number | null) => void;
  edit: PanelProps["edit"];
}) {
  const row =
    "flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-control px-2 py-1 text-left text-sm leading-tight transition-colors enabled:hover:bg-hover disabled:opacity-50 aria-pressed:bg-cyan-tint pointer-coarse:min-h-11";
  return (
    <div className="flex flex-col gap-4 p-2 pb-4">
      {figure.items.length > 0 && (
        <section>
          <h3 className="px-2 pt-1.5 pb-1 text-[13px] font-bold">Data</h3>
          {figure.items.map((item) => {
            const s = readSeries(item);
            return (
              <button
                key={item.i}
                type="button"
                aria-pressed={selected === item.i}
                onClick={() => onSelect(selected === item.i ? null : item.i)}
                className={row}
              >
                <span
                  className="shrink-0 rounded-[3px] border border-line bg-white"
                  style={{ color: css(colorOf(figure, item, s) ?? "black") ?? "#10262e" }}
                >
                  {plotIcon(s?.kind ?? "code")}
                </span>
                <span className="min-w-0 truncate">{seriesName(item)}</span>
              </button>
            );
          })}
        </section>
      )}
      {figure.setup.length > 0 && (
        <p className="px-2 text-[13px] text-muted">
          More data comes from code, such as a loop. It stays as it is.
        </p>
      )}
      <section>
        <h3 className="px-2 pt-1.5 pb-1 text-[13px] font-bold">Add</h3>
        <div className="grid grid-cols-2 min-[900px]:grid-cols-1">
          {KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              disabled={!canAdd(figure, kind)}
              title={canAdd(figure, kind) ? undefined : "The file does not import this from lilaq."}
              onClick={() => {
                edit(append(figure, [newSeries(figure, kind)]));
                onSelect(figure.items.length);
              }}
              className={row}
            >
              {plotIcon(kind)}
              {SERIES[kind].name}
              <Plus className="ml-auto size-4 text-muted" aria-hidden="true" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
function colorOf(f: Figure, item: Item, s: Series | null) {
  const own = s && named(s.call, SERIES[s.kind].color);
  if (own && own.code !== "auto") return own.code;
  return s && usualColor(f, item.i);
}

export function PlotPanel(props: Props & { onBack: () => void }) {
  const { figure } = props;
  const item = props.item === null ? null : figure.items[props.item];
  if (!item) return <PlotSettings {...props} />;
  const s = readSeries(item);
  return (
    <>
      <div className="px-2 pt-2">
        <Button look="quiet" className="px-2" onPress={props.onBack}>
          <ChevronLeft /> Whole plot
        </Button>
      </div>
      {s && <SeriesPanel key={item.i} {...props} s={s} />}
    </>
  );
}

const MARKS: Record<string, string> = {
  "": "Automatic",
  none: "None",
  '"."': "Dot",
  '"o"': "Large dot",
  '"s"': "Square",
  '"d"': "Diamond",
  '"^"': "Triangle",
  '"x"': "Cross",
  '"+"': "Plus",
  '"star"': "Star",
};
const WIDTHS: Record<string, string> = {
  "": "Normal",
  "0.4pt": "Thin",
  "1.5pt": "Thick",
  "2.5pt": "Very thick",
};
const DASHES: Record<string, string> = { "": "Solid", dashed: "Dashed", dotted: "Dotted" };

function SeriesPanel({ figure, edit, focusKey, s }: Props & { s: Series }) {
  const { text } = figure;
  const { call, kind, curve } = s;
  const type = SERIES[kind];
  const set = (name: string, code: string | null) => edit(setArg(text, call, name, code));
  const color = named(call, type.color);
  const mark = named(call, "mark");
  const lined = kind === "line" || kind === "function";
  return (
    <>
      <Group title={curve ? "Function" : "Data"}>
        {curve ? (
          <CurveFields {...{ figure, edit, focusKey, s, curve }} />
        ) : (
          <>
            <Pick
              label="Shown as"
              value={kind}
              options={KINDS.filter((k) => k !== "function" && canAdd(figure, k)).map((k) => [
                k,
                SERIES[k].name,
              ])}
              onChange={(k) => edit(changeKind(figure, s, k as SeriesKind))}
            />
            {s.rows ? (
              <Table s={s} rows={s.rows} edit={edit} />
            ) : (
              <>
                <CodeField label="x values" value={s.x.value} edit={edit} />
                <CodeField label="y values" value={s.y.value} edit={edit} />
              </>
            )}
          </>
        )}
      </Group>
      <Group title="Look">
        <ContentField
          label="Name in the legend"
          value={named(call, "label")}
          onChange={(code) => edit(setArg(text, call, "label", code), true)}
        />
        <Colors
          label="Color"
          value={!color || color.code === "auto" ? null : color.code}
          none="Automatic color"
          usual
          swatches={[...CYCLE.slice(0, 8), { name: "Black", code: "black" }]}
          onChange={(code) => set(type.color, code)}
        />
        {lined && (
          <LineFields value={named(call, "stroke")} onChange={(code) => set("stroke", code)} />
        )}
        {(lined || kind === "points" || kind === "stems") && (
          <Pick
            label="Marks"
            value={!mark || mark.code === "auto" ? "" : mark.code in MARKS ? mark.code : null}
            options={MARKS}
            onChange={(m) => set("mark", m || null)}
          />
        )}
        {kind === "line" && (
          <Check
            label="Smooth curve"
            value={named(call, "smooth")?.code === "true"}
            onChange={(on) => set("smooth", on ? "true" : null)}
          />
        )}
        {kind === "bars" && <BarFields {...{ figure, edit, s }} />}
      </Group>
    </>
  );
}

function CurveFields({
  figure,
  edit,
  focusKey,
  s,
  curve,
}: Omit<Props, "item"> & { s: Series; curve: Curve }) {
  return (
    <>
      {curve.formula === null ? (
        <CodeField label="Function" value={s.y.value} edit={edit} />
      ) : (
        <TypedBox
          label={`Formula with ${curve.variable}`}
          code={s.y.value.code}
          shown={curve.formula}
          focusKey={focusKey}
          hint={`Such as ${curve.variable}^2 / 4, sin(2${curve.variable}) or sqrt(${curve.variable})`}
          problem="This formula is not complete yet, or has a name in it that is not known."
          read={(t) => setFormula(s, t)?.[0]?.insert ?? null}
          onChange={(_, t) => edit(setFormula(s, t) ?? [], true)}
        />
      )}
      <div className="flex gap-2">
        <NumberField
          label="From"
          value={curve.from}
          onChange={(from) => from && edit(setRange(figure, s, { from }), true)}
        />
        <NumberField
          label="To"
          value={curve.to}
          onChange={(to) => to && edit(setRange(figure, s, { to }), true)}
        />
      </div>
    </>
  );
}

/** Width and pattern. The color is an option of its own, because marks have it too. */
function LineFields({
  value,
  onChange,
}: {
  value: Value | undefined;
  onChange: (code: string | null) => void;
}) {
  const stroke = readStroke(value);
  const now = stroke && stroke !== "own" ? stroke : { paint: null, thickness: null, dash: null };
  const width = stroke === null ? "none" : stroke === "own" ? null : (now.thickness ?? "");
  return (
    <div className="flex gap-2">
      <Pick
        label="Line"
        value={width}
        options={{
          none: "None",
          ...WIDTHS,
          ...(now.thickness && !(now.thickness in WIDTHS)
            ? { [now.thickness]: now.thickness }
            : {}),
        }}
        onChange={(w) =>
          onChange(w === "none" ? "none" : strokeCode({ ...now, thickness: w || null }))
        }
      />
      <Pick
        label="Pattern"
        value={
          stroke === "own" ? null : now.dash === null ? "" : now.dash in DASHES ? now.dash : null
        }
        options={DASHES}
        onChange={(d) => onChange(strokeCode({ ...now, dash: d || null }))}
      />
    </div>
  );
}

function BarFields({ figure, edit, s }: Omit<Props, "item" | "focusKey"> & { s: Series }) {
  const width = named(s.call, "width");
  const offset = named(s.call, "offset");
  const share = number(width, "%");
  return (
    <>
      <div className="flex gap-2">
        <NumberBox
          label="Width"
          step={0.1}
          min={0}
          value={width ? (share === null ? number(width) : share / 100) : 0.8}
          onChange={(n) => edit(setArg(figure.text, s.call, "width", n ? `${n}` : null))}
        />
        <NumberBox
          label="Shift"
          step={0.1}
          value={offset ? number(offset) : 0}
          onChange={(n) => edit(setArg(figure.text, s.call, "offset", n ? `${n}` : null))}
        />
      </div>
      <p className="text-[13px] text-muted">
        For two bars side by side, make both 0.4 wide and shift them by -0.2 and 0.2.
      </p>
    </>
  );
}

// ── The plot as a whole ──────────────────────────────────────────────────

const CM = 72 / 2.54;
function PlotSettings({ figure, edit }: Props) {
  const { call } = figure;
  const arg = (name: string) => named(call, name);
  const set = (name: string, code: string | null, typing = false) =>
    edit(setOption(figure, name, code), typing);
  const names = readNames(arg("xaxis"));
  const nameLines = names?.map((n) => markupOf(n));
  const full = arg("width")?.code === "100%";
  const size = (name: string, usual: number) => {
    const v = arg(name);
    const pt = points(v);
    return v ? pt && pt / CM : usual;
  };
  const grid = arg("grid");
  const labelled = figure.items.some((i) => i.call && named(i.call, "label"));
  return (
    <>
      <Group title="Text">
        {(
          [
            ["title", "Title"],
            ["xlabel", "x axis"],
            ["ylabel", "y axis"],
          ] as const
        ).map(([name, label]) => (
          <ContentField
            key={name}
            label={label}
            value={arg(name)}
            onChange={(code) => set(name, code, true)}
          />
        ))}
      </Group>
      <Group title="Axes">
        {(["x", "y"] as const).map((axis) => {
          const limits = readLimits(arg(`${axis}lim`));
          const scale = arg(`${axis}scale`);
          return (
            <div key={axis} className="flex gap-2">
              {limits !== "own" &&
                ([0, 1] as const).map((n) => (
                  <NumberField
                    key={n}
                    label={`${axis} ${n ? "to" : "from"}`}
                    value={limits[n]}
                    placeholder="Auto"
                    onChange={(code) => {
                      const next: [string | null, string | null] = [...limits];
                      next[n] = code;
                      set(`${axis}lim`, limitsCode(next), true);
                    }}
                  />
                ))}
              <Pick
                label="Scale"
                value={
                  !scale || scale.code === "auto" || scale.code === '"linear"'
                    ? ""
                    : scale.code === '"log"'
                      ? "log"
                      : null
                }
                options={{ "": "Linear", log: "Log" }}
                onChange={(v) => set(`${axis}scale`, v ? `"${v}"` : null)}
              />
            </div>
          );
        })}
        {nameLines?.every((n) => n !== null) && (
          <TextBox
            label="Names on the x axis"
            lines={2}
            value={nameLines.join("\n")}
            hint="Instead of the numbers 0, 1, 2 and so on. One per line."
            onChange={(t) => {
              const codes = t.trim() ? t.trimEnd().split("\n").map(contentOf) : [];
              if (codes.includes(null)) return false;
              set("xaxis", namesCode(arg("xaxis"), codes as string[]), true);
              return true;
            }}
          />
        )}
      </Group>
      <Group title="Look">
        <Pick
          label="Legend"
          value={readLegend(arg("legend"))}
          options={LEGENDS}
          onChange={(v) => set("legend", legendCode(arg("legend"), v))}
        />
        {!labelled && figure.items.length > 0 && (
          <p className="text-[13px] text-muted">
            The legend appears once the data has a name. Choose the data to give it one.
          </p>
        )}
        {(!grid || grid.type === "word") && (
          <Check
            label="Grid lines"
            value={grid?.code !== "none"}
            onChange={(on) => set("grid", on ? null : "none")}
          />
        )}
        <Check
          label="As wide as the text"
          value={full}
          onChange={(on) => set("width", on ? "100%" : "10cm")}
        />
        <div className="flex gap-2">
          {!full && (
            <NumberBox
              label="Width"
              unit="cm"
              min={0.5}
              value={size("width", 6)}
              onChange={(n) => set("width", `${n}cm`)}
            />
          )}
          <NumberBox
            label="Height"
            unit="cm"
            min={0.5}
            value={size("height", 4)}
            onChange={(n) => set("height", `${n}cm`)}
          />
        </div>
      </Group>
    </>
  );
}

// ── Fields ───────────────────────────────────────────────────────────────

function ContentField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Value | undefined;
  onChange: (code: string | null) => void;
}) {
  const markup = markupOf(value);
  // More than text, such as a label with options of its own.
  if (markup === null) return null;
  return (
    <TextBox
      label={label}
      value={markup}
      onChange={(t) => {
        const code = t.trim() ? contentOf(t) : null;
        if (t.trim() && code === null) return false;
        onChange(code);
        return true;
      }}
    />
  );
}

/** A value that is worked out in the code. */
function CodeField({
  label,
  value,
  edit,
}: {
  label: string;
  value: Value;
  edit: PanelProps["edit"];
}) {
  return (
    <TextBox
      label={`${label} (code)`}
      value={value.code}
      mono
      problem="This is not complete Typst code yet."
      onChange={(t) => {
        if (!isExpression(t)) return false;
        edit([{ from: value.from, to: value.to, insert: t }], true);
        return true;
      }}
    />
  );
}

/** Text that becomes code. It stays as it was typed, even if the code would be shown differently. */
function TypedBox({
  code,
  shown,
  read,
  onChange,
  ...box
}: {
  label: string;
  code: string;
  shown: string;
  read: (text: string) => string | null;
  onChange: (code: string, text: string) => void;
  hint?: string;
  problem?: string;
  focusKey?: number;
  placeholder?: string;
}) {
  const [typed, setTyped] = useState<{ text: string; code: string } | null>(null);
  return (
    <TextBox
      {...box}
      value={typed?.code === code ? typed.text : shown}
      onChange={(text) => {
        const next = read(text);
        if (next === null) return false;
        setTyped({ text, code: next });
        if (next !== code) onChange(next, text);
        return true;
      }}
    />
  );
}

/** A number, also as "2pi" or "1/3". Nothing means automatic, where that is possible. */
function NumberField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  /** As code. */
  value: string | null;
  onChange: (code: string | null) => void;
  placeholder?: string;
}) {
  return (
    <div className="min-w-0 flex-1">
      <TypedBox
        label={label}
        code={value ?? ""}
        shown={value === null ? "" : (numberText(value) ?? value)}
        problem="Not a number"
        {...(placeholder ? { placeholder } : {})}
        read={(t) => (t.trim() ? numberCode(t) : placeholder ? "" : null)}
        onChange={(code) => onChange(code || null)}
      />
    </div>
  );
}

/** Longer tables are only shown up to here. */
const SHOWN = 200;

function Table({ s, rows, edit }: { s: Series; rows: Row[]; edit: Props["edit"] }) {
  const id = useId();
  const shown = Math.min(rows.length + 1, SHOWN);
  const focus = (row: number, column: number) =>
    document.getElementById(`${id}-${row}-${column}`)?.focus();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-[1fr_1fr_1.75rem] gap-x-1 gap-y-1 pointer-coarse:grid-cols-[1fr_1fr_2.75rem]">
        <span className="px-2 text-[13px] font-medium text-muted">x</span>
        <span className="px-2 text-[13px] font-medium text-muted">y</span>
        <span />
        {Array.from({ length: shown }, (_, r) => (
          <TableRow
            // biome-ignore lint/suspicious/noArrayIndexKey: a row is known by its number
            key={r}
            id={`${id}-${r}`}
            row={r}
            cells={rows[r] ?? null}
            onChange={(column, code) => edit(setCell(s, r, column, code), true)}
            onPaste={(column, table) => edit(setRows(s, paste(rows, table, r, column)))}
            onEnter={(column) => focus(r + 1, column)}
            onRemove={() =>
              edit(
                setRows(
                  s,
                  rows.filter((_, i) => i !== r),
                ),
              )
            }
          />
        ))}
      </div>
      <p className="text-[13px] text-muted">
        {rows.length >= SHOWN
          ? `The first ${SHOWN} of ${rows.length} rows. The others are in the code.`
          : "Cells from a spreadsheet can be pasted here."}
      </p>
    </div>
  );
}

function TableRow({
  id,
  row,
  cells,
  onChange,
  onPaste,
  onEnter,
  onRemove,
}: {
  id: string;
  row: number;
  /** Null for the empty row at the end. */
  cells: [string, string] | null;
  onChange: (column: 0 | 1, code: string) => void;
  onPaste: (column: 0 | 1, table: string[][]) => void;
  onEnter: (column: 0 | 1) => void;
  onRemove: () => void;
}) {
  return (
    <>
      {([0, 1] as const).map((c) => (
        <Cell
          key={c}
          id={`${id}-${c}`}
          label={`${c ? "y" : "x"}, row ${row + 1}`}
          code={cells?.[c] ?? EMPTY}
          onChange={(code) => onChange(c, code)}
          onPaste={(table) => onPaste(c, table)}
          onEnter={() => onEnter(c)}
        />
      ))}
      {cells ? (
        <IconButton
          label={`Remove row ${row + 1}`}
          onPress={onRemove}
          className="size-7 self-center text-muted pointer-coarse:size-11"
        >
          <X className="size-3.5" />
        </IconButton>
      ) : (
        <span />
      )}
    </>
  );
}

function Cell({
  id,
  label,
  code,
  onChange,
  onPaste,
  onEnter,
}: {
  id: string;
  label: string;
  code: string;
  onChange: (code: string) => void;
  onPaste: (table: string[][]) => void;
  onEnter: () => void;
}) {
  /** Only while the cell has the focus. */
  const [text, setText] = useState<string | null>(null);
  const read = (t: string) => (t.trim() ? numberCode(t) : EMPTY);
  const bad = text !== null && read(text) === null;
  return (
    <input
      id={id}
      aria-label={label}
      aria-invalid={bad || undefined}
      autoComplete="off"
      enterKeyHint="next"
      value={text ?? (code === EMPTY ? "" : (numberText(code) ?? code))}
      onChange={(e) => {
        setText(e.target.value);
        const next = read(e.target.value);
        if (next !== null && next !== code) onChange(next);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        onEnter();
      }}
      onPaste={(e) => {
        const pasted = e.clipboardData.getData("text/plain");
        if (!/[\t\n;]/.test(pasted.trim())) return;
        const table = readTable(pasted);
        e.preventDefault();
        if (!table.length) return;
        setText(null);
        onPaste(table);
      }}
      onBlur={() => setText(null)}
      className={cx(
        "h-8 w-full min-w-0 rounded-control border border-line bg-raised px-2 text-base tabular-nums aria-invalid:border-magenta sm:text-sm pointer-coarse:h-11",
      )}
    />
  );
}
