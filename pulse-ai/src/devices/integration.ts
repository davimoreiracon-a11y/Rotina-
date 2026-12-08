/**
 * Device Integration — contrato comum a todos os dispositivos.
 *
 * Dois caminhos de transporte Bluetooth, com o MESMO protocolo e o mesmo lote:
 *  1. Serviço auxiliar (helper/, Python + bleak, Windows) → `ingest_device_batch`,
 *     autenticado por token de dispositivo (sincronização automática no notebook).
 *  2. O próprio app, onde o navegador oferece Web Bluetooth (no iPhone: Bluefy; o
 *     Safari não oferece) → `ingest_my_device_batch`, autenticado pela sessão.
 *     Código em devices/h59/ (protocol.ts espelha helper/pulse_helper/protocol.py).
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
  confirmed_external: 'Conferido na sua pulseira',
  partial: 'Parcial',
  unknown: 'Desconhecido',
};

export const ADAPTERS: Record<string, AdapterDescriptor> = {
  h59: {
    id: 'h59',
    name: 'H59 Smart Band',
    transport: 'Bluetooth LE: notebook (serviço auxiliar) ou iPhone pelo navegador Bluefy',
    summary:
      'Protocolo documentado pelo projeto OpenH59 e conferido na sua pulseira (hardware H59_V2.0, firmware H59_2.00.16) contra o app oficial QWatch Pro em 07–08/12/2026.',
    capabilities: [
      { data: 'Frequência cardíaca (histórico, 5 min)', level: 'confirmed_external', note: 'Conferida 12/12 com o app oficial. Requer medição automática ligada na pulseira.' },
      { data: 'HRV (histórico, 1 h)', level: 'confirmed_external', note: 'Conferido 10/10. Valor do fabricante; método (RMSSD/SDNN) não declarado.' },
      { data: 'Passos, calorias e distância (blocos de 1 h)', level: 'confirmed_external', note: 'Total do dia igual ao app; calorias calculadas pela pulseira (0,01 kcal).' },
      { data: 'SpO2 (mín./máx. por hora)', level: 'confirmed_external', note: 'Conferida 10/10. Exige o usuário do QWatch Pro.' },
      { data: 'Sono com estágios', level: 'partial', note: 'Noite iniciada após a meia-noite idêntica ao app; início antes da meia-noite ainda não conferido.' },
      { data: 'Dados brutos de sensor (PPG/acelerômetro)', level: 'unknown', note: 'Nenhuma evidência de acesso. O Pulse AI não afirma obtê-los.' },
    ],
  },
};
