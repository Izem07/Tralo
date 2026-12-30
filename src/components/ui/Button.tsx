import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/utils';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-solid';
type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-canvas font-semibold hover:bg-accent-strong',
  secondary: 'border border-line bg-elevated text-ink font-medium hover:border-white/15 hover:bg-[#222733]',
  ghost: 'text-muted font-medium hover:bg-white/5 hover:text-ink',
  danger: 'border border-danger/30 bg-danger/10 text-danger font-medium hover:bg-danger/15',
  'danger-solid': 'bg-danger text-canvas font-semibold hover:bg-[#fb8a8a]',
};

const SIZE_CLASS: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 rounded-lg px-3 text-xs',
  md: 'h-10 gap-2 rounded-lg px-4 text-sm',
  lg: 'h-11 gap-2 rounded-xl px-5 text-sm',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  children: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  fullWidth = false,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'tap inline-flex select-none items-center justify-center whitespace-nowrap transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-45',
        VARIANT_CLASS[variant],
        SIZE_CLASS[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  children: ReactNode;
  tone?: 'default' | 'danger';
  size?: 'sm' | 'md';
}

export function IconButton({ label, children, tone = 'default', size = 'md', className, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'tap inline-flex shrink-0 items-center justify-center rounded-full transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-40',
        size === 'md' ? 'h-9 w-9' : 'h-8 w-8',
        tone === 'danger'
          ? 'text-subtle hover:bg-danger/10 hover:text-danger'
          : 'text-muted hover:bg-white/5 hover:text-ink',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
  children: ReactNode;
}

export function Chip({ selected = false, className, children, type = 'button', ...rest }: ChipProps) {
  return (
    <button
      type={type}
      aria-pressed={selected}
      className={cn(
        'tap inline-flex h-7 shrink-0 select-none items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
        selected
          ? 'border-accent/60 bg-accent/10 text-accent'
          : 'border-line bg-surface text-muted hover:border-white/15 hover:text-ink',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={htmlFor} className="block text-xs font-medium text-muted">
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs leading-5 text-subtle">{hint}</p>
      ) : null}
    </div>
  );
}

export const inputClass =
  'w-full rounded-lg border border-line bg-elevated px-3 py-2.5 text-base text-ink transition-colors hover:border-white/15 focus:border-accent/60 focus:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-50 sm:text-sm';

export const selectClass = `${inputClass} appearance-none pr-9`;

export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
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
      className={cn(
        'tap relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-40',
        checked ? 'border-accent bg-accent' : 'border-line-strong bg-elevated',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'inline-block h-4 w-4 rounded-full transition-transform duration-150',
          checked ? 'translate-x-[22px] bg-canvas' : 'translate-x-[3px] bg-muted',
        )}
      />
    </button>
  );
}
