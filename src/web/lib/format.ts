const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "short" });
const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" });
const dayYear = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
  year: "numeric",
});
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export const time = (iso: string) => clock.format(new Date(iso));

export function ago(iso: string, now = Date.now()) {
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  if (s > -60) return "just now";
  if (s > -3600) return relative.format(Math.round(s / 60), "minute");
  if (s > -86_400) return relative.format(Math.round(s / 3600), "hour");
  if (s > -7 * 86_400) return relative.format(Math.round(s / 86_400), "day");
  return date(iso);
}
export function date(iso: string) {
  const d = new Date(iso);
  return (d.getFullYear() === new Date().getFullYear() ? day : dayYear).format(d);
}
export function dayName(iso: string) {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date()) - start(d)) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : date(iso);
}
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0]?.toUpperCase())
    .filter((_, i, all) => i === 0 || i === all.length - 1)
    .join("");

/** Spot colors for people: readable as a cursor on light and dark paper. */
const SPOTS = [
  "#c2410c",
  "#7c3aed",
  "#15803d",
  "#b45309",
  "#be185d",
  "#0369a1",
  "#4d7c0f",
  "#a21caf",
];
export function personColor(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return SPOTS[h % SPOTS.length] as string;
}
