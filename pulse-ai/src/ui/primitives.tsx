import { useEffect, useState, type ReactNode } from 'react';
import type { QualityLevel } from '../domain/types';
import { QUALITY_LABEL } from '../metrics/quality';
import { IconChevron, IconClose, IconUser } from './icons';
import { useApp } from '../state/AppState';
import { fmtDateTime } from '../lib/format';

export function ScreenHeader({ eyebrow, title, onProfile }: { eyebrow: string; title: string; onProfile?: () => void }) {
  return (
    <header className="flex items-end justify-between px-5 pb-5 pt-4">
      <div>
        <p className="label">{eyebrow}</p>
        <h1 className="mt-1.5 font-display text-[30px] font-semibold leading-none tracking-tight">{title}</h1>
      </div>
      {onProfile && (
        <button aria-label="Perfil e dispositivos" onClick={onProfile} className="tap -mr-1 grid h-10 w-10 place-items-center rounded-full border border-white/[0.07] text-mist-300">
          <IconUser width={19} height={19} />
        </button>
      )}
    </header>
  );
}

export function Section({ label, aside, children, className = '' }: { label: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`px-5 pt-7 ${className}`}>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="label">{label}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Linha de métrica: rótulo à esquerda, numeral à direita, contexto abaixo. */
export function MetricRow({
  label,
  value,
  unit,
  context,
  tone = 'neutral',
  onClick,
  quality,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  context?: ReactNode;
  tone?: 'neutral' | 'muted';
  onClick?: () => void;
  quality?: QualityLevel;
}) {
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp onClick={onClick} className={`hairline flex w-full items-center justify-between py-4 text-left first:border-t-0 ${onClick ? 'tap' : ''}`}>
      <div className="min-w-0 pr-3">
        <p className="text-[15px] text-mist-300">{label}</p>
        {context && <p className="mt-1 text-[13px] leading-snug text-mist-500">{context}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {quality && quality !== 'good' && <QualityDot level={quality} />}
        <p className={`numeral text-[26px] font-light ${tone === 'muted' ? 'text-mist-500' : 'text-mist-100'}`}>
          {value}
          {unit && <span className="ml-1 text-[13px] font-normal text-mist-500">{unit}</span>}
        </p>
        {onClick && <IconChevron width={16} height={16} className="-mr-1 text-mist-600" />}
      </div>
    </Comp>
  );
}

const QUALITY_COLOR: Record<QualityLevel, string> = {
  good: 'bg-pulse-500',
  limited: 'bg-amber-400',
  suspect: 'bg-rose-400',
  insufficient: 'bg-mist-600',
};

export function QualityDot({ level }: { level: QualityLevel }) {
  return <span title={QUALITY_LABEL[level]} aria-label={QUALITY_LABEL[level]} className={`inline-block h-1.5 w-1.5 rounded-full ${QUALITY_COLOR[level]}`} />;
}

export function QualityBadge({ level }: { level: QualityLevel }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-mist-400">
      <QualityDot level={level} />
      {QUALITY_LABEL[level]}
    </span>
  );
}

export function Segmented<T extends string>({ value, options, onChange, ariaLabel }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; ariaLabel: string }) {
  return (
    <div role="tablist" aria-label={ariaLabel} className="flex rounded-xl bg-ink-850 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={`flex-1 rounded-[9px] py-2 text-[13px] font-medium transition ${o.value === value ? 'bg-ink-700 text-mist-100' : 'text-mist-500'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="fade-in rounded-2xl border border-dashed border-white/[0.08] px-5 py-7 text-center">
      <p className="text-[15px] font-medium text-mist-300">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-[30ch] text-[13px] leading-relaxed text-mist-500">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="mx-5 mt-6 rounded-2xl border border-rose-400/20 bg-rose-400/[0.04] px-5 py-5">
      <p className="text-[15px] font-medium text-rose-400">Não foi possível carregar</p>
      <p className="mt-1 text-[13px] text-mist-400">{message}</p>
      {onRetry && (
        <button onClick={onRetry} className="tap mt-4 text-[14px] font-medium text-mist-100 underline underline-offset-4">
          Tentar novamente
        </button>
      )}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`shimmer rounded-xl ${className}`} />;
}

export function ScreenSkeleton() {
  return (
    <div aria-busy="true" aria-label="Carregando" className="px-5 pt-4">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="mt-3 h-8 w-40" />
      <Skeleton className="mx-auto mt-10 h-44 w-44 rounded-full" />
      <div className="mt-10 space-y-5">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    </div>
  );
}

/** Aviso persistente de modo demonstração / offline. */
export function StatusBanner() {
  const { mode, data, online, exitDemo, analysis } = useApp();
  if (mode === 'demo')
    return (
      <div className="flex items-center justify-between gap-3 border-b border-amber-400/15 bg-amber-400/[0.06] px-5 py-2 text-[12px] text-amber-400">
        <span>
          <strong className="font-semibold">Demonstração</strong> · dados simulados, não são medições reais
        </span>
        <button onClick={exitDemo} className="tap shrink-0 font-medium underline underline-offset-2">
          Sair
        </button>
      </div>
    );
  if (data.cachedAt || !online)
    return (
      <div className="border-b border-white/[0.06] bg-ink-850 px-5 py-2 text-[12px] text-mist-400">
        Offline{data.cachedAt && analysis ? ` · dados sincronizados em ${fmtDateTime(data.cachedAt, analysis.tz)}` : ''}
      </div>
    );
  return null;
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const [visible, setVisible] = useState(open);
  useEffect(() => {
    setVisible(open);
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!visible) return null;
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={title}>
      <button aria-label="Fechar" onClick={onClose} className="fade-in absolute inset-0 bg-black/60 backdrop-blur-[2px]" />
      <div className="sheet-in absolute inset-x-0 bottom-0 mx-auto flex max-h-[92dvh] max-w-lg flex-col rounded-t-[22px] border-t border-white/[0.06] bg-ink-900">
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <h2 className="font-display text-[19px] font-semibold">{title}</h2>
          <button aria-label="Fechar" onClick={onClose} className="tap -mr-2 grid h-9 w-9 place-items-center rounded-full text-mist-400">
            <IconClose width={20} height={20} />
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain px-5 pb-[calc(24px+var(--safe-bottom))]">{children}</div>
      </div>
    </div>
  );
}

export function Disclosure({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button aria-expanded={open} onClick={() => setOpen((o) => !o)} className="tap flex w-full items-center justify-between text-left">
        {summary}
        <IconChevron width={16} height={16} className={`shrink-0 text-mist-600 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && <div className="fade-in">{children}</div>}
    </div>
  );
}

export function Pill({ children, active, onClick }: { children: ReactNode; active?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`tap shrink-0 rounded-full border px-3.5 py-1.5 text-[13px] ${active ? 'border-pulse-500/50 bg-pulse-900 text-pulse-300' : 'border-white/[0.08] text-mist-400'}`}
    >
      {children}
    </button>
  );
}
