# Pulse AI

App de monitoramento de sono, saúde, atividade e recuperação, instalável no iPhone (PWA),
preparado para a pulseira H59 por meio de um serviço auxiliar Bluetooth.

O diferencial é o **Pulse Intelligence**: algoritmos determinísticos e versionados que comparam
cada pessoa com a **própria linha de base**, mostram os dados que sustentam cada conclusão e
se recusam a concluir quando faltam dados.

## Estrutura

```
pulse-ai/
  src/
    domain/        tipos internos (medições originais; origem, método, qualidade)
    metrics/       camada de métricas: FC, HRV, sono, SpO2, atividade, qualidade dos dados
    intelligence/  linha de base, recuperação experimental, sono, treino, análises com evidências
    data/          repositórios: Supabase (real) e demonstração (isolada); cache offline
    devices/       contrato da camada Device Integration + estado de confirmação da H59
    screens/       Hoje · Sono · Saúde · Atividade · Inteligência · Login · Perfil
    ui/            componentes visuais
    pwa/           service worker e registro
  supabase/
    migrations/    esquema, RLS, privilégios e API de ingestão
    tests/         testes SQL (Postgres local + reprodução mínima do auth do Supabase)
  helper/          serviço auxiliar Python (BLE → API): H59Adapter, protocolo, testes
  e2e/             testes de interface (Playwright) + servidor que simula a API
  docs/            H59_INTEGRACAO.md · AUDITORIA.md
../pulse/          build publicado (GitHub Pages), gerado por `npm run build`
```

## Rodar localmente

```bash
cd pulse-ai
npm install
cp .env.example .env.local   # opcional: preencha para usar contas reais
npm run dev                  # http://localhost:5173
```

Sem as variáveis do Supabase, o app abre apenas no **modo demonstração** (dados simulados,
gerados no aparelho, sempre identificados e nunca gravados).

## Variáveis de ambiente

### Frontend (`pulse-ai/.env.local` ou ambiente de build) — públicas
| Variável | Onde obter | Observação |
|---|---|---|
| `VITE_SUPABASE_URL` | Supabase → Project Settings → API → Project URL | Também libera esse domínio na CSP |
| `VITE_SUPABASE_ANON_KEY` | Supabase → Project Settings → API → chave `anon`/publishable | Pública por definição; a proteção vem do RLS |

### Serviço auxiliar (`pulse-ai/helper/.env`) — fica só no computador-ponte
| Variável | Descrição |
|---|---|
| `BAND_ADDRESS` | Endereço BLE (via `python -m pulse_helper scan`) |
| `BAND_TIMEZONE` | Fuso IANA do relógio da pulseira, ex. `America/Sao_Paulo` |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Mesmos valores públicos do frontend |
| `PULSE_DEVICE_TOKEN` | **Segredo.** Gerado em Perfil → Cadastrar H59, exibido uma vez; só o hash fica no banco |
| `ENABLE_BC_CHANNEL`, `BAND_ACCOUNT` | Opcional: sono e SpO2 (ver docs/H59_INTEGRACAO.md) |

**A chave `service_role` não é usada em lugar nenhum** — nem no app, nem no serviço auxiliar.
A ingestão é feita por uma função `SECURITY DEFINER` autenticada pelo token do dispositivo.

## Testes

```bash
npm run typecheck     # TypeScript estrito
npm test              # 24 testes unitários (métricas e inteligência)
npm run test:helper   # 12 testes do protocolo H59 (sem Bluetooth)
npm run test:db       # 35 asserções SQL: RLS, isolamento, ingestão, validação (requer PostgreSQL 16 local)
npm run test:e2e      # 19 testes de interface no Chromium com emulação de iPhone
npm run test:all      # tudo acima
```

## Implantação

1. **Supabase**: crie um projeto (PostgreSQL 15+). Aplique `supabase/migrations/*.sql` em ordem
   (`supabase db push` com a CLI, ou cole no SQL Editor).
2. **Auth** (Authentication → URL Configuration): *Site URL* e *Redirect URLs* =
   `https://davimoreiracon-a11y.github.io/Rotina-/pulse/`. Mantenha a confirmação de e-mail ligada.
3. **Build**: `VITE_SUPABASE_URL=… VITE_SUPABASE_ANON_KEY=… npm run build` (gera `../pulse`).
   O build versionado em `../pulse` aponta para o projeto `kyhqleipagrqmydrfgqb` (São Paulo), com login real.
   Para configurar um projeto novo de uma vez, cole `supabase/setup_completo.sql` (as duas migrações juntas) no SQL Editor.
4. **GitHub Pages**: o repositório já é publicado pelo Pages; após o merge na branch publicada,
   o app fica em `…/Rotina-/pulse/`. O app Rotina continua na raiz.
5. **iPhone**: abra o endereço no Safari → Compartilhar → **Adicionar à Tela de Início**.
   O app abre em tela cheia, direto na tela Hoje.
6. **Pulseira**: no computador-ponte, `cd helper && pip install -r requirements.txt`,
   preencha `.env` e siga os testes F1–F8 de `docs/H59_INTEGRACAO.md`.
   **Pelo iPhone:** abra o app no navegador Bluefy (Web Bluetooth) e toque em "Sincronizar pulseira" na tela Hoje
   (requer a migração `20261208000004_app_ingest.sql`).
   No Windows há atalhos de dois cliques na pasta `helper/`: `Testar.bat` (leitura sem envio),
   `Sincronizar.bat` (lê e envia; grava `sincronizacao.log`), `Ativar-sincronizacao-automatica.bat`
   e `Desativar-sincronizacao-automatica.bat` (tarefa do Agendador do Windows que roda de hora em
   hora, sem janela, via `sincronizar-oculto.vbs`; não exige administrador).

## Princípios dos dados
- Dados originais e processados são separados (tabelas de medição × `recovery_assessments` / `personal_baselines`).
- Toda medição tem origem, método de coleta, unidade fixa e dispositivo.
- HRV guarda o método; RMSSD, SDNN e valores do fabricante nunca são misturados.
- Estimativas são sempre identificadas. Sem dados suficientes, não há conclusão nem pontuação.
- O índice de recuperação é experimental e próprio do Pulse AI — não é uma medida clínica.
