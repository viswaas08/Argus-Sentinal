import React from 'react';

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-[#E5E7EB] pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="space-y-1">
        {eyebrow && (
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#4CAF4F]">
            {eyebrow}
          </p>
        )}
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#263238] sm:text-3xl">
          {title}
        </h1>
        {description && <p className="max-w-2xl text-sm text-[#717171]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export type Tone = 'healthy' | 'warning' | 'critical' | 'neutral' | 'primary';

const TONE_CLASSES: Record<Tone, string> = {
  healthy: 'border-[#4CAF4F]/30 bg-[#E8F5E9] text-[#2E7D32]',
  warning: 'border-amber-200 bg-amber-50 text-amber-800',
  critical: 'border-rose-200 bg-rose-50 text-rose-700',
  primary: 'border-[#4CAF4F]/30 bg-[#E8F5E9] text-[#2E7D32]',
  neutral: 'border-[#E5E7EB] bg-[#F5F7FA] text-[#717171]',
};

const DOT_CLASSES: Record<Tone, string> = {
  healthy: 'bg-[#4CAF4F]',
  warning: 'bg-amber-500',
  critical: 'bg-rose-500',
  primary: 'bg-[#4CAF4F]',
  neutral: 'bg-[#717171]',
};

export function StatusIndicator({
  tone = 'neutral',
  label,
  showDot = true,
}: {
  tone?: Tone;
  label: string;
  showDot?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-medium ${TONE_CLASSES[tone]}`}
    >
      {showDot && <span className={`h-1.5 w-1.5 rounded-full ${DOT_CLASSES[tone]}`} />}
      {label}
    </span>
  );
}

export function SectionCard({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-xs ${className}`}
    >
      {(title || subtitle || action) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-[#E5E7EB] pb-3">
          <div>
            {title && (
              <h2 className="font-display text-base font-semibold text-[#263238]">{title}</h2>
            )}
            {subtitle && <p className="mt-0.5 text-xs text-[#667085]">{subtitle}</p>}
          </div>
          {action && <div className="flex items-center gap-2">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function MetricTile({
  label,
  value,
  meta,
  tone = 'neutral',
}: {
  label: string;
  value: string | number;
  meta?: string;
  tone?: Tone;
}) {
  const accent =
    tone === 'healthy'
      ? 'text-[#27845A]'
      : tone === 'warning'
      ? 'text-[#B7791F]'
      : tone === 'critical'
      ? 'text-[#C44747]'
      : 'text-[#182230]';

  return (
    <div className="rounded-lg border border-[#E4E7EC] bg-white p-4">
      <p className="text-xs font-medium text-[#667085]">{label}</p>
      <p className={`mt-1.5 font-display text-2xl font-bold tabular-nums ${accent}`}>{value}</p>
      {meta && <p className="mt-1 font-mono text-[11px] text-[#667085]">{meta}</p>}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-dashed border-[#E4E7EC] bg-white px-6 py-10 text-center">
      <p className="font-display text-sm font-semibold text-[#182230]">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-xs text-[#667085]">{description}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}
