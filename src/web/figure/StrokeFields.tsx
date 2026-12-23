import type { Value } from "./code";
import { LINE_COLORS, readStroke, type Stroke, strokeCode } from "./colors";
import { Colors, Pick } from "./fields";

const WIDTHS: Record<string, string> = {
  "": "Normal",
  "0.4pt": "Thin",
  "1.5pt": "Thick",
  "2.5pt": "Very thick",
};
const DASHES: Record<string, string> = { "": "Solid", dashed: "Dashed", dotted: "Dotted" };
const EMPTY: Stroke = { paint: null, thickness: null, dash: null };

/** Color, width and pattern of a line. */
export function StrokeFields({
  label,
  value,
  onChange,
  none,
  dashes = true,
}: {
  label: string;
  value: Value | undefined;
  /** Null: nothing special. */
  onChange: (code: string | null) => void;
  /** Whether the line can be left out. */
  none?: boolean;
  dashes?: boolean;
}) {
  const stroke = readStroke(value);
  const now = stroke && stroke !== "own" ? stroke : EMPTY;
  const set = (patch: Partial<Stroke>) => onChange(strokeCode({ ...now, ...patch }));
  const { thickness, dash } = now;
  const width = stroke === null ? "none" : stroke === "own" ? null : (thickness ?? "");
  return (
    <>
      <Colors
        label={`${label} color`}
        value={stroke === "own" ? "own" : now.paint}
        none="Automatic color"
        usual
        swatches={LINE_COLORS}
        onChange={(paint) => set({ paint })}
      />
      <div className="flex gap-2">
        <Pick
          label={`${label} width`}
          value={width}
          options={{
            ...(none ? { none: "None" } : {}),
            ...WIDTHS,
            ...(thickness && !(thickness in WIDTHS) ? { [thickness]: thickness } : {}),
          }}
          onChange={(w) => (w === "none" ? onChange("none") : set({ thickness: w || null }))}
        />
        {dashes && (
          <Pick
            label="Pattern"
            value={dash === null ? "" : dash in DASHES ? dash : null}
            options={DASHES}
            onChange={(d) => set({ dash: d || null })}
          />
        )}
      </div>
    </>
  );
}
