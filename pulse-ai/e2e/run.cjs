// Testes de interface ponta a ponta (Playwright). Uso: node e2e/run.cjs <url-demo> <url-com-servidor-simulado>
const { chromium, devices } = require('playwright');
const assert = require('assert');
const [DEMO_URL, LIVE_URL] = process.argv.slice(2);
const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); } catch (e) { results.push(['FALHOU', name + ' — ' + e.message.split('\n')[0]]); }
}
const ctrl = (body) => fetch('http://127.0.0.1:54321/__control', { method: 'POST', body: JSON.stringify(body) });

(async () => {
  const browser = await chromium.launch();
  const consoleErrors = [];
  const newPage = async (url) => {
    const ctx = await browser.newContext({ ...devices['iPhone 15'], deviceScaleFactor: 1, timezoneId: 'America/Sao_Paulo', locale: 'pt-BR' });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => consoleErrors.push(e.message));
    p.on('console', (m) => m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(m.text()) && consoleErrors.push(m.text()));
    await p.goto(url);
    return { ctx, p };
  };
  const nav = (p, name) => p.getByRole('navigation').getByRole('button', { name, exact: true }).click();

  // ---------------- Demonstração ----------------
  {
    const { ctx, p } = await newPage(DEMO_URL);
    await step('servidor não configurado: tela explica e oferece demonstração', async () => {
      await p.getByText('Servidor não configurado').waitFor();
    });
    await p.getByRole('button', { name: 'Explorar demonstração' }).click();
    await step('demonstração identificada em todas as telas', async () => {
      for (const t of ['Hoje', 'Sono', 'Saúde', 'Atividade', 'Inteligência']) {
        await nav(p, t);
        await p.getByRole('heading', { name: t, level: 1 }).waitFor();
        await p.getByText('dados simulados, não são medições reais').waitFor();
      }
    });
    await step('navegação por hash e abertura direta na tela Hoje', async () => {
      await p.goto('about:blank');
      await p.goto(DEMO_URL + '#sono');
      await p.getByRole('button', { name: 'Explorar demonstração' }).click();
      await p.getByRole('heading', { name: 'Sono', level: 1 }).waitFor();
      await p.goto('about:blank');
      await p.goto(DEMO_URL + '#inexistente');
      await p.getByRole('button', { name: 'Explorar demonstração' }).click();
      await p.getByRole('heading', { name: 'Hoje', level: 1 }).waitFor();
    });
    await step('linha "Sono" da tela Hoje leva à tela Sono', async () => {
      await p.getByRole('button', { name: /^Sono\s/ }).first().click();
      await p.getByRole('heading', { name: 'Sono', level: 1 }).waitFor();
    });
    await step('Saúde: troca de métrica e período (filtros)', async () => {
      await nav(p, 'Saúde');
      await p.getByRole('tab', { name: 'HRV' }).click();
      await p.getByText('Índice do fabricante (método não declarado)').first().waitFor();
      await p.getByRole('tab', { name: 'SpO2' }).click();
      await p.getByText('Leituras suspeitas (7 dias)').waitFor();
      assert.equal(await p.getByRole('tab', { name: 'Diário' }).getAttribute('aria-selected'), 'true');
      await p.getByText(/Leituras do dia \(máximo de cada hora\)/).waitFor();
      for (const t of ['Semanal', 'Mensal']) {
        await p.getByRole('tab', { name: t }).click();
        assert.equal(await p.getByRole('tab', { name: t }).getAttribute('aria-selected'), 'true');
        await p.getByText('SpO2 por dia (mediana).').waitFor();
        await p.getByText('Tabela por dia').waitFor();
        await p.getByText('Medições recentes').waitFor();
      }
      await p.getByRole('tab', { name: 'Frequência' }).click();
      await p.getByRole('tab', { name: 'Diário' }).click();
      await p.getByText(/Todas as leituras do dia/).waitFor();
      assert.equal(await p.getByText('Tabela por dia').count(), 0, 'Diário não deve ter tabela');
      assert.equal(await p.getByText('Medições recentes').count(), 0, 'Diário não deve ter lista de medições');
      assert.ok((await p.locator('.recharts-surface').count()) >= 1, 'gráfico ausente');
    });
    await step('Sono: estágios da noite, estudo semanal/mensal e calorias diárias', async () => {
      await nav(p, 'Hoje');
      await p.getByText('Última noite', { exact: true }).waitFor();
      await p.getByText(/do tempo dormindo/).waitFor();
      await p.getByText('Gastas hoje, desde 00h').waitFor();
      await nav(p, 'Sono');
      await p.getByText(/Típico: 13–23% do sono/).first().waitFor();
      await p.getByText('Estágios · semana').waitFor();
      await p.getByRole('tab', { name: 'Mensal' }).click();
      await p.getByText('Estágios · mês').waitFor();
      await nav(p, 'Atividade');
      assert.equal(await p.getByRole('tab', { name: 'Diário' }).getAttribute('aria-selected'), 'true');
      await p.getByText('Calorias gastas').waitFor();
      assert.equal(await p.getByText('Tabela por dia').count(), 0, 'Diário não deve ter tabela');
      await p.getByRole('tab', { name: 'Semanal' }).click();
      await p.getByText('Calorias por dia').waitFor();
      await p.getByText('Tabela por dia').waitFor();
      await p.getByRole('tab', { name: 'Diário' }).click();
    });
    await step('Atividade: filtro por tipo', async () => {
      await nav(p, 'Atividade');
      await p.getByRole('heading', { name: 'Atividade', level: 1 }).waitFor();
      await p.getByRole('button', { name: 'Corrida', exact: true }).click();
      const texts = await p.locator('section button p.text-\\[15px\\]').allTextContents();
      assert.ok(texts.length > 0 && texts.every((t) => t === 'Corrida'), 'filtro não aplicado: ' + texts.join(','));
      await p.getByRole('button', { name: 'Todas', exact: true }).click();
    });
    await step('Atividade: validação, registro e exclusão', async () => {
      await p.getByRole('button', { name: 'Registrar' }).click();
      const dialog = p.getByRole('dialog', { name: 'Registrar atividade' });
      await dialog.getByRole('button', { name: 'Musculação' }).click();
      await dialog.getByLabel('Duração (min)').fill('9999');
      await dialog.getByRole('button', { name: 'Salvar' }).click();
      await dialog.getByRole('alert').filter({ hasText: 'Duração deve estar entre' }).waitFor();
      await dialog.getByLabel('Duração (min)').fill('45');
      await dialog.getByLabel('Esforço 1–10').fill('7');
      await dialog.getByRole('button', { name: 'Salvar' }).click();
      await dialog.waitFor({ state: 'detached' });
      await p.getByRole('button', { name: 'Musculação', exact: true }).click();
      const before = await p.locator('section button:has(p:text-is("Musculação"))').count();
      await p.locator('section button:has(p:text-is("Musculação"))').first().click();
      await p.getByRole('dialog').getByText(/TRIMP \(Banister\)|Carga por esforço percebido/).waitFor();
      await p.getByRole('button', { name: 'Excluir atividade' }).click();
      await p.getByRole('dialog').waitFor({ state: 'detached' });
      assert.equal(await p.locator('section button:has(p:text-is("Musculação"))').count(), before - 1);
    });
    await step('Inteligência: evidências visíveis ao expandir análise', async () => {
      await nav(p, 'Inteligência');
      await p.getByText('Sua frequência cardíaca em repouso').click();
      await p.getByText('Linha de base pessoal', { exact: true }).first().waitFor();
      await p.getByText('Fórmula e versão do algoritmo').click();
      await p.getByText(/pulse-recovery-exp-1/).waitFor();
    });
    await step('Perfil abre e fecha (Esc); sair da demonstração volta ao início', async () => {
      await p.getByRole('button', { name: 'Perfil e dispositivos' }).click();
      await p.getByRole('dialog', { name: 'Perfil' }).waitFor();
      await p.keyboard.press('Escape');
      await p.getByRole('dialog').waitFor({ state: 'detached' });
      await p.getByRole('button', { name: 'Sair', exact: true }).click();
      await p.getByText('Servidor não configurado').waitFor();
    });
    await ctx.close();
  }

  // ---------------- Com servidor (simulado) ----------------
  {
    await ctrl({ withData: false });
    const { ctx, p } = await newPage(LIVE_URL);
    await step('login: senha curta é recusada antes de enviar', async () => {
      await p.getByLabel('E-mail').fill('teste@pulse.local');
      await p.getByLabel('Senha').fill('123');
      await p.getByRole('button', { name: 'Entrar', exact: true }).click();
      await p.getByRole('alert').filter({ hasText: 'ao menos 8 caracteres' }).waitFor();
    });
    await step('login: credenciais erradas mostram mensagem em português', async () => {
      await p.getByLabel('Senha').fill('senha-errada-123');
      await p.getByRole('button', { name: 'Entrar', exact: true }).click();
      await p.getByRole('alert').filter({ hasText: 'E-mail ou senha incorretos.' }).waitFor();
    });
    await step('recuperação de senha: confirmação neutra (não revela se a conta existe)', async () => {
      await p.getByRole('button', { name: 'Esqueci a senha' }).click();
      await p.getByRole('button', { name: 'Enviar link' }).click();
      await p.getByRole('status').filter({ hasText: 'Se houver uma conta' }).waitFor();
      await p.getByRole('button', { name: /Voltar para entrar/ }).click();
    });
    await step('cadastro: tela de criação de conta funciona', async () => {
      await p.getByRole('button', { name: 'Criar conta' }).click();
      await p.getByLabel('Senha').fill('outra-senha-123');
      await p.getByRole('button', { name: 'Criar conta' }).last().click();
      await p.getByRole('status').filter({ hasText: 'Conta criada' }).waitFor();
      await p.getByRole('button', { name: /Voltar para entrar/ }).click();
    });
    await step('login correto abre a tela Hoje; sem dados mostra estado vazio (sem números inventados)', async () => {
      await p.getByLabel('Senha').fill('senha-correta-123');
      await p.getByRole('button', { name: 'Entrar', exact: true }).click();
      await p.getByRole('heading', { name: 'Hoje', level: 1 }).waitFor();
      await p.getByText('Nenhum dado sincronizado').waitFor();
      assert.equal(await p.getByText('dados simulados').count(), 0);
    });
    await step('com dados reais: sem pontuação de recuperação por falta de histórico', async () => {
      await ctrl({ withData: true });
      await p.reload();
      await p.getByRole('button', { name: 'Recuperação: dados insuficientes' }).waitFor();
      await p.getByText(/Aprendendo · \d+\/14 dias/).first().waitFor();
      await p.getByRole('button', { name: /^Sono: / }).waitFor();
      await p.getByRole('button', { name: /^Calorias: / }).waitFor();
      await nav(p, 'Atividade');
      await p.getByText('Boxe', { exact: true }).first().waitFor();
    });
    await step('perfil: cadastro de H59 mostra token uma única vez', async () => {
      await p.getByRole('button', { name: 'Perfil e dispositivos' }).click();
      await p.getByRole('button', { name: 'Cadastrar H59' }).click();
      await p.getByText('copie agora').waitFor();
      await p.keyboard.press('Escape');
    });
    await step('sincronizar pelo iPhone: sem Web Bluetooth mostra o caminho do Bluefy', async () => {
      await nav(p, 'Hoje');
      await p.getByRole('button', { name: 'Sincronizar pulseira' }).click();
      await p.getByText(/Bluefy – Web BLE Browser/).waitFor();
      await p.keyboard.press('Escape');
    });
    await step('sincronizar pelo iPhone: lê a pulseira (simulada) e envia com a sessão', async () => {
      await p.context().addInitScript(() => {
        const ck = (q) => { let s = 0; for (let i = 0; i < 15; i++) s += q[i]; q[15] = s & 255; return q; };
        const pkt = (...b) => { const q = new Uint8Array(16); q.set(b); return ck(q); };
        let listener = null;
        const tx = { value: null, addEventListener: (_t, cb) => { listener = cb; }, startNotifications: async () => tx };
        const emit = (q) => { tx.value = new DataView(q.buffer); listener && listener({ target: tx }); };
        const rx = { writeValueWithoutResponse: async (d) => {
          const cmd = d[0];
          window.__bandWrites = (window.__bandWrites || []).concat(cmd);
          setTimeout(() => {
            if (cmd === 3) emit(pkt(3, 77, 0));
            if (cmd === 21) { emit(pkt(21, 0, 24, 5)); emit(pkt(21, 1, 0, 0, 0, 0, 61, 62, 63)); }
            if (cmd === 57) emit(pkt(57, 255));
            if (cmd === 67) emit(pkt(67, 255));
          }, 5);
        } };
        const uart = { getCharacteristic: async (u) => (String(u).startsWith('6e400002') ? rx : tx) };
        const gatt = { connected: true, connect: async () => gatt, disconnect() { gatt.connected = false; },
          getPrimaryService: async (u) => { if (u === '6e40fff0-b5a3-f393-e0a9-e50e24dcca9e') return uart; throw new Error('NotFoundError: serviço ausente'); } };
        Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async (o) => { window.__btFilter = o; gatt.connected = true; return { name: 'H59_TESTE', gatt }; } } });
      });
      await p.reload();
      // sincronizado há pouco por aqui: lê só os últimos 2 dias (sem isso, lê a semana toda)
      await p.evaluate(() => localStorage.setItem('pulse.lastBandSync', String(Date.now())));
      await p.getByRole('button', { name: 'Sincronizar pulseira' }).click();
      await p.getByText('Sincronizado', { exact: true }).waitFor({ timeout: 30000 });
      await p.getByText(/^\d+ novo\(s\) · 0 já existia\(m\)$/).waitFor();
      await p.getByText(/informe o usuário do QWatch Pro/).waitFor();
      const writes = await p.evaluate(() => [...new Set(window.__bandWrites)].sort((a, b) => a - b));
      assert.deepEqual(writes, [3, 21, 57, 67], 'só comandos de leitura');
      const filter = await p.evaluate(() => window.__btFilter);
      assert.equal(filter.filters[0].namePrefix, 'H59');
      const posts = await (await fetch('http://127.0.0.1:54321/__posts')).json();
      const sent = posts.find((x) => x.table === 'rpc/ingest_my_device_batch');
      assert.ok(sent, 'lote não enviado');
      assert.equal(sent.body.p_device_id, 'd1');
      assert.equal(sent.body.p_batch.helper_version, 'web-0.1.0');
      assert.equal(sent.body.p_batch.heart_rate.length, 9);
      assert.equal(sent.body.p_batch.heart_rate[0].measured_at.endsWith('T03:00:00Z'), true);
      assert.equal(sent.body.p_batch.device.capabilities.battery_percent_at_sync, 77);
      await p.getByRole('button', { name: 'Ok' }).click();
    });
    await step('registro manual de FC: validação, gravação como "manual" e exclusão', async () => {
      await nav(p, 'Saúde');
      await p.getByRole('button', { name: 'Registrar frequência cardíaca manualmente' }).click();
      const sheet = p.getByRole('dialog', { name: 'Registrar frequência cardíaca' });
      await sheet.getByLabel('Frequência cardíaca (bpm)').fill('300');
      await sheet.getByRole('button', { name: 'Salvar' }).click();
      await sheet.getByText('entre 30 e 220 bpm').waitFor();
      await sheet.getByLabel('Frequência cardíaca (bpm)').fill('62');
      await sheet.getByRole('button', { name: 'Salvar' }).click();
      await sheet.waitFor({ state: 'detached' });
      await p.getByRole('tab', { name: 'Semanal' }).click();
      await p.getByText('Registro manual').first().waitFor();
      const posts = await (await fetch('http://127.0.0.1:54321/__posts')).json();
      const hr = posts.find((x) => x.table === 'heart_rate_measurements');
      assert.equal(hr.body.source, 'manual');
      assert.equal(hr.body.collection_method, 'user_entry');
      assert.equal(hr.body.value, 62);
      await p.getByRole('button', { name: 'Registrar', exact: true }).click();
      const again = p.getByRole('dialog', { name: 'Registrar frequência cardíaca' });
      await again.getByText('Seus registros manuais').waitFor();
      await again.getByRole('button', { name: 'Excluir' }).click();
      await again.getByText('Seus registros manuais').waitFor({ state: 'detached' });
      await p.keyboard.press('Escape');
    });
    await step('registro manual de sono: horários validados, sem estágios inventados', async () => {
      await nav(p, 'Sono');
      await p.getByRole('button', { name: 'Registrar sono manualmente' }).click();
      const sheet = p.getByRole('dialog', { name: 'Registrar sono' });
      const [start, end, bad] = await p.evaluate(() => {
        const f = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        const n = Date.now();
        return [f(new Date(n - 9 * 3600e3)), f(new Date(n - 3600e3)), f(new Date(n - 10 * 3600e3))];
      });
      await sheet.getByLabel('Dormiu').fill(start);
      await sheet.getByLabel('Acordou').fill(bad);
      await sheet.getByRole('button', { name: 'Salvar' }).click();
      await sheet.getByText('depois do horário de dormir').waitFor();
      await sheet.getByLabel('Acordou').fill(end);
      await sheet.getByRole('button', { name: 'Salvar' }).click();
      await sheet.waitFor({ state: 'detached' });
      await p.getByText('Registro manual: sem estágios do sono.').waitFor();
      await p.getByText('8h', { exact: false }).first().waitFor();
      const posts = await (await fetch('http://127.0.0.1:54321/__posts')).json();
      const sl = posts.find((x) => x.table === 'sleep_sessions');
      assert.equal(sl.body.source, 'manual');
      assert.equal(sl.body.stages_available, false);
    });
    await step('offline: reabre o app com dados já sincronizados (IndexedDB) e aviso de offline', async () => {
      await p.waitForFunction(() => navigator.serviceWorker.controller !== null || navigator.serviceWorker.ready.then(() => true), null, { timeout: 10000 });
      await p.reload(); // garante que o SW controla a página
      await p.waitForTimeout(800);
      await ctx.setOffline(true);
      await p.reload();
      await p.getByText(/Offline · dados sincronizados em/).waitFor({ timeout: 8000 });
      await nav(p, 'Atividade');
      await p.getByText('Boxe', { exact: true }).first().waitFor();
      await ctx.setOffline(false);
    });
    await step('service worker não guarda respostas da API no Cache Storage', async () => {
      const urls = await p.evaluate(async () => {
        const out = [];
        for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(r.url);
        return out;
      });
      assert.ok(urls.length > 0, 'cache vazio');
      assert.ok(urls.every((u) => !u.includes(':54321')), 'resposta da API em cache: ' + urls.find((u) => u.includes(':54321')));
    });
    await step('logout apaga dados offline e sessão', async () => {
      await p.getByRole('button', { name: 'Perfil e dispositivos' }).click();
      await p.getByRole('button', { name: 'Sair da conta' }).click();
      await p.getByRole('button', { name: 'Entrar', exact: true }).waitFor();
      const left = await p.evaluate(() => new Promise((res) => {
        const r = indexedDB.open('pulse-ai-offline', 1);
        r.onsuccess = () => { const q = r.result.transaction('snapshots').objectStore('snapshots').count(); q.onsuccess = () => res(q.result); };
      }));
      assert.equal(left, 0);
      assert.equal(await p.evaluate(() => localStorage.getItem('pulse-ai-auth')), null);
    });
    await ctx.close();
  }

  await browser.close();
  for (const [s, n] of results) console.log(`${s === 'ok' ? '✓' : '✗'} ${n}`);
  console.log(consoleErrors.length ? 'Erros de console:\n' + consoleErrors.join('\n') : 'Sem erros de console.');
  process.exit(results.some(([s]) => s !== 'ok') || consoleErrors.length ? 1 : 0);
})();
