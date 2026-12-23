import { useSyncExternalStore } from "react";

/**
 * The file that is being dragged out of the file list. The browser only tells
 * what it is once it is dropped, but the places it can go to have to know before.
 */
let path: string | null = null;
const listeners = new Set<() => void>();

function set(next: string | null) {
  if (path === next) return;
  path = next;
  for (const l of listeners) l();
}
export const dragged = {
  get: () => path,
  start(next: string) {
    // Changing the page while the drag starts would cancel it in Chrome.
    setTimeout(() => set(next));
    const end = () => {
      setTimeout(() => set(null));
      for (const e of ENDS) window.removeEventListener(e, end, true);
    };
    for (const e of ENDS) window.addEventListener(e, end, true);
  },
};
/** The pointer is for a row that someone else removed meanwhile, which never hears of the end. */
const ENDS = ["dragend", "drop", "pointerdown", "pointerup"];

export const useDragged = () =>
  useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, dragged.get);
