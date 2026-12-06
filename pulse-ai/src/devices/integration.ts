/**
 * Device Integration — contrato comum a todos os dispositivos.
 *
 * O transporte Bluetooth NÃO acontece no navegador (o Safari no iPhone não oferece
 * Web Bluetooth). Cada adaptador roda no serviço auxiliar (helper/, Python + bleak,
 * compatível com Windows) e entrega lotes à API segura `ingest_device_batch`,
 * autenticada por token de dispositivo. O app web apenas exibe identificação,
 * estado e histórico de sincronização registrados no banco.
 *
 * Contrato de um adaptador (implementado em helper/pulse_helper/adapter.py):
 *   discover()          → dispositivos compatíveis próximos
 *   connect(endereço)   → estado: idle | scanning | connecting | connected | disconnected | error
 *   inspect()           → serviços GATT, modelo, firmware, capacidades (somente leitura)
 *   read_history(dias)  → registros no formato interno (FC, HRV, SpO2, passos, sono)
 *   to_ingest_batch()   → lote + registros brutos + erros/desconexões ocorridos
 * A validação final de cada registro é feita no servidor (faixas, unidades, origem,
 * método, duplicados), e o resultado fica em synchronization_logs.
 */

export type ConfirmationLevel = 'confirmed_external' | 'partial' | 'unknown';

export interface AdapterCapability {
  data: string;
  level: ConfirmationLevel;
  note: string;
}

export interface AdapterDescriptor {
  id: string;
  name: string;
  transport: string;
  summary: string;
  capabilities: AdapterCapability[];
}

export const CONFIRMATION_LABEL: Record<ConfirmationLevel, string> = {
  confirmed_external: 'Documentado por terceiros',
  partial: 'Parcial',
  unknown: 'Desconhecido',
};

export const ADAPTERS: Record<string, AdapterDescriptor> = {
  h59: {
    id: 'h59',
    name: 'H59 Smart Band',
    transport: 'Bluetooth LE via serviço auxiliar (Windows/macOS/Linux)',
    summary:
      'Protocolo documentado pelo projeto OpenH59 em uma única unidade (hardware H59_V2.0, firmware H59_2.00.14). Ainda não verificado na sua pulseira: execute os testes físicos antes de confiar nos dados.',
    capabilities: [
      { data: 'Frequência cardíaca (histórico, 5 min)', level: 'confirmed_external', note: 'Requer registro automático de FC ativo na pulseira.' },
      { data: 'HRV (histórico, 30 min)', level: 'confirmed_external', note: 'Valor do fabricante; método (RMSSD/SDNN) não declarado.' },
      { data: 'Passos (histórico, 15 min)', level: 'confirmed_external', note: 'Unidade de calorias não confirmada.' },
      { data: 'SpO2 (mín./máx. por hora)', level: 'partial', note: 'Canal "bc" exige login com a conta do app oficial.' },
      { data: 'Sono com estágios', level: 'partial', note: 'Início antes da meia-noite não confirmado.' },
      { data: 'Dados brutos de sensor (PPG/acelerômetro)', level: 'unknown', note: 'Nenhuma evidência de acesso. O Pulse AI não afirma obtê-los.' },
    ],
  },
};
