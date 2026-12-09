# App Pulse AI para iPhone (sem QWatch Pro, sem custo)

O app (`pulse-ios/`) é o próprio Pulse AI (o site publicado) dentro de um app nativo que dá à
página acesso ao Bluetooth do iPhone (CoreBluetooth). A leitura da H59 é a mesma já conferida
na pulseira do usuário (`src/devices/h59/`): o app nativo só transporta os bytes.

- Ao abrir/voltar ao app: sincroniza sozinho (no máximo a cada 30 min). Lê 2 dias, ou a semana
  toda se a última sincronização por ali tem mais de 36 h.
- A pulseira escolhida é lembrada; também é encontrada se já estiver conectada ao iPhone.
- Os dados vão para o mesmo dispositivo H59 do Supabase (sem duplicar com o notebook).

**Estado:** compilado pelo GitHub Actions (`.github/workflows/ios.yml`); **não testado em iPhone**.

## Instalação (grátis, Apple ID comum) — uma vez, com o notebook Windows

1. No PC: instalar o **iTunes** (versão do site da Apple) e o **iloader** (github.com/nab138/iloader, releases).
2. No iPhone: instalar o **LocalDevVPN** (App Store).
3. Ligar o iPhone no PC pelo cabo, abrir o iloader, entrar com o Apple ID e instalar o **SideStore**.
4. iPhone: Ajustes → Privacidade e Segurança → **Modo de Desenvolvedor** → ligar (reinicia).
5. No iPhone, baixar o app: https://github.com/davimoreiracon-a11y/Rotina-/releases/download/ios-latest/PulseAI.ipa
   e abrir com o **SideStore** (Compartilhar → SideStore, ou SideStore → + → escolher o arquivo).
6. Abrir o Pulse AI, entrar na conta, permitir o Bluetooth.

A instalação com Apple ID grátis **vale 7 dias**: abrir o SideStore e tocar em **Refresh** antes de vencer
(com o LocalDevVPN ligado). Atualizar o site não exige reinstalar o app.

## Limitações conhecidas

- A pulseira aceita uma conexão por vez: com o QWatch Pro conectado, o app não a encontra.
- Sem o QWatch Pro, as notificações do celular na pulseira podem parar.
- O iOS não deixa a página rodar com o app fechado: a sincronização acontece ao abrir o app.
