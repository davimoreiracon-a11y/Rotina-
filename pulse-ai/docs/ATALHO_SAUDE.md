# Pulse AI pelo app Saúde do iPhone (sem notebook)

Caminho: pulseira → **QWatch Pro** → **app Saúde** → **atalho do iPhone** → Pulse AI.

Conferido pelo usuário (09/12/2026): o QWatch Pro tem a opção Saúde e envia **passos** e
**frequência cardíaca**. Sono com estágios, HRV, SpO2 e calorias **não** vêm por este caminho.
**Ainda não testado de ponta a ponta.**

## Uma vez só

1. Supabase → SQL Editor: rodar `supabase/migrations/20261209000005_apple_health.sql`.
2. Pulse AI → Perfil → **Conectar app Saúde do iPhone**: aparecem Endereço, Chave pública e Token (o token só uma vez).
3. Montar o atalho (abaixo) e a automação.

## O atalho "Pulse Saúde" (app Atalhos)

1. **Buscar Amostras de Saúde**: Tipo = *Frequência Cardíaca*; Data de Início = *nos últimos 1 dias*;
   se houver o filtro *Fonte*, escolher *QWatch Pro*. Sem limite.
2. **Repetir com Cada** (as amostras): dentro, uma ação **Texto** com
   `fc;[Data de Início];[Data de Término];[Valor]`
   (as datas vêm do *Item da Repetição*, com formato de data **ISO 8601**).
3. **Combinar Texto** (*Resultados da Repetição*, separador *Nova Linha*).
4. Repetir os passos 1–3 com Tipo = *Passos* e o texto começando em `passos;`.
5. **Texto**: o resultado do passo 3, nova linha, o resultado do passo 4.
6. **Obter Conteúdo do URL**: o Endereço; Método **POST**; Cabeçalho `apikey` = Chave pública;
   Corpo **JSON** com `p_token` (o Token) e `p_lines` (o Texto do passo 5).

Linhas aceitas pelo banco: `tipo;início;fim;valor` (`fc` ou `passos`), datas ISO 8601;
vírgula decimal aceita. Reenviar as mesmas amostras não duplica.

## Automação

Atalhos → Automação → **App** → *QWatch Pro* → **For Fechado** → *Executar Imediatamente* →
"Pulse Saúde". Ou horários fixos (Hora do Dia). O iOS só libera o app Saúde com o iPhone
desbloqueado.

## Duplicidade

O app grava com origem `import` ("App Saúde do iPhone"). Em cada dia, se houver dado lido
direto da pulseira (notebook), o importado daquele dia é ignorado (`src/metrics/sources.ts`).
