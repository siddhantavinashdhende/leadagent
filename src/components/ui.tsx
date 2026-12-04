import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { Icon } from './icons';

export function cx(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-sm text-ink-2">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Card({ children, className, title, description, actions }: { children: ReactNode; className?: string; title?: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={cx('min-w-0 rounded-xl border border-hairline bg-surface', className)}>
      {title || actions ? (
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-hairline px-4 py-3 sm:px-5">
          <div className="min-w-0">
            {title ? <h2 className="text-sm font-semibold text-ink">{title}</h2> : null}
            {description ? <p className="mt-0.5 text-xs text-ink-2">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent-strong text-white hover:brightness-110 border border-transparent',
  secondary: 'bg-surface text-ink border border-hairline hover:bg-surface-2',
  ghost: 'text-ink-2 hover:bg-surface-2 hover:text-ink border border-transparent',
  danger: 'bg-surface text-critical-text border border-hairline hover:bg-surface-2',
};

export function buttonClass(variant: Variant = 'secondary', size: 'sm' | 'md' = 'md') {
  return cx(
    'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap',
    size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-10 px-3.5 text-sm',
    VARIANTS[variant],
  );
}

export function Button({ variant = 'secondary', size = 'md', className, ...props }: ComponentProps<'button'> & { variant?: Variant; size?: 'sm' | 'md' }) {
  return <button {...props} className={cx(buttonClass(variant, size), className)} />;
}

export function LinkButton({ variant = 'secondary', size = 'md', className, ...props }: ComponentProps<typeof Link> & { variant?: Variant; size?: 'sm' | 'md' }) {
  return <Link {...props} className={cx(buttonClass(variant, size), className)} />;
}

export function Field({ label, hint, htmlFor, children, className }: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {hint ? <p className="text-xs text-ink-2">{hint}</p> : null}
    </div>
  );
}

const INPUT = 'w-full rounded-lg border border-hairline bg-surface px-3 py-2 text-ink placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25';

export function Input(props: ComponentProps<'input'>) {
  return <input {...props} className={cx(INPUT, 'h-10', props.className)} />;
}

export function Textarea(props: ComponentProps<'textarea'>) {
  return <textarea {...props} className={cx(INPUT, 'min-h-24 leading-relaxed', props.className)} />;
}

export function Select(props: ComponentProps<'select'>) {
  return <select {...props} className={cx(INPUT, 'h-10 pr-8', props.className)} />;
}

export function Checkbox({ label, hint, ...props }: ComponentProps<'input'> & { label: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm text-ink">
      <input type="checkbox" {...props} className="mt-0.5 h-4 w-4 shrink-0 rounded border-hairline accent-[var(--accent-strong)]" />
      <span>
        {label}
        {hint ? <span className="block text-xs text-ink-2">{hint}</span> : null}
      </span>
    </label>
  );
}

export type Tone = 'neutral' | 'accent' | 'good' | 'warning' | 'serious' | 'critical';

const DOT: Record<Tone, string> = {
  neutral: 'bg-[var(--axis)]',
  accent: 'bg-accent',
  good: 'bg-good',
  warning: 'bg-warning',
  serious: 'bg-serious',
  critical: 'bg-critical',
};

/** Status label: the colored dot carries tone, the text carries meaning. */
export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-hairline bg-surface-2 px-2 py-0.5 text-xs font-medium text-ink-2', className)}>
      <span className={cx('h-1.5 w-1.5 rounded-full', DOT[tone])} aria-hidden="true" />
      {children}
    </span>
  );
}

const LEAD_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Researching', tone: 'neutral' },
  qualified: { label: 'Qualified', tone: 'accent' },
  disqualified: { label: 'Not a fit', tone: 'neutral' },
  contacted: { label: 'Contacted', tone: 'accent' },
  replied: { label: 'Replied', tone: 'good' },
  bounced: { label: 'Bounced', tone: 'critical' },
  unsubscribed: { label: 'Unsubscribed', tone: 'serious' },
  do_not_contact: { label: 'Do not contact', tone: 'serious' },
};

export function LeadStatusBadge({ status }: { status: string }) {
  const s = LEAD_STATUS[status] ?? { label: status, tone: 'neutral' as Tone };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export const LEAD_STATUS_OPTIONS = Object.entries(LEAD_STATUS).map(([value, v]) => ({ value, label: v.label }));

const EMAIL_STATUS: Record<string, { label: string; tone: Tone }> = {
  verified: { label: 'Verified', tone: 'good' },
  valid: { label: 'Valid', tone: 'accent' },
  guessed: { label: 'Guessed', tone: 'warning' },
  risky: { label: 'Risky', tone: 'serious' },
  invalid: { label: 'Invalid', tone: 'critical' },
};

export function EmailStatusBadge({ status }: { status: string | null }) {
  if (!status) return <Badge>Unchecked</Badge>;
  const s = EMAIL_STATUS[status] ?? { label: status, tone: 'neutral' as Tone };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function ScorePill({ score }: { score: number | null }) {
  if (score === null || score === undefined) return <span className="text-xs text-muted">—</span>;
  return (
    <span className="inline-flex items-center gap-2 tabular" title={`Fit score ${score} of 100`}>
      <span className="relative h-1.5 w-10 overflow-hidden rounded-full bg-accent-soft" aria-hidden="true">
        <span className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${Math.max(4, score)}%` }} />
      </span>
      <span className="text-sm font-medium text-ink">{score}</span>
    </span>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-hairline px-6 py-10 text-center">
      <p className="text-sm font-semibold text-ink">{title}</p>
      {children ? <div className="mx-auto mt-1 max-w-md text-sm text-ink-2">{children}</div> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function Notice({ tone = 'neutral', children }: { tone?: 'neutral' | 'warning' | 'critical' | 'good'; children: ReactNode }) {
  const border = { neutral: 'border-hairline', warning: 'border-warning/60', critical: 'border-critical/50', good: 'border-good/50' }[tone];
  return (
    <div role={tone === 'critical' ? 'alert' : 'status'} className={cx('flex gap-2.5 rounded-lg border bg-surface px-3.5 py-3 text-sm text-ink', border)}>
      {tone !== 'neutral' && tone !== 'good' ? <Icon name="alert" className={cx('mt-0.5 h-4 w-4 shrink-0', tone === 'critical' ? 'text-critical' : 'text-[#b07a00] dark:text-warning')} /> : null}
      {tone === 'good' ? <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-good-text" /> : null}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** KPI tile: sentence-case label, semibold value, optional note. */
export function StatTile({ label, value, note, className }: { label: string; value: number | string; note?: ReactNode; className?: string }) {
  const display = typeof value === 'number' ? compactNumber(value) : value;
  return (
    <div className={cx('rounded-xl border border-hairline bg-surface px-4 py-3.5', className)}>
      <p className="text-xs font-medium text-ink-2">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-ink">{display}</p>
      {note ? <p className="mt-0.5 text-xs text-ink-2">{note}</p> : null}
    </div>
  );
}

export function compactNumber(n: number): string {
  if (Math.abs(n) < 10_000) return n.toLocaleString('en-US');
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-0.5 py-2 sm:grid-cols-[160px_1fr] sm:gap-3">
      <dt className="text-xs font-medium text-ink-2 sm:text-sm sm:font-normal">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-ink">{children ?? <span className="text-muted">—</span>}</dd>
    </div>
  );
}

export function ExternalLink({ href, children, className }: { href: string | undefined; children: ReactNode; className?: string }) {
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={cx('inline-flex items-center gap-1 text-link hover:underline', className)}>
      <span className="break-all">{children}</span>
      <Icon name="external" className="h-3 w-3 shrink-0" />
    </a>
  );
}
