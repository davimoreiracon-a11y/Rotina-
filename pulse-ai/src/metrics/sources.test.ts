import { describe, expect, it } from 'vitest';
import { preferDeviceData } from './sources';
import { EMPTY_DATASET, type Dataset, type StepCount } from '../domain/types';

const step = (id: string, startAt: string, source: StepCount['source'], steps: number): StepCount => ({ id, deviceId: null, startAt, intervalMinutes: 60, steps, source } as StepCount);

describe('preferDeviceData', () => {
  it('no dia com leitura direta, ignora o importado; sem leitura direta, usa o importado', () => {
    const ds: Dataset = {
      ...EMPTY_DATASET,
      steps: [
        step('a', '2026-12-08T13:00:00Z', 'device_history', 500),
        step('b', '2026-12-08T13:00:00Z', 'import', 500),
        step('c', '2026-12-09T13:00:00Z', 'import', 800),
      ],
    };
    const out = preferDeviceData(ds, 'America/Sao_Paulo');
    expect(out.steps.map((s) => s.id)).toEqual(['a', 'c']);
  });
  it('sem importados, devolve o mesmo conjunto', () => {
    const ds: Dataset = { ...EMPTY_DATASET, steps: [step('a', '2026-12-08T13:00:00Z', 'device_history', 1)] };
    expect(preferDeviceData(ds, 'UTC').steps).toBe(ds.steps);
  });
});
