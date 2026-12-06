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
    <div className="flex flex-col gap-3 border-b border-[#E4E7EC] pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="space-y-1">
        {eyebrow && (
          <p className="font-mono text-[11px] font-medium uppercase tracking-wider text-[#54799F]">
            {eyebrow}
          </p>
        )}
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#182230] sm:text-3xl">
          {title}
        </h1>
        {description && <p className="max-w-2xl text-sm text-[#667085]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export type Tone = 'healthy' | 'warning' | 'critical' | 'neutral' | 'primary';

const TONE_CLASSES: Record<Tone, string> = {
  healthy: 'border-[#27845A]/25 bg-[#27845A]/10 text-[#27845A]',
  warning: 'border-[#B7791F]/25 bg-[#B7791F]/10 text-[#B7791F]',
  critical: 'border-[#C44747]/25 bg-[#C44747]/10 text-[#C44747]',
  primary: 'border-[#344B67]/25 bg-[#344B67]/10 text-[#344B67]',
  neutral: 'border-[#E4E7EC] bg-[#F5F7FA] text-[#667085]',
};

const DOT_CLASSES: Record<Tone, string> = {
  healthy: 'bg-[#27845A]',
  warning: 'bg-[#B7791F]',
  critical: 'bg-[#C44747]',
  primary: 'bg-[#344B67]',
  neutral: 'bg-[#667085]',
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
      className={`rounded-lg border border-[#E4E7EC] bg-white p-5 ${className}`}
    >
      {(title || subtitle || action) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-[#E4E7EC] pb-3">
          <div>
            {title && (
              <h2 className="font-display text-base font-semibold text-[#182230]">{title}</h2>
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
