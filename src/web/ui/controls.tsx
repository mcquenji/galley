import { Check, X } from "lucide-react";
import type { ReactNode } from "react";
import {
  Button as AriaButton,
  type ButtonProps as AriaButtonProps,
  Dialog,
  FieldError,
  Heading,
  Input,
  Label,
  Menu,
  MenuItem,
  type MenuItemProps,
  type MenuProps,
  Modal,
  ModalOverlay,
  Popover,
  Separator,
  Text,
  TextField,
  type TextFieldProps,
  UNSTABLE_Toast as Toast,
  UNSTABLE_ToastContent as ToastContent,
  UNSTABLE_ToastQueue as ToastQueue,
  UNSTABLE_ToastRegion as ToastRegion,
  Tooltip,
  TooltipTrigger,
} from "react-aria-components";
import { initials, personColor } from "../lib/format";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

const BUTTON = {
  primary: "bg-cyan text-cyan-ink font-semibold hover:brightness-110 pressed:brightness-90",
  plain: "border border-line bg-raised font-medium hover:bg-hover",
  quiet: "font-medium hover:bg-hover",
  danger: "bg-magenta text-cyan-ink font-semibold hover:brightness-110",
};

export function Button({
  look = "plain",
  className,
  ...props
}: Omit<AriaButtonProps, "className"> & { look?: keyof typeof BUTTON; className?: string }) {
  return (
    <AriaButton
      {...props}
      className={cx(
        "inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-control px-3.5 text-sm whitespace-nowrap transition-[background,filter] disabled:opacity-50 pointer-coarse:h-11 [&_svg]:size-4",
        BUTTON[look],
        className,
      )}
    />
  );
}

/** A square button with an icon. The label is its tooltip and its name. */
export function IconButton({
  label,
  className,
  isActive,
  children,
  ...props
}: Omit<AriaButtonProps, "className" | "children"> & {
  label: string;
  className?: string;
  isActive?: boolean;
  children: ReactNode;
}) {
  return (
    <TooltipTrigger delay={500} closeDelay={0}>
      <AriaButton
        {...props}
        aria-label={label}
        {...(isActive === undefined ? {} : { "aria-pressed": isActive })}
        className={cx(
          "inline-grid size-9 shrink-0 place-items-center rounded-control transition-colors disabled:opacity-40 pointer-coarse:size-11 [&_svg]:size-[18px]",
          isActive ? "bg-cyan-tint text-ink" : "text-muted hover:bg-hover hover:text-ink",
          className,
        )}
      >
        {children}
      </AriaButton>
      <Tooltip
        offset={6}
        className="pop rounded-md bg-ink px-2 py-1 text-xs font-medium text-surface pointer-coarse:hidden"
      >
        {label}
      </Tooltip>
    </TooltipTrigger>
  );
}

export function Field({
  label,
  hint,
  error,
  placeholder,
  hideLabel,
  className,
  ...props
}: Omit<TextFieldProps, "className"> & {
  label: string;
  hint?: string;
  error?: string | null;
  placeholder?: string;
  hideLabel?: boolean;
  className?: string;
}) {
  return (
    <TextField
      {...props}
      isInvalid={Boolean(error)}
      className={cx("flex flex-col gap-1.5", className)}
    >
      <Label className={hideLabel ? "sr-only" : "text-sm font-semibold"}>{label}</Label>
      <Input
        placeholder={placeholder}
        className="h-10 w-full rounded-control border border-line bg-raised px-3 text-base outline-offset-0 placeholder:text-muted invalid:border-magenta pointer-coarse:h-11 sm:text-sm"
      />
      {hint && !error && (
        <Text slot="description" className="text-[13px] text-muted">
          {hint}
        </Text>
      )}
      <FieldError className="text-[13px] text-magenta">{error}</FieldError>
    </TextField>
  );
}

const SIZES = { sm: "sm:max-w-md", md: "sm:max-w-xl", lg: "sm:max-w-4xl" };

/** A dialog: a sheet from below on phones, a panel in the middle elsewhere. */
export function Sheet({
  title,
  isOpen,
  onClose,
  size = "sm",
  children,
}: {
  title: string;
  isOpen: boolean;
  onClose: () => void;
  size?: keyof typeof SIZES;
  children: ReactNode;
}) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={(open) => !open && onClose()}
      isDismissable
      className="fixed inset-0 z-50 flex items-end justify-center bg-[rgb(6_20_26/0.5)] sm:items-center sm:p-6"
    >
      <Modal
        className={cx(
          "pop flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-surface shadow-2xl sm:max-h-[86dvh] sm:rounded-panel",
          SIZES[size],
        )}
      >
        <Dialog className="flex min-h-0 flex-1 flex-col outline-none">
          <div className="flex items-center justify-between gap-3 pt-4 pr-3 pl-5">
            <Heading slot="title" className="min-w-0 truncate text-lg font-bold">
              {title}
            </Heading>
            <IconButton label="Close" onPress={onClose}>
              <X />
            </IconButton>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {children}
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

export function MenuList<T extends object>(
  props: MenuProps<T> & { label: string; offset?: number },
) {
  const { label, offset = 8, ...rest } = props;
  return (
    <Popover
      offset={offset}
      className="pop min-w-52 overflow-auto rounded-lg border border-line bg-raised p-1 shadow-xl outline-none"
    >
      <Menu {...rest} aria-label={label} className="outline-none" />
    </Popover>
  );
}

export function Item({
  icon,
  danger,
  hint,
  children,
  ...props
}: Omit<MenuItemProps, "children" | "className"> & {
  icon?: ReactNode;
  danger?: boolean;
  hint?: string;
  children: string;
}) {
  return (
    <MenuItem
      {...props}
      textValue={children}
      className={cx(
        "flex cursor-pointer items-center gap-2.5 rounded-control px-2.5 py-1.5 text-sm outline-none focus:bg-hover disabled:cursor-default disabled:opacity-45 pointer-coarse:py-3 [&_svg]:size-4 [&_svg]:shrink-0",
        danger && "text-magenta",
      )}
    >
      {({ isSelected, selectionMode }) => (
        <>
          {selectionMode !== "none" ? (
            <span className="size-4">{isSelected && <Check />}</span>
          ) : (
            icon
          )}
          <span className="flex-1">{children}</span>
          {hint && <span className="text-xs text-muted">{hint}</span>}
        </>
      )}
    </MenuItem>
  );
}

export const MenuLine = () => <Separator className="my-1 h-px bg-line" />;

export function Avatar({
  person,
  size = "md",
}: {
  person: { id: string; name: string };
  size?: "sm" | "md";
}) {
  return (
    <span
      title={person.name}
      style={{ background: personColor(person.id) }}
      className={cx(
        "grid shrink-0 place-items-center rounded-full font-semibold text-white select-none",
        size === "sm" ? "size-6 text-[10px]" : "size-8 text-xs",
      )}
    >
      {initials(person.name)}
    </span>
  );
}

/**
 * Galley's mark, and its compile status: the color plates are in register when
 * the page is up to date, and drift apart while it is being set or broken.
 */
export function Register({
  state = "logo",
  className,
}: {
  /** "logo" is the mark by itself, a hair out of register so its colors show. */
  state?: "logo" | "good" | "working" | "error" | "warning";
  className?: string;
}) {
  const plate = (
    <>
      <circle cx="12" cy="12" r="5" />
      <path d="M12 2.5v19M2.5 12h19" />
    </>
  );
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      data-state={state}
      className={cx("register shrink-0 overflow-visible", className ?? "size-5")}
      fill="none"
      strokeWidth="1.7"
    >
      <g className="plate y">{plate}</g>
      <g className="plate c">{plate}</g>
      <g className="plate m">{plate}</g>
      <g className="plate k">{plate}</g>
    </svg>
  );
}

export function Notice({
  children,
  tone = "error",
}: {
  children: ReactNode;
  tone?: "error" | "warning";
}) {
  return (
    <p
      role="alert"
      className={cx(
        "rounded-control px-3 py-2 text-sm whitespace-pre-wrap",
        tone === "error" ? "bg-magenta-tint text-magenta" : "bg-yellow-tint text-yellow",
      )}
    >
      {children}
    </p>
  );
}

interface Message {
  text: string;
  tone: "info" | "error";
}
const queue = new ToastQueue<Message>({ maxVisibleToasts: 3 });
export const toast = (text: string, tone: Message["tone"] = "info") =>
  void queue.add({ text, tone }, { timeout: tone === "error" ? 9_000 : 5_000 });

/** Copies a text, and says whether that worked. */
export async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast("The browser did not allow copying.", "error");
  }
}

export function Toasts() {
  return (
    <ToastRegion
      queue={queue}
      className="fixed inset-x-3 bottom-[max(4.5rem,env(safe-area-inset-bottom))] z-[60] mx-auto flex max-w-md flex-col gap-2 outline-none sm:right-5 sm:bottom-5 sm:left-auto sm:mx-0"
    >
      {({ toast: t }) => (
        <Toast
          toast={t}
          className={cx(
            "flex items-start gap-3 rounded-lg px-4 py-3 text-sm font-medium shadow-xl",
            t.content.tone === "error" ? "bg-magenta text-cyan-ink" : "bg-ink text-surface",
          )}
        >
          <ToastContent className="min-w-0 flex-1 whitespace-pre-wrap break-words">
            {t.content.text}
          </ToastContent>
          <AriaButton
            slot="close"
            aria-label="Dismiss"
            className="-mr-1 opacity-70 hover:opacity-100"
          >
            <X className="size-4" />
          </AriaButton>
        </Toast>
      )}
    </ToastRegion>
  );
}
