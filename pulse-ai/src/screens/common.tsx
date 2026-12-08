import type { ReactNode } from 'react';
import { useApp } from '../state/AppState';
import { useNav } from '../state/nav';
import { EmptyState, ErrorState, ScreenHeader, ScreenSkeleton } from '../ui/primitives';
import type { Analysis } from '../intelligence/analyze';
import { fmtDayShort, fmtWeekday } from '../lib/format';

/**
 * Envoltório comum: cabeçalho + estados de carregamento, erro e vazio.
 * `children` só é chamado quando há análise pronta.
 */
export function ScreenFrame({ title, children, isEmpty, emptyAction }: { title: string; children: (a: Analysis) => ReactNode; isEmpty?: (a: Analysis) => boolean; emptyAction?: ReactNode }) {
  const { data, analysis, refresh } = useApp();
  const { openProfile } = useNav();
  const eyebrow = analysis ? `${fmtWeekday(analysis.today)}, ${fmtDayShort(analysis.today)}` : 'Pulse AI';
  return (
    <div className="screen-enter pb-8">
      <ScreenHeader eyebrow={eyebrow} title={title} onProfile={openProfile} />
      {data.status === 'error' ? (
        <ErrorState message={data.error ?? 'Erro desconhecido.'} onRetry={() => void refresh()} />
      ) : !analysis ? (
        <ScreenSkeleton />
      ) : isEmpty?.(analysis) ? (
        <>
          <NoDataYet />
          {emptyAction && <div className="px-5 pt-3">{emptyAction}</div>}
        </>
      ) : (
        children(analysis)
      )}
    </div>
  );
}

export function NoDataYet() {
  const { openProfile } = useNav();
  const { enterDemo } = useApp();
  return (
    <div className="px-5 pt-4">
      <EmptyState
        title="Nenhum dado sincronizado"
        action={
          <div className="flex flex-col gap-2">
            <button className="btn-primary" onClick={openProfile}>
              Configurar dispositivo
            </button>
            <button className="btn-ghost" onClick={enterDemo}>
              Explorar demonstração
            </button>
          </div>
        }
      >
        Os dados chegam pela pulseira através do serviço auxiliar. Você também pode registrar atividades manualmente.
      </EmptyState>
    </div>
  );
}

export const datasetIsEmpty = (a: Analysis) => a.hr.length === 0 && a.nights.length === 0 && a.activities.length === 0 && a.hrv.length === 0 && a.steps.length === 0;
