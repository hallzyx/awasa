import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'mysql://test:test@127.0.0.1:3306/test';
process.env.OAUTH_REDIRECT_URIS = 'https://existing.example.test/callback';
const { validRedirectUri } = await import('../src/mcp/redirect-policy.js');
const { allowedCallback, oauthCallbacks } = await import('../src/mcp/callbacks.js');
const { authentication } = await import('../src/mcp/credentials.js');
const { oauthApi } = await import('../src/mcp/oauth.js');
const { db } = await import('../src/db.js');
const { connectionProviders } = await import('../src/mcp/providers.js');
const { default: express } = await import('express');

const callback = 'http://localhost:8765/callback';
const cloud = 'https://agent.example.test/callback';
const existing = 'https://existing.example.test/callback';
const clientId = '00000000-0000-4000-8000-000000000001';
const redirectId = '00000000-0000-4000-8000-000000000002';
const originalExecute = db.execute, originalGetConnection = db.getConnection;

test('strict redirects: HTTPS or exact explicit loopback, never wildcard or other scheme', () => {
  for (const valid of [callback, cloud, 'https://example.test', 'http://127.0.0.1:8787/callback', 'http://[::1]:8787/callback']) assert.ok(validRedirectUri(valid), valid);
  for (const invalid of ['http://agent.example.test/callback', 'http://192.168.1.2:8765/callback', 'http://localhost.evil.test:8765/callback', 'http://localhost/callback', 'http://localhost:80/callback', 'http://127.1:8765/callback', 'http://localhost:8765/callback#fragment', 'https://user:pass@example.test/callback', 'https://*.example.test/callback', 'https:///evil.test/callback', 'https://example.test/a/../callback', 'https://example.test/callback\n', 'cursor://callback']) assert.equal(validRedirectUri(invalid), false, invalid);
});

test('existing environment allowlist and database destinations have exact matching', async () => {
  db.execute = async (sql, params) => {
    assert.match(sql, /FROM oauth_redirects/);
    return [params[0] === callback ? [{ redirect_uri: callback }] : []];
  };
  assert.equal(await allowedCallback(existing), true);
  assert.equal(await allowedCallback(callback), true);
  assert.equal(await allowedCallback(callback + '/extra'), false);
  assert.equal(await allowedCallback(callback.replace('8765', '8766')), false);
  assert.equal(await allowedCallback('http://example.test:8765/callback'), false);
});

test('provider guides are data-driven and never generate real keys', () => {
  const providers = connectionProviders('https://awasa.example.test/mcp');
  assert.deepEqual(providers.map(p => p.name), ['Claude Code', 'ChatGPT', 'Claude', 'Google Antigravity', 'Cursor', 'Otros clientes']);
  assert.match(providers[0].example, /--callback-port 8765/);
  const antigravity = providers.find(p => p.id === 'antigravity');
  assert.equal(JSON.parse(antigravity.example).mcpServers.awasa.serverUrl, 'https://awasa.example.test/mcp');
  assert.ok(antigravity.steps.some(step => step.includes('https://antigravity.google/oauth-callback') && step.includes('https://antigravity.google.com/oauth/callback')));
  const cursor = providers.find(p => p.id === 'cursor');
  assert.equal(JSON.parse(cursor.example).mcpServers.awasa.url, 'https://awasa.example.test/mcp');
  assert.equal(JSON.parse(cursor.alternateExample).mcpServers.awasa.headers.Authorization, 'Bearer ${env:SBG_MCP_TOKEN}');
});

test('HTTP registration and revocation: owner enables provider, admin cannot change global policy, personal keys unaffected', async () => {
  const redirects = new Map();
  let callbackId;
  let revokeCount = 0;
  let kind = 'oauth';
  let role = 'admin';
  db.execute = async (sql, params) => {
    if (sql.includes('SELECT id, base_role, status FROM users')) return [[{id:'owner',base_role:'owner',status:'active'}]];
    if (sql.includes('FROM oauth_redirects WHERE redirect_uri')) return [redirects.has(params[0]) ? [{redirect_uri:params[0]}] : []];
    if (sql.startsWith('SELECT id, redirect_uri FROM oauth_redirects WHERE id')) return [[...redirects].filter(([,id])=>id===params[0]).map(([redirect_uri,id])=>({id,redirect_uri}))];
    if (sql.includes('INSERT INTO oauth_redirects')) { callbackId=params[0]; redirects.set(params[2],callbackId); return [{}]; }
    if (sql.includes('INSERT INTO oauth_clients')) return [{}];
    if (sql.includes('SELECT id, name FROM oauth_clients')) return [[{id:clientId,name:'Test provider'}]];
    if (sql.includes('UPDATE mcp_keys m JOIN')) {
      assert.match(sql,/m.kind = 'oauth'/); assert.equal(params[0],callback); revokeCount++;
      return [{affectedRows:1}];
    }
    if (sql.includes('DELETE FROM oauth_codes')) return [{}];
    if (sql.includes('DELETE FROM oauth_redirects')) { redirects.delete(callback); return [{}]; }
    if (sql.includes('INSERT INTO audit_events')) return [{}];
    if (sql.includes('FROM mcp_keys m JOIN users')) return [[{id:'key',user_id:'user',base_role:'admin',status:'active',kind,redirect_uri:callback}]];
    throw Error('Unexpected query: '+sql);
  };
  db.getConnection = async () => ({execute:(...args)=>db.execute(...args),beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{}});
  const app=express();
  app.use(oauthApi);
  app.use(express.urlencoded({extended:false}));
  app.use((req,res,next)=>{req.user={id:'owner',base_role:role,status:'active'};next();});
  app.use(oauthCallbacks);
  app.get('/check',authentication,(req,res)=>res.sendStatus(204));
  app.use((error,req,res,next)=>res.status(error.status||500).json({error:error.message}));
  const listener=app.listen(0,'127.0.0.1'); await new Promise(resolve=>listener.once('listening',resolve));
  const origin='http://127.0.0.1:'+listener.address().port;
  const register = uri => fetch(origin+'/oauth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({redirect_uris:[uri],token_endpoint_auth_method:'none'})});
  const add = uri => fetch(origin+'/integrations/callbacks',{method:'POST',redirect:'manual',body:new URLSearchParams({label:'New agent',redirect_uri:uri})});
  const check = () => fetch(origin+'/check',{headers:{Authorization:'Bearer sbg_at_'+'a'.repeat(43)}});
  try {
    assert.equal((await register(existing)).status,201);
    assert.equal((await register(callback)).status,400);
    assert.equal((await add(callback)).status,403);
    role='owner';
    assert.equal((await add('http://evil.test:8765/callback')).status,400);
    assert.equal((await add(callback)).status,303);
    assert.equal((await register(callback)).status,201);
    assert.equal((await register(callback.replace('8765','8766'))).status,400);
    assert.equal((await check()).status,204);
    role='admin';
    assert.equal((await fetch(origin+'/integrations/callbacks/'+callbackId+'/remove',{method:'POST',redirect:'manual'})).status,403);
    role='owner';
    assert.equal((await fetch(origin+'/integrations/callbacks/'+callbackId+'/remove',{method:'POST',redirect:'manual'})).status,303);
    assert.equal(revokeCount,1);
    assert.equal((await register(callback)).status,400);
    assert.equal((await check()).status,401);
    kind='personal';
    assert.equal((await check()).status,204);
    assert.equal((await register(existing)).status,201);
  } finally {
    listener.closeAllConnections(); await new Promise(resolve=>listener.close(resolve));
  }
});
test.after(async()=>{db.execute=originalExecute;db.getConnection=originalGetConnection;await db.end();});
