import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Button as AriaButton, MenuTrigger } from "react-aria-components";
import { MenuList } from "./controls";

export interface ContextMenuState<T> {
  at: { x: number; y: number; on: T } | null;
  /** For `onContextMenu`. `on` is what the menu is about. */
  open: (e: MouseEvent | ReactMouseEvent, on: T) => void;
  /** Opens it at a place in the window. */
  show: (x: number, y: number, on: T) => void;
  close: () => void;
}

/** The menu of a right click, or of holding a finger on something. */
export function useContextMenu<T>(): ContextMenuState<T> {
  const [at, setAt] = useState<ContextMenuState<T>["at"]>(null);
  const actions = useMemo(() => {
    const show = (x: number, y: number, on: T) => setAt({ x, y, on });
    return {
      show,
      close: () => setAt(null),
      open: (e: MouseEvent | ReactMouseEvent, on: T) => {
        const target = e.target as Element;
        // React also passes on what happens in dialogs and menus that belong to an element.
        if (!(e.currentTarget as Element).contains(target)) return;
        // The browser's own menu can paste into fields, and Shift always leads to it.
        if (target.closest("input, textarea") || (e.shiftKey && e.button === 2)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.clientX || e.clientY) return show(e.clientX, e.clientY, on);
        // The menu key has no place of its own in some browsers.
        const box = target.getBoundingClientRect();
        show(box.left + 8, box.bottom, on);
      },
    };
  }, []);
  return { at, ...actions };
}

/** Shows the menu while it is open. Belongs beside the element, in the same dialog if there is one. */
export function ContextMenu<T>({
  menu,
  label = "Options",
  children,
}: {
  menu: ContextMenuState<T>;
  label?: string;
  children: (on: T) => ReactNode;
}) {
  const { at, close } = menu;
  const isOpen = at !== null;
  useEffect(() => {
    if (!isOpen) return;
    // A right click elsewhere closes this menu and opens the one over there. Everything
    // else is inert until then, so the page itself has to listen.
    const again = (e: MouseEvent) => {
      if (e.shiftKey && e.button === 2) return close();
      e.preventDefault();
      e.stopPropagation();
      if ((e.target as Element).closest("[role=menu]")) return;
      const { clientX, clientY, button } = e;
      close();
      requestAnimationFrame(() =>
        document.elementFromPoint(clientX, clientY)?.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX,
            clientY,
            button,
          }),
        ),
      );
    };
    document.addEventListener("contextmenu", again, true);
    return () => document.removeEventListener("contextmenu", again, true);
  }, [isOpen, close]);
  if (!at) return null;
  return (
    <MenuTrigger isOpen onOpenChange={(open) => !open && close()}>
      <AriaButton
        aria-label={label}
        excludeFromTabOrder
        style={{ left: at.x, top: at.y }}
        className="pointer-events-none fixed size-0"
      />
      <MenuList label={label} offset={2}>
        {children(at.on)}
      </MenuList>
    </MenuTrigger>
  );
}
