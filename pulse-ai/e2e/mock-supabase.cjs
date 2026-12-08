// Servidor que IMITA a API do Supabase (Auth + PostgREST) apenas para testes de interface.
// Não substitui testes contra um projeto Supabase real.
const http = require('http');
const USER = { id: 'aaaaaaaa-0000-0000-0000-000000000001', email: 'teste@pulse.local', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = () => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: USER.id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
const state = { withData: true, activities: [], requests: [], manual: { heart_rate_measurements: [], sleep_sessions: [] }, posts: [] };
const now = Date.now();
state.activities = [
  { id: 'a1', device_id: null, activity_type: 'boxing', start_at: new Date(now - 26 * 3600e3).toISOString(), end_at: new Date(now - 25 * 3600e3).toISOString(), avg_heart_rate: null, max_heart_rate: null, distance_m: null, perceived_exertion: 8, notes: null, source: 'manual' },
];
function send(res, code, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*', ...headers });
  res.end(body === undefined ? '' : JSON.stringify(body));
}
http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    state.requests.push(`${req.method} ${url.pathname}`);
    if (req.method === 'OPTIONS') return send(res, 204);
    if (url.pathname === '/__control') { Object.assign(state, JSON.parse(raw || '{}')); return send(res, 200, { ok: true }); }
    if (url.pathname === '/auth/v1/token') {
      const body = JSON.parse(raw || '{}');
      if (body.password !== 'senha-correta-123') return send(res, 400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      return send(res, 200, { access_token: jwt(), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r1', user: USER });
    }
    if (url.pathname === '/auth/v1/signup') return send(res, 200, { ...USER, id: 'new', identities: [{}] });
    if (url.pathname === '/auth/v1/recover') return send(res, 200, {});
    if (url.pathname === '/auth/v1/logout') return send(res, 204);
    if (url.pathname === '/auth/v1/user') return send(res, 200, USER);
    const table = url.pathname.replace('/rest/v1/', '');
    if (table === 'profiles') {
      if (req.method === 'PATCH') return send(res, 204);
      return send(res, 200, { id: USER.id, display_name: 'Teste', birth_year: 1990, timezone: 'America/Sao_Paulo', preferences: {} });
    }
    if (table === 'activities' && req.method === 'POST') {
      const a = { id: 'n' + state.activities.length, device_id: null, max_heart_rate: null, distance_m: null, ...JSON.parse(raw) };
      state.activities.push(a);
      return send(res, 201, a);
    }
    if (table === 'activities' && req.method === 'DELETE') { state.activities = []; return send(res, 204); }
    if (table === 'activities') return send(res, 200, state.withData ? state.activities : []);
    if (table in state.manual) {
      const rows = state.manual[table];
      if (req.method === 'POST') {
        const body = JSON.parse(raw);
        state.posts.push({ table, body });
        rows.push({ id: table[0] + rows.length, device_id: null, quality: null, ...body });
        return send(res, 201);
      }
      if (req.method === 'DELETE') {
        const id = url.searchParams.get('id')?.replace('eq.', '');
        state.manual[table] = rows.filter((r) => r.id !== id);
        return send(res, 204);
      }
      return send(res, 200, state.withData ? rows : []);
    }
    if (url.pathname === '/__posts') return send(res, 200, state.posts);
    if (table === 'rpc/ingest_my_device_batch') {
      const body = JSON.parse(raw || '{}');
      state.posts.push({ table, body });
      const n = ['heart_rate', 'hrv', 'steps', 'oxygen', 'sleep_sessions', 'raw_records'].reduce((a, k) => a + (body.p_batch?.[k]?.length ?? 0), 0);
      return send(res, 200, { status: 'success', received: n, inserted: n, duplicates: 0, rejected: 0, errors: [] });
    }
    if (table.startsWith('rpc/')) return send(res, 200, [{ device_id: 'd1', token: 'pulse_dev_' + '0'.repeat(64) }]);
    return send(res, 200, []);
  });
}).listen(54321, () => console.log('mock supabase :54321'));
