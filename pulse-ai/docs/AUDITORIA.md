# Auditoria do Pulse AI — v0.1.0 (06/12/2026)

Regra seguida: **nada é marcado como concluído sem um teste executado.** Onde o teste foi feito
contra uma simulação (e não contra o serviço real), isso está dito.

## 1. Problemas encontrados e corrigidos

| # | Área | Problema | Correção |
|---|---|---|---|
| 1 | Funcional / bug | Os botões de tipo de atividade (`Pill`) dentro do formulário não tinham `type="button"`: tocar em "Musculação" **enviava o formulário** e gravava uma atividade de boxe com valores padrão. Encontrado pelo teste E2E. | `type="button"` em `Pill` e `Segmented`. |
| 2 | Convivência com o app Rotina | O service worker do Rotina (escopo raiz) respondia a **qualquer** navegação do site, inclusive `/pulse/`, abrindo o Rotina no lugar do Pulse AI. Reproduzido com o `sw.js` original. | Uma linha no `sw.js` do Rotina: `denylist: [/\/pulse\//]`. Verificado: Rotina continua abrindo em `/` e Pulse AI abre em `/pulse/`. |
| 3 | Banco / segurança | `FORCE ROW LEVEL SECURITY` nas medições bloquearia a própria função de ingestão. | Removido; a função `SECURITY DEFINER` é a única via de escrita de dados de dispositivo. |
| 4 | Banco / rastreabilidade | Na ingestão de sono, a contagem de inseridos lia o resultado da última etapa, não da sessão. | Contagem por ramo; teste de idempotência cobre o caso. |
| 5 | Dados | Reenvio de lote duplicava registros brutos. | `unique (device_id, channel, command, payload_hex, context)` + `on conflict do nothing`. |
| 6 | Protocolo H59 | `datetime.timestamp()` sem fuso usa o fuso do **computador**, gerando a requisição de histórico de FC para o dia errado fora de UTC. | Aritmética explícita; teste `test_naive_midnight_is_local_wallclock_as_utc`. |
| 7 | Performance | `analyze()` levava ~376 ms com 60 dias (Intl por leitura + janela O(n²) na FC de repouso). | Cache de fuso por bloco de 15 min, janela deslizante e busca binária: ~70 ms. |
| 8 | Performance | O Recharts (~420 KB) era pré-carregado na tela inicial. | Telas secundárias com `lazy()`; carga inicial ≈ 132 KB gzip. |
| 9 | Performance | Imagens de abertura somavam 628 KB. | Quantização: 116 KB (−82%). |
| 10 | Segurança | Sem Content-Security-Policy (o GitHub Pages não permite cabeçalhos). | CSP via `<meta>`: scripts só do próprio site; conexões só ao próprio site e ao Supabase configurado. |
| 11 | Visual | Seletor 14/30 dias da tela Saúde ficava longe do gráfico que controla. | Movido para junto do seletor de métrica. |
| 12 | Visual / idioma | Decimais com ponto ("5.3 por semana"). | `Intl.NumberFormat('pt-BR')`. |
| 13 | Rastreabilidade | Resultados calculados não eram persistidos. | Recuperação e linhas de base gravadas com versão do algoritmo, componentes e entradas. |
| 14 | Testes | Script E2E deixava servidores órfãos. | Processos encerrados diretamente; execução termina em ~27 s. |

## 2. Testes executados

| Suíte | Resultado | O que cobre |
|---|---|---|
| `tsc -b` (strict, `noUncheckedIndexedAccess`) | ✅ sem erros | Todo o frontend |
| Vitest — métricas e inteligência | ✅ 24/24 | Fuso, qualidade (4 níveis), picos/fora de faixa/sensor travado, FC de repouso (sono e estimativa), HRV sem mistura de métodos, sono (estágios, meia-noite, cochilos, regularidade), SpO2 (horas ausentes, suspeitas), carga (TRIMP, PSE, sem dados), linha de base (14 dias, exclui o dia), recuperação (sem dados, qualidade suspeita, 50 = linha de base, direção, confiabilidade), pipeline determinístico, sem NaN, evidências |
| unittest — protocolo H59 | ✅ 12/12 | Quadros, checksum, CRC16 (vetor padrão), remontagem de fragmentos, recusa de comandos de escrita, decodificação com exemplos documentados |
| SQL em PostgreSQL 16 local | ✅ 35/35 | Criação de perfil, cadastro de dispositivo, token sem hash legível, gravação manual, recusa de origem forjada, imutabilidade, validação de faixa/unidade, ingestão (10 recebidos, 7 inseridos, 3 rejeitados), idempotência, leitura, **isolamento A × B** (leitura, escrita, exclusão, uso de dispositivo alheio), revogação de token, exclusão em cascata, lote gerado pelos parsers reais do adaptador, persistência de resultados |
| Playwright (Chromium, emulação iPhone 15) | ✅ 19/19, sem erros de console | Demonstração identificada, navegação (barra e hash), filtros, validação/registro/exclusão de atividade, evidências, perfil, login (senha curta, credenciais erradas), cadastro, recuperação de senha, estado vazio, cadastro de H59, **offline** com dados sincronizados, SW sem respostas da API em cache, **logout apaga dados offline e sessão** |
| Capturas de tela | ✅ inspecionadas | iPhone SE (375×667), 15 (393×852), 15 Pro Max (430×932) |
| Convivência Rotina × Pulse AI | ✅ | Mesmo domínio, dois service workers |

### Limites dos testes (importante)
- **Supabase real não foi testado.** O SQL rodou em PostgreSQL 16 com uma reprodução mínima do `auth` do Supabase; o login/cadastro rodou contra um **servidor que simula** as respostas da API. E-mails de confirmação e recuperação nunca foram enviados de fato.
- **Nenhum iPhone físico** e nenhum Safari/WebKit: usei Chromium com emulação de dispositivo. Áreas seguras (notch), instalação pela Tela de Início e as telas de abertura precisam de verificação no aparelho.
- **Nenhuma pulseira H59 e nenhum Bluetooth real.** O serviço auxiliar não foi executado contra hardware, nem no Windows; `bleak` não está instalado neste ambiente.

## 3. Funcionalidades concluídas (testadas)
- Interface completa com 5 áreas, navegação inferior, estados de carregamento, vazio e erro.
- Modo demonstração isolado e sempre identificado.
- Esquema com 11 tabelas pedidas + `device_ingest_tokens`, `step_counts`, `device_raw_records`; RLS e privilégios por coluna; validação por restrições.
- API de ingestão por token de dispositivo, idempotente, com log de sincronização.
- Camada de métricas e classificação de qualidade.
- Pulse Intelligence: linha de base, recuperação experimental, sono, treino e análises com evidências.
- Adaptador H59 (código e protocolo testados sem hardware) e formato de lote validado pelo banco.
- PWA: manifesto, ícones, telas de abertura, service worker, modo standalone, offline com dados sincronizados, limpeza no logout.

### Adicionado em 08/12/2026 (testado)
- Registro manual de FC (Saúde) e de sono (Sono), com validação, exclusão e origem "Registro manual": E2E (gravação com `source=manual`, `collection_method=user_entry`; sono sem estágios) e SQL (sono manual aceito, origem forjada recusada, horários invertidos recusados, exclusão).
- Calorias estimadas por atividade (Keytel et al., 2005): testes unitários da equação, falta de dados e faixa de FC.
- Atalhos `.bat` do serviço auxiliar no Windows: **não testados aqui** (sem Windows neste ambiente).

## 4. Pendente (não testado ou não implementado)
| Item | Por quê / próximo passo |
|---|---|
| Testes contra um projeto Supabase real | **Parcial (07/12/2026)**, projeto `kyhqleipagrqmydrfgqb`: migrações aplicadas; tabelas recusam acesso anônimo (401); `ingest_device_batch` recusa token inválido; confirmação de e-mail ligada; login com senha errada mostra "E-mail ou senha incorretos." no build publicado, sem erros de CSP. **Falta:** cadastro com e-mail real, confirmação, recuperação de senha e isolamento A × B com duas contas reais. |
| Teste em iPhone físico (Safari, instalação, notch, telas de abertura) | Precisa do aparelho. |
| Testes físicos F1–F8 da H59 | Ver `docs/H59_INTEGRACAO.md`. |
| Limite de taxa na ingestão | O PostgREST não limita por token. Mitigação atual: tamanho máximo de lote e token revogável. Avaliar Edge Function com rate limit. |
| Sessão no `localStorage` | Padrão do `supabase-js` em SPA; risco depende de XSS (mitigado pela CSP e por não haver HTML injetado). |
| Exclusão de conta pelo app | O banco remove tudo em cascata (testado), mas não há botão; hoje exige o painel do Supabase. |
| Edição de atividades | O banco permite; a interface só cria e exclui. |
| Calorias da H59 | **Resolvido (08/12/2026).** Unidade confirmada na pulseira real: 0,01 kcal (672,9 → app 672). Migração `20261208000003_device_energy.sql` guarda energia e distância por hora; a tela Hoje mostra o total do dia como "calculadas pela pulseira". **Falta:** aplicar a migração no projeto real e conferir o total do dia com o app após a próxima sincronização. A estimativa por atividade (Keytel et al., 2005) continua separada. |
| Leitura de estresse da H59 | Documentado no OpenH59, sem métrica correspondente no Pulse AI. |
| Camada de linguagem (LLM) sobre os resultados | Não implementada. As análises atuais são modelos de texto sobre resultados determinísticos; uma LLM futura deve apenas reescrever esses resultados, nunca calcular. |

## 5. Implantação
Ver seção "Implantação" no `README.md`.
