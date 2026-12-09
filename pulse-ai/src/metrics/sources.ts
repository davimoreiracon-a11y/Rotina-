import type { Dataset } from '../domain/types';
import { dayKey } from './time';

/**
 * A mesma pulseira pode chegar por dois caminhos: lida direto (notebook,
 * origem "device_history") e exportada pelo QWatch Pro ao app Saúde do iPhone
 * (origem "import"). Somar os dois duplicaria passos e leituras. Regra: em cada
 * dia, se houver dado lido direto da pulseira, o importado daquele dia é
 * ignorado; sem leitura direta, o importado é usado.
 */
export function preferDeviceData(ds: Dataset, tz: string): Dataset {
  const pick = <T extends { source: string }>(rows: T[], at: (r: T) => string): T[] => {
    if (!rows.some((r) => r.source === 'import')) return rows;
    const direct = new Set(rows.filter((r) => r.source === 'device_history' || r.source === 'device_realtime').map((r) => dayKey(at(r), tz)));
    return rows.filter((r) => r.source !== 'import' || !direct.has(dayKey(at(r), tz)));
  };
  return {
    ...ds,
    heartRate: pick(ds.heartRate, (r) => r.measuredAt),
    steps: pick(ds.steps, (r) => r.startAt),
  };
}
