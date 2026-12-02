import * as React from "react";
import { clsx } from "clsx";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Info,
  Loader2,
  X,
} from "lucide-react";
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { useLifeAdmin } from "../lib/store";

/* -------------------------------------------------------------------------- */
/* Buttons                                                                     */
/* -------------------------------------------------------------------------- */

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "soft";
type ButtonSize = "sm" | "md" | "lg";

const buttonBase =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium transition-colors select-none disabled:opacity-50 disabled:pointer-events-none";

const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    "bg-brand text-white shadow-xs hover:bg-brand-hover active:translate-y-px dark:text-[#14141a]",
  secondary:
    "border border-line-strong bg-surface text-ink shadow-xs hover:bg-elevated active:translate-y-px",
  ghost: "text-muted hover:bg-elevated hover:text-ink",
  danger: "bg-danger text-white hover:opacity-90 shadow-xs",
  soft: "bg-brand-soft text-brand hover:opacity-90",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "h-8 px-2.5 text-sm",
  md: "h-9.5 min-h-[38px] px-3.5 text-sm sm:h-9",
  lg: "h-11 px-5 text-base",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export function Button({
  variant = "secondary",
  size = "md",
  loading,
  className,
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      className={clsx(buttonBase, buttonVariants[variant], buttonSizes[size], className)}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: ButtonVariant;
  size?: "sm" | "md";
}

export function IconButton({ label, variant = "ghost", size = "md", className, children, ...props }: IconButtonProps) {
  return (
    <button
      aria-label={label}
      title={label}
      className={clsx(
        buttonBase,
        buttonVariants[variant],
        size === "sm" ? "size-8" : "size-9 min-h-[38px] min-w-[38px]",
        "shrink-0 p-0",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Form controls                                                               */
/* -------------------------------------------------------------------------- */

const controlClass =
  "w-full rounded-md border border-line-strong bg-surface px-3 text-base text-ink placeholder:text-faint transition-colors hover:border-faint/60 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:opacity-60 sm:text-sm";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return <input ref={ref} className={clsx(controlClass, "h-10 sm:h-9", className)} {...props} />;
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return <textarea ref={ref} className={clsx(controlClass, "min-h-[84px] py-2 leading-6", className)} {...props} />;
  },
);

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        className={clsx(controlClass, "h-10 appearance-none pr-9 sm:h-9", className)}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-faint"
        aria-hidden
      />
    </div>
  );
}

interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}

export function Field({ label, htmlFor, hint, error, required, children, className }: FieldProps) {
  // Hint/error ids only exist when the field has an id to derive them from.
  const hintId = htmlFor ? `${htmlFor}-hint` : undefined;
  const errorId = htmlFor ? `${htmlFor}-error` : undefined;
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(" ");
  // Only a single host element can receive the forwarded aria props. Fragments,
  // arrays of children and text nodes are rendered untouched: cloning them
  // would warn and attach the attributes to a node that cannot accept them.
  const canForward =
    React.isValidElement(children) && children.type !== React.Fragment;
  let enhanced: ReactNode = children;
  if (canForward) {
    const element = children as React.ReactElement<{
      "aria-required"?: boolean;
      "aria-invalid"?: boolean;
      "aria-describedby"?: string;
    }>;
    const existingDescribedBy = element.props["aria-describedby"];
    enhanced = React.cloneElement(element, {
      "aria-required": required ? true : undefined,
      "aria-invalid": error ? true : undefined,
      "aria-describedby":
        [existingDescribedBy, describedBy].filter(Boolean).join(" ") || undefined,
    });
  }
  return (
    <div className={className}>
      {/* Accessible label: always have an associated label element; asterisk is visually
         only but announced via aria-required on input. */}
      <label className="field-label" htmlFor={htmlFor}>
        {label}
        {required ? (
          <>
            <span className="ml-1 text-danger" aria-hidden>
              *</span>
            <span className="sr-only"> required</span>
          </>
        ) : null}
      </label>
      {enhanced}
      {/* Connected hint/error text. */}
      {hint && <p className="field-hint" id={hintId}>{hint}</p>}
      {error && (
        <p className="mt-1.5 flex items-center gap-1 text-xs text-danger" role="alert" id={errorId}>
          <AlertTriangle className="size-3.5" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}

export function Checkbox({
  label,
  description,
  checked,
  onChange,
  id,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  id?: string;
}) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <div className="flex items-start gap-2.5">
      <button
        id={inputId}
        type="button"
        role="checkbox"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={clsx(
          "mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors",
          checked
            ? "border-brand bg-brand text-white dark:text-[#14141a]"
            : "border-line-strong bg-surface hover:border-faint",
        )}
      >
        {checked ? <Check className="size-3.5" strokeWidth={3} aria-hidden /> : null}
      </button>
      <label htmlFor={inputId} className="cursor-pointer text-sm leading-6 text-ink">
        {label}
        {description ? <span className="block text-xs text-faint">{description}</span> : null}
      </label>
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={clsx(
        "relative h-6 w-10 shrink-0 rounded-full transition-colors disabled:opacity-50",
        checked ? "bg-brand" : "bg-line-strong",
      )}
    >
      <span
        className={clsx(
          "absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-transform",
          checked ? "translate-x-[18px]" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Surfaces                                                                    */
/* -------------------------------------------------------------------------- */

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={clsx("card", className)}>{children}</div>;
}

export function Section({
  title,
  description,
  action,
  children,
  className,
  padded = true,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section className={clsx("card", className)}>
      {(title || action) && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          <div>
            {title ? <h2 className="text-[0.9375rem] font-semibold">{title}</h2> : null}
            {description ? <p className="mt-0.5 text-xs text-faint">{description}</p> : null}
          </div>
          {action}
        </div>
      )}
      <div className={padded ? "p-4 sm:p-5" : ""}>{children}</div>
    </section>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  eyebrow,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1 text-2xs font-semibold uppercase tracking-[0.08em] text-faint">{eyebrow}</p>
        ) : null}
        <h1 className="text-2xl leading-tight">{title}</h1>
        {subtitle ? <p className="mt-1 max-w-2xl text-sm text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

type Tone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";

const toneClasses: Record<Tone, string> = {
  neutral: "bg-elevated text-muted border-line",
  brand: "bg-brand-soft text-brand border-transparent",
  success: "bg-success-soft text-success border-transparent",
  warning: "bg-warning-soft text-warning border-transparent",
  danger: "bg-danger-soft text-danger border-transparent",
  info: "bg-info-soft text-info border-transparent",
};

export function Badge({
  tone = "neutral",
  children,
  className,
  dot,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
  dot?: boolean;
}) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-2xs font-medium",
        toneClasses[tone],
        className,
      )}
    >
      {dot ? <span className="size-1.5 rounded-full bg-current" aria-hidden /> : null}
      {children}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("flex flex-col items-center justify-center px-6 py-12 text-center", className)}>
      <div className="mb-3 flex size-11 items-center justify-center rounded-lg border border-line bg-elevated text-faint">
        {icon}
      </div>
      <h3 className="text-base font-semibold">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Stat({
  label,
  value,
  hint,
  icon,
  tone = "neutral",
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: ReactNode;
  tone?: Tone;
}) {
  return (
    <div className="card px-4 py-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-muted">{label}</p>
        {icon ? (
          <span
            className={clsx(
              "flex size-7 items-center justify-center rounded-md",
              tone === "danger" ? "bg-danger-soft text-danger" : tone === "warning" ? "bg-warning-soft text-warning" : "bg-brand-soft text-brand",
            )}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-[-0.02em] tabular-nums">{value}</p>
      {hint ? <p className="mt-1 text-xs text-faint">{hint}</p> : null}
    </div>
  );
}

export function Progress({ value, tone = "brand" }: { value: number; tone?: Tone }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div
        className={clsx(
          "h-full rounded-full transition-[width] duration-300",
          tone === "danger" ? "bg-danger" : tone === "warning" ? "bg-warning" : "bg-brand",
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-muted">
      <Loader2 className="size-4 animate-spin" aria-hidden />
      {label}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Modal                                                                       */
/* -------------------------------------------------------------------------- */

const ModalContext = createContext<{ titleId: string } | null>(null);

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previouslyFocused.current = document.activeElement as HTMLElement | null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = window.setTimeout(() => {
      const focusable = panelRef.current?.querySelector<HTMLElement>(
        "input:not([type=hidden]), textarea, select, button:not([disabled]), [tabindex]:not([tabindex='-1'])",
      );
      focusable?.focus();
    }, 30);

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const nodes = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          "a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex='-1'])",
        ),
      ).filter((n) => n.offsetParent !== null);
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = originalOverflow;
      window.clearTimeout(timer);
      previouslyFocused.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const widths = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl" };

  return (
    <ModalContext.Provider value={{ titleId }}>
      <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
        <div
          className="absolute inset-0 bg-[rgb(15_15_20/0.45)] animate-in backdrop-blur-[2px]"
          onClick={onClose}
          aria-hidden
        />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className={clsx(
            "relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-xl border border-line bg-surface shadow-pop sm:rounded-lg",
            widths[size],
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-semibold leading-6">
                {title}
              </h2>
              {description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
            </div>
            <IconButton label="Close dialog" size="sm" onClick={onClose}>
              <X className="size-4" />
            </IconButton>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer ? (
            <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-canvas/60 px-5 py-3 safe-b">
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </ModalContext.Provider>
  );
}

export function useModalTitleId(): string | undefined {
  return useContext(ModalContext)?.titleId;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Delete",
  destructive = true,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <>
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant={destructive ? "danger" : "primary"} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm text-muted">{message}</p>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Menu                                                                        */
/* -------------------------------------------------------------------------- */

export function Menu({
  trigger,
  items,
  align = "right",
}: {
  trigger: (props: { onClick: () => void; "aria-expanded": boolean; "aria-haspopup": "menu" }) => ReactNode;
  items: Array<{ label: string; icon?: ReactNode; onSelect: () => void; destructive?: boolean; disabled?: boolean }>;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
      else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
        // Move focus to next menu item.
        const buttons = Array.from(ref.current?.querySelectorAll("button[role='menuitem']") ?? []) as HTMLElement[];
        if (buttons.length > 0) {
          const currentIndex = buttons.findIndex((b) => document.activeElement === b);
          const nextIndex = (currentIndex + 1) % buttons.length;
          if (nextIndex >= 0) buttons[nextIndex].focus();
        }
      } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
        // Move focus to previous menu item.
        const buttons = Array.from(ref.current?.querySelectorAll("button[role='menuitem']") ?? []) as HTMLElement[];
        if (buttons.length > 0) {
          const currentIndex = buttons.findIndex((b) => document.activeElement === b);
          const prevIndex = currentIndex === 0 ? buttons.length - 1 : currentIndex - 1;
          if (prevIndex >= 0) buttons[prevIndex].focus();
        }
      } else if (event.key === "Home") {
        const buttons = Array.from(ref.current?.querySelectorAll("button[role='menuitem']") ?? []) as HTMLElement[];
        if (buttons.length > 0) buttons[0].focus();
      } else if (event.key === "End") {
        const buttons = Array.from(ref.current?.querySelectorAll("button[role='menuitem']") ?? []) as HTMLElement[];
        if (buttons.length > 0) buttons[buttons.length - 1].focus();
      }
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      {trigger({ onClick: () => setOpen((v) => !v), "aria-expanded": open, "aria-haspopup": "menu" })}
      {open ? (
        <div
          role="menu"
          className={clsx(
            "absolute z-40 mt-1 min-w-44 overflow-hidden rounded-md border border-line bg-surface p-1 shadow-pop animate-rise",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          {items.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={clsx(
                "flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-sm transition-colors disabled:opacity-40",
                item.destructive ? "text-danger hover:bg-danger-soft" : "text-ink hover:bg-elevated",
              )}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Tabs                                                                        */
/* -------------------------------------------------------------------------- */

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ value: T; label: string; count?: number }>;
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap items-center gap-1 rounded-md border border-line bg-canvas p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          role="tab"
          aria-selected={value === option.value}
          onClick={() => onChange(option.value)}
          className={clsx(
            "rounded-[5px] px-2.5 py-1.5 text-xs font-medium transition-colors",
            value === option.value
              ? "bg-surface text-ink shadow-xs"
              : "text-muted hover:text-ink",
          )}
        >
          {option.label}
          {option.count !== undefined ? (
            <span className="ml-1.5 text-2xs tabular-nums text-faint">{option.count}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Toasts                                                                      */
/* -------------------------------------------------------------------------- */

export function ToastViewport() {
  const { toasts } = useLifeAdmin();
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)+76px)] z-[60] flex flex-col items-center gap-2 px-4 md:bottom-5 md:items-end"
      role="status"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={clsx(
            "pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-md border px-3.5 py-2.5 text-sm shadow-pop animate-rise",
            toast.tone === "error"
              ? "border-danger/30 bg-surface text-ink"
              : toast.tone === "info"
                ? "border-line bg-surface text-ink"
                : "border-success/30 bg-surface text-ink",
          )}
        >
          {toast.tone === "error" ? (
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
          ) : toast.tone === "info" ? (
            <Info className="mt-0.5 size-4 shrink-0 text-info" />
          ) : (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
          )}
          <p className="min-w-0 flex-1 leading-5">{toast.message}</p>
          <ToastDismiss id={toast.id} />
        </div>
      ))}
    </div>
  );
}

function ToastDismiss({ id }: { id: string }) {
  const { dismissToast } = useLifeAdminActions();
  return (
    <button
      onClick={() => dismissToast(id)}
      aria-label="Dismiss notification"
      className="-mr-1 rounded p-1 text-faint hover:text-ink"
    >
      <X className="size-3.5" />
    </button>
  );
}

/* Convenience re-export so components can access the store actions. */
import { store as lifeStore } from "../lib/store";

export function useLifeAdminActions() {
  return lifeStore;
}
