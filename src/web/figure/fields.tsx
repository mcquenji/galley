import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Radio, RadioGroup } from "react-aria-components";
import { cx } from "../ui/controls";
import { css, type Swatch } from "./colors";

/** The parts of the panels beside the canvas. */

export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t border-line px-4 py-4 first:border-t-0">
      {title && <h3 className="text-sm font-bold">{title}</h3>}
      {children}
    </section>
  );
}

const INPUT =
  "w-full min-w-0 rounded-control border border-line bg-raised px-2.5 text-base sm:text-sm outline-offset-0";
const LABEL = "text-[13px] font-medium text-muted";

/** Text that is written to the source as it is typed, as long as it makes sense there. */
export function TextBox({
  label,
  value,
  onChange,
  lines = 1,
  mono,
  hint,
  problem,
  focusKey,
  placeholder,
}: {
  label: string;
  value: string;
  /** False if the text cannot be used like this. */
  onChange: (text: string) => boolean;
  lines?: number;
  mono?: boolean;
  hint?: ReactNode;
  problem?: string;
  /** Takes the focus whenever this changes to something else than 0. */
  focusKey?: number;
  placeholder?: string;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(value);
  const [bad, setBad] = useState(false);
  const sent = useRef(value);
  useEffect(() => {
    // Changed by an undo, or by someone else.
    if (value === sent.current) return;
    sent.current = value;
    setText(value);
    setBad(false);
  }, [value]);
  useEffect(() => {
    if (!focusKey) return;
    field.current?.focus();
    field.current?.select();
  }, [focusKey]);
  const rows = Math.max(lines, Math.min(10, text.split("\n").length));
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <textarea
        ref={field}
        id={id}
        rows={rows}
        value={text}
        placeholder={placeholder}
        spellCheck={false}
        aria-invalid={bad || undefined}
        aria-describedby={bad || hint ? `${id}-note` : undefined}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          const before = sent.current;
          sent.current = next;
          const ok = onChange(next);
          if (!ok) sent.current = before;
          setBad(!ok);
        }}
        onBlur={() => {
          if (!bad) return;
          setText(value);
          setBad(false);
        }}
        className={cx(
          INPUT,
          "resize-none py-1.5 leading-snug aria-invalid:border-magenta pointer-coarse:py-2.5",
          mono && "font-mono sm:text-[13px]",
        )}
      />
      {(bad || hint) && (
        <p id={`${id}-note`} className={cx("text-[13px]", bad ? "text-magenta" : "text-muted")}>
          {bad ? (problem ?? "This is not complete Typst markup yet.") : hint}
        </p>
      )}
    </div>
  );
}

export function NumberBox({
  label,
  value,
  onChange,
  step = 0.5,
  min,
  unit,
}: {
  label: string;
  value: number | null;
  onChange: (n: number) => void;
  step?: number;
  min?: number;
  unit?: string;
}) {
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? "" : String(Number(value.toFixed(3))));
  const send = (t: string) => {
    const n = Number(t.replace(",", "."));
    if (t.trim() && Number.isFinite(n) && (min === undefined || n >= min) && n !== value)
      onChange(n);
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>
        {label}
        {unit && ` (${unit})`}
      </label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        step={step}
        min={min}
        value={shown}
        onChange={(e) => {
          setText(e.target.value);
          send(e.target.value);
        }}
        onBlur={() => setText(null)}
        className={cx(INPUT, "h-9 tabular-nums pointer-coarse:h-11")}
      />
    </div>
  );
}

export function Pick({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  /** Null if the source says something this list does not have. */
  value: string | null;
  options: [string, string][] | Record<string, string>;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const list = Array.isArray(options) ? options : Object.entries(options);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <select
        id={id}
        value={value ?? "\u0000"}
        onChange={(e) => onChange(e.target.value)}
        className={cx(INPUT, "h-9 pr-1 pointer-coarse:h-11")}
      >
        {value === null && (
          <option value={"\u0000"} disabled>
            Set in the code
          </option>
        )}
        {list.map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}

/** A row of pictures, of which one is chosen. */
export function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | null;
  options: { id: string; name: string; icon: ReactNode }[];
  onChange: (id: string) => void;
}) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onChange={onChange}
      orientation="horizontal"
      className="flex flex-col gap-1"
    >
      <span className={LABEL}>{label}</span>
      <div className="flex flex-wrap gap-1">
        {options.map((o) => (
          <Radio
            key={o.id}
            value={o.id}
            aria-label={o.name}
            className="grid h-9 min-w-9 cursor-pointer place-items-center rounded-control border border-transparent px-1 text-muted hover:bg-hover selected:border-cyan selected:bg-cyan-tint selected:text-ink focus-visible:outline-2 pointer-coarse:h-11 pointer-coarse:min-w-11"
          >
            <span title={o.name}>{o.icon}</span>
          </Radio>
        ))}
      </div>
    </RadioGroup>
  );
}

export function Colors({
  label,
  value,
  none,
  usual,
  swatches,
  onChange,
}: {
  label: string;
  /** Code of the color. Null: none, or the usual one. */
  value: string | null;
  /** What it means if there is no color. */
  none: string;
  /** Without a color of its own, it takes the one that all others have. */
  usual?: boolean;
  swatches: Swatch[];
  onChange: (code: string | null) => void;
}) {
  const own = value !== null && !swatches.some((s) => s.code === value);
  const shown = value === null ? null : css(value);
  const dot =
    "grid size-7 cursor-pointer place-items-center rounded-full border border-[rgb(16_38_46/0.25)] pointer-coarse:size-9 aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-cyan";
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className={cx(LABEL, "mb-1.5")}>{label}</legend>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={value === null}
          title={none}
          aria-label={none}
          onClick={() => onChange(null)}
          className={cx(dot, "bg-white text-[13px] font-semibold text-[#10262e]")}
        >
          {usual ? (
            "A"
          ) : (
            <svg viewBox="0 0 20 20" className="size-full" aria-hidden="true">
              <path d="M3.5 16.5l13-13" stroke="#bd1559" strokeWidth="1.5" />
            </svg>
          )}
        </button>
        {swatches.map((s) => (
          <button
            key={s.code}
            type="button"
            aria-pressed={value === s.code}
            title={s.name}
            aria-label={s.name}
            onClick={() => onChange(s.code)}
            style={{ background: css(s.code) ?? "" }}
            className={dot}
          />
        ))}
        <label
          title="Another color"
          className={cx(
            dot,
            "relative overflow-hidden",
            own && "outline-2 outline-offset-2 outline-cyan",
          )}
          style={{
            background:
              own && shown
                ? shown
                : "conic-gradient(#ff4136,#ffdc00,#2ecc40,#0074d9,#b10dc9,#ff4136)",
          }}
        >
          <span className="sr-only">Another color for {label.toLowerCase()}</span>
          <input
            type="color"
            value={/^#[0-9a-f]{6}$/i.test(shown ?? "") ? (shown ?? "#000000") : "#4488aa"}
            onChange={(e) => onChange(`rgb("${e.target.value}")`)}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
      </div>
    </fieldset>
  );
}

export function Check({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-sm pointer-coarse:min-h-11">
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 accent-(--cyan)"
      />
      {label}
    </label>
  );
}
