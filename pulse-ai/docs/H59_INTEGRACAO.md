# Integração H59 — o que foi confirmado, o que é desconhecido e os testes físicos

> **Situação (07/12/2026):** a pulseira do usuário foi identificada (testes F1, F2 e F8 parcial, abaixo).
> A leitura de dados (F3 em diante) ainda não foi feita: nenhum dado dela é tratado como confiável ainda.

### Resultados na pulseira do usuário
| Teste | Data | Resultado |
|---|---|---|
| F1 Descoberta (Windows) | 06/12/2026 | ✅ `H59_8204`; não anuncia o serviço UART na varredura (só aparece após conectar) |
| F2 Identificação (Windows) | 07/12/2026 | ✅ hardware `H59_V2.0`, firmware `H59_2.00.16_260429` (OpenH59: `2.00.14`); UART `6e40fff0` com `6e400002`/`6e400003` ✅; canal bc `de5bf728` com `de5bf72a`/`de5bf729` ✅; DIS sem `2A24` (modelo), com `2A23`, `2A25`, `2A26`, `2A27`; serviço extra `FEE7` (não usado) |
| F3 Leitura seca (parcial) | 07/12/2026 | Formatos confirmados no firmware 2.00.16: bateria (`03 64…` = 100%); FC cmd 21 com cabeçalho `15 00 18 05` (24 pacotes, intervalo 5 min) e carimbo `80 a5 14 6b` = meia-noite local "ingênua"; único valor 0x49 = 73 bpm decodificado às 19:55 locais; passos `43 26 12 06 58 … 7b 00` = 123 passos às 22:00; "sem dados" `15 ff` / `39 ff` / `43 ff` reconhecidos. Pulseira com quase nenhum dado: medição automática de FC aparentemente desligada e pulseira fora do pulso (carregando). **Pendente:** repetir com a pulseira usada e o registro automático ligado no app oficial, e comparar com o QWatch Pro (F4). |
| F3/F4 Leitura e conferência com o app | 08/12/2026 | **Aprovado (FC, HRV, passos).** FC: 12 de 12 horários iguais ao app (5 em 5 min). Passos de 07/12: 15.508 = app; distância 10.789 m = 10,79 km do app. HRV: 10 de 10 valores iguais ao app **depois de corrigir o parser** (o 1º byte do bloco 1 não é medição; com a leitura do OpenH59 tudo ficava 1 intervalo atrasado e aparecia um "HRV de 1 ms" falso). Passos chegam em **blocos de 1 h** (índice de 4 em 4), não de 15 min. Calorias: unidade **0,01 kcal** (soma 67.292 → 672,9; app mostra 672). Parser `h59-0.2.0`. Sono e SpO2: ver F5. |
| F5 Canal bc (sono e SpO2) | 08/12/2026 | **Aprovado para noite iniciada após a meia-noite.** Login com o usuário QWatch Pro aceito pelo firmware 2.00.16. Sono 07→08/12: 00:39 → 09:36, profundo 1h43, leve 6h02, REM 1h06, acordado 0h06 — **idêntico ao app** (soma dos estágios 537 min = duração). SpO2 08/12: 10 de 10 horas iguais ao app (valor máximo da hora). Blob de sono trouxe 1 noite. Enviado via `Sincronizar.bat` e confirmado pelo usuário no app. **Pendente:** noite com início antes da meia-noite. |
| F6 Envio (parcial) | 08/12/2026 | `Sincronizar.bat` (`sync --days 2`) no Windows: `status: success`, `received` 443 = `inserted` 443 (293 FC + 25 HRV + 19 blocos de passos + 106 registros brutos), `rejected` 0, `duplicates` 0. Usuário confirmou os dados no app do iPhone. **Pendente:** conferir o reenvio (esperado `duplicates` > 0, `inserted` = 0). |
| Leitura pelo iPhone (Web Bluetooth) | 08/12/2026 | Parsers portados para TypeScript (`src/devices/h59/protocol.ts`) e conferidos contra o lote real gerado pelo helper Python na pulseira do usuário: **292 FC, 25 HRV, 18 blocos de passos, 24 h de SpO2 e 1 noite idênticos**. Fluxo testado com pulseira simulada (unitário e E2E), só comandos de leitura. Envio por `ingest_my_device_batch` (sessão do usuário). **Teste físico 09/12/2026: não funcionou.** No iPhone do usuário o seletor do Bluefy abre vazio, mesmo com `acceptAllDevices` ("Procurar todos os aparelhos"), com a permissão de Bluetooth concedida, o Bluetooth do QWatch Pro desligado e a H59 esquecida e desconectada no iOS. Nesse mesmo aparelho, o QWatch Pro encontra a pulseira. Causa não identificada (o Bluefy não lista nenhum aparelho). Caminho que funciona: helper no Windows. |
| F8 Windows | 07/12/2026 | Parcial: varredura e conexão funcionam no Windows (Python 3.15, bleak/WinRT). Exigiu `tzdata` e busca pelo nome anunciado. |

### Valores de referência do app oficial (QWatch Pro, prints de 08/12/2026 09:44–09:47)
Usados no teste F4 (comparação com o que o serviço auxiliar lê da pulseira).

| Dado | Referência |
|---|---|
| FC 07/12 (a cada 5 min, ~10h–23h55) | 23:00 57 · 23:05 92 · 23:10 96 · 23:15 93 · 23:20 85 · 23:25 71 · 23:30 75 · 23:35 107 · 23:40 66 · 23:45 89 · 23:50 61 · 23:55 71 |
| Passos 07/12 | 15.508 passos · 10,79 km · 672 kcal (app) |
| HRV 08/12 (a cada **1 h**; o OpenH59 dizia 30 min — o parser usa o intervalo do cabeçalho) | 00h 34 · 01h 48 · 02h 47 · 03h 47 · 04h 50 · 05h 43 · 06h 46 · 07h 38 · 08h 43 · 09h 32 ms |
| SpO2 08/12 (faixa por hora) | 00h 97 · 01h 98 · 02h 97 · 03h 96 · 04h 98 · 05h 98 · 06h 98 · 07h 97 · 08h 99 · 09h 98 % |
| Sono 07→08/12 | 00:39 → 09:36 · total 8h57 · profundo 1h43 · leve 6h02 · REM 1h06 · acordado 0h06 |
| Estresse (a cada 30 min) e pressão arterial (a cada 1 h) | Exibidos pelo app; **não importados** pelo Pulse AI (sem métrica de estresse; pressão por PPG de pulso não é validada) |

Monitoramento automático ligado no app: FC, HRV, SpO2, estresse e pressão.

## 1. Fonte investigada: OpenH59

| Item | Resultado |
|---|---|
| Repositório | `github.com/LudovicoPiccolo/OpenH59` (commit `95a879f`, examinado em 06/12/2026) |
| Linguagens | Python (`bleak`) para BLE, PHP + MySQL para painel |
| Plataforma testada pelo autor | **somente macOS** (CoreBluetooth) |
| Unidade testada pelo autor | **uma**: hardware `H59_V2.0`, firmware `H59_2.00.14_...`, chip Nordic nRF52832, app oficial QWatch Pro (`com.qcwireless.qcwatch`) |
| Método | engenharia reversa: leitura direta + captura HCI (snoop log) do app oficial no Android, comparação byte a byte com o app |
| **Licença** | **Nenhuma.** A API do GitHub retorna `license: null` e não há arquivo LICENSE. Sem licença, o código é "todos os direitos reservados". |

**Consequência da licença:** o Pulse AI **não copia código** do OpenH59. O módulo
`helper/pulse_helper/protocol.py` é uma implementação independente, escrita a partir dos
**fatos de protocolo** descritos na documentação (UUIDs, formato de quadros, significado de bytes),
com crédito à fonte. Se for necessário reaproveitar código, peça uma licença ao autor.

## 2. O que o OpenH59 documenta (e o Pulse AI usa)

### Canais BLE
| Canal | UUIDs | Status |
|---|---|---|
| UART (Nordic UART) | serviço `6E40FFF0-B5A3-F393-E0A9-E50E24DCCA9E`; escrita `6E400002-…`; notificação `6E400003-…` | Documentado |
| "bc" (canal rico) | escrita `de5bf72a-d711-4e47-af26-65e3012a5dc7`; notificação `de5bf729-…` | Documentado; **exige login com a conta do app oficial** |
| Device Information (padrão Bluetooth SIG) | `2A24` modelo, `2A26` firmware, `2A27` hardware | Padrão do Bluetooth; **presença na H59 não confirmada** |

### Formato
- UART: quadro fixo de 16 bytes `[cmd][14 bytes][checksum]`, checksum = soma dos 15 primeiros bytes mod 256. Resposta com `cmd | 0x80` = erro/não suportado.
- bc: `0xBC | tipo | tamanho u16 LE | CRC16-Modbus u16 LE | corpo`; notificações podem chegar fragmentadas.

### Comandos usados pelo Pulse AI (somente leitura — lista fechada no código)
| Dado | Comando | Formato da resposta | Status (segundo o OpenH59) |
|---|---|---|---|
| Bateria | UART 3 | byte1 = %, byte2 = carregando | Verificado pelo autor |
| FC (histórico) | UART 21 + meia-noite local "ingênua" (u32 LE) | multipacote; 288 valores/dia, 1 a cada 5 min; 0 = sem leitura | Verificado pelo autor |
| HRV (histórico) | UART 57 + índice do dia | multipacote; 1 valor/30 min, "em ms" | Verificado pelo autor; **método de cálculo não declarado** |
| Passos (histórico) | UART 67 + `[dia, 0F, 00, 5F, 01]` | 1 pacote/15 min: data BCD, índice, calorias, passos, distância | Verificado pelo autor; **unidade das calorias não confirmada** |
| SpO2 (histórico) | bc `0x2A` + dia | 24 pares (mín, máx) por hora | Verificado pelo autor |
| Sono com estágios | bc `0x27` | blob com todas as noites; pares (estágio, minutos); 2=leve 3=profundo 4=REM 5=acordado | Verificado em 1 noite; **início antes da meia-noite em aberto** |

### Deliberadamente NÃO usados
| Comando | Motivo |
|---|---|
| UART 1 — ajustar hora | Escreve no dispositivo. A resposta traz o mapa de capacidades, mas exige alterar o relógio. |
| UART 22 — configurar registro de FC 24/7 | Altera configuração. Pode ser necessário para haver histórico de FC → decisão do usuário após teste F3. |
| UART 105/106 — medição em tempo real | Liga o sensor ativamente; fora do escopo de "ler histórico". |
| UART 13 — sono (protocolo antigo) | Semântica dos bytes não decodificada pelo autor. |
| UART 20 — pressão | Não responde; o histórico de pressão do app é provavelmente gerado no app. |
| UART 55 — estresse | Documentado, mas o Pulse AI não possui métrica de estresse; não é lido. |

O código recusa qualquer comando fora da lista (`protocol.READ_ONLY_COMMANDS`, teste
`test_write_commands_are_refused`). Nada altera firmware nem calibração.

## 3. O que permanece DESCONHECIDO

1. Se a pulseira do usuário é a mesma variante (`H59_V2.0` / `H59_2.00.14`). Pulseiras vendidas como "H59" podem usar outro chip, firmware ou protocolo.
2. Se o canal bc existe no firmware do usuário e se o login aceita a conta dele.
3. Como o HRV é calculado (RMSSD? SDNN? janela?) — por isso é gravado como `vendor_unspecified` e nunca comparado com referências externas.
4. Unidade das calorias; precisão da distância.
5. Horário de início do sono quando se dorme antes da meia-noite (o Pulse AI assume o dia anterior e marca a sessão com qualidade "limitada").
6. Se o relógio da pulseira segue horário de verão.
7. Acesso a **dados brutos de sensor** (forma de onda PPG, intervalos RR, acelerômetro): **nenhuma evidência**. O Pulse AI **não afirma** ter acesso a eles; só recebe valores já processados pelo firmware.
8. Comportamento do Bluetooth no **Windows** (o autor só testou macOS). O `bleak` suporta Windows 10/11 via WinRT, mas não foi testado com esta pulseira.

## 4. Arquitetura implementada

```
 H59 ──BLE──▶ serviço auxiliar (helper/, Python + bleak; Windows/macOS/Linux)
                 H59Adapter: discover → connect → inspect → read_history → to_ingest_batch
                 │  HTTPS, chave pública anon + token do dispositivo (nunca service_role)
                 ▼
             Supabase: RPC public.ingest_device_batch (SECURITY DEFINER)
                 valida token (hash SHA-256) · valida cada registro · ignora duplicados
                 grava medições + registros brutos + synchronization_logs
                 ▼
             App web (PWA): lê via RLS; mostra dispositivo, estado e sincronizações
```

- O navegador **não** usa Web Bluetooth (indisponível no Safari/iOS).
- **Registros brutos** (`device_raw_records`) guardam os bytes recebidos com o contexto da requisição — permitem reprocessar quando o protocolo for melhor entendido.
- Desconexões, pacotes com checksum inválido, comandos sem resposta e respostas "não suportado" são registrados e enviados em `helper_errors`, aparecendo no log de sincronização.

## 5. Testes físicos necessários (em ordem)

Pré-requisitos: pulseira carregada, no pulso, **Bluetooth do celular desligado** (a pulseira aceita um único conectado), Python 3.11+, `pip install -r helper/requirements.txt`.

| # | Teste | Comando | Critério de aprovação |
|---|---|---|---|
| F1 | Descoberta | `python -m pulse_helper scan` | Aparece um dispositivo com nome `H59…`. Anotar endereço e se anuncia o serviço UART. |
| F2 | Identificação | `python -m pulse_helper inspect` | Lista contém `6e400002`/`6e400003`. Anotar modelo/firmware/hardware se o DIS existir. Se o serviço UART **não** existir: **parar** — protocolo diferente. |
| F3 | Leitura seca | `python -m pulse_helper sync --days 1 --dry-run` | Bateria coerente com a do app oficial; FC com valores 40–120 em repouso; `ultimo_lote.json` sem erros de checksum. Se FC vier vazia, o registro automático de FC provavelmente está desligado (ativar pelo app oficial). |
| F4 | Conferência com o app oficial | comparar `ultimo_lote.json` com o QWatch Pro | Para 3 horários: FC idêntica; passos do dia idênticos (±1 bloco); HRV idêntico. Divergência = não usar o dado. |
| F5 | Canal bc (opcional) | `ENABLE_BC_CHANNEL=1`, `BAND_ACCOUNT=<usuário do app>` + `--dry-run` | Sono da última noite com mesmo total e estágios do app; SpO2 horária igual ao app. Testar uma noite com início **antes** da meia-noite. |
| F6 | Envio | cadastrar H59 no app → token no `.env` → `sync --days 1` | Resposta `status: success`; dados visíveis no Pulse AI; reenvio retorna `duplicates` > 0 e `inserted` = 0. |
| F7 | Desconexão | afastar a pulseira durante o `sync` | Erro registrado no log de sincronização; dados já recebidos não são perdidos nem duplicados no próximo envio. |
| F8 | Windows | repetir F1–F3 no Windows 10/11 | Mesmo resultado do F3. |

Registre os resultados (modelo, firmware, data, aprovado/reprovado) antes de mudar o status
das capacidades em `src/devices/integration.ts`.

**09/12/2026:** `Sincronizar.bat` (inclusive a sincronização automática) passou a ler `--days 7` (hoje + 7 dias anteriores), para o notebook poder ficar desligado por dias. **Pendente:** conferir na pulseira se os dias 3 a 7 vêm com dados corretos (comparar um desses dias com o QWatch Pro).
