import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
process.env.DATABASE_URL ||= 'mysql://test:test@127.0.0.1:3306/test';
const { validGeminiRegistration } = await import('../src/mcp/redirect-policy.js');
const { oauthApi, oauthWeb } = await import('../src/mcp/oauth.js');
const { oauthCallbacks } = await import('../src/mcp/callbacks.js');
const { auth } = await import('../src/auth/router.js');
const { authentication } = await import('../src/mcp/credentials.js');
const { digest, pkceDigest } = await import('../src/auth/crypto.js');
const { db } = await import('../src/db.js');
const { default: express } = await import('express');

const urisFor = id => ['','-sandbox','-test'].flatMap(host => ['r','a'].map(path =>
  'https://oauth-redirect'+host+'.googleusercontent.com/'+path+'/user_bound_custom-mcp-'+id));
const uris = urisFor('example-user-A');
const otherUris = urisFor('example-user-B');
const legacy = 'https://chatgpt.example.test/callback';

test('Gemini registration: six precise Google URLs with a common connector identifier; no wildcard, query, lookalike, mixed destinations or duplicates', () => {
  assert.ok(validGeminiRegistration(uris));
  assert.ok(validGeminiRegistration([uris[0]]));
  for (const bad of [
    [], [...uris,uris[0]], [uris[0],uris[0]], [uris[0],otherUris[1]], [uris[0],legacy],
    [uris[0]+'?redirect=https://evil.test'], [uris[0]+'#hash'], [uris[0]+'*'],
    [uris[0].replace('googleusercontent.com','googleusercontent.com.evil.test')],
    [uris[0].replace('googleusercontent.com','googleusercontent.com:8443')],
    [uris[0].replace('https://','http://')],
    [uris[0].replace('/r/','/other/')], [uris[0].replace('user_bound_custom-mcp-','other-')],
    [uris[0].replace('example-user','%65xample-user')],
    [uris[0].replace('oauth-redirect','evil@oauth-redirect')],
  ]) assert.equal(validGeminiRegistration(bad), false, JSON.stringify(bad));
});

test('Gemini DCR over HTTP: owner switch, independent confidential clients, consent, exact callback, PKCE, secret, role checks, refresh and revocation', async () => {
  const clients = new Map(), codes = new Map(), keys = new Map();
  const originalExecute = db.execute, originalGet = db.getConnection;
  const roles = { owner:'owner', admin:'admin' };
  let enabled = false, loggedIn = 'admin';
  const user = id => ({ id, base_role:roles[id], status:'active', email:id+'@example.test' });
  const result = rows => [rows];
  const find = (map, predicate) => [...map.values()].find(predicate);
  db.execute = async (sql, args) => {
    if (sql.includes('FROM oauth_provider_policies')) return result([{enabled:Number(enabled)}]);
    if (sql.includes('UPDATE oauth_provider_policies')) { enabled=args[0]; return result({affectedRows:1}); }
    if (sql.includes('FROM oauth_redirects WHERE redirect_uri')) return result(args[0]===legacy?[{redirect_uri:legacy}]:[]);
    if (sql.includes('FROM users WHERE id')) return result([user(args[0])]);
    if (sql.includes('INSERT INTO oauth_clients')) {
      if (sql.includes('redirect_uris_json')) {
        const [id,name,redirect_uris_json,registration_policy,client_secret_hash] = args;
        clients.set(id,{id,name,redirect_uris_json,registration_policy,client_secret_hash,redirect_uri:null});
      } else {
        const [id,name,redirect_uri] = args;
        if (!find(clients,c=>c.redirect_uri===redirect_uri)) clients.set(id,{id,name,redirect_uri,registration_policy:'manual'});
      }
      return result({});
    }
    if (sql.includes('FROM oauth_clients WHERE redirect_uri')) return result([find(clients,c=>c.redirect_uri===args[0])].filter(Boolean));
    if (sql.includes('FROM oauth_clients WHERE id')) return result([clients.get(args[0])].filter(Boolean));
    if (sql.includes('INSERT INTO oauth_codes')) {
      const [token_hash,user_id,client_id,redirect_uri,challenge]=args;
      codes.set(token_hash,{token_hash,user_id,client_id,redirect_uri,challenge}); return result({});
    }
    if (sql.startsWith('SELECT') && sql.includes('FROM oauth_codes WHERE token_hash')) {
      const code=codes.get(args[0]); return result(code?.client_id===args[1]?[code]:[]);
    }
    if (sql.includes('DELETE FROM oauth_codes WHERE token_hash')) { codes.delete(args[0]);return result({}); }
    if (sql.includes('INSERT INTO mcp_keys')) {
      const [id,user_id,label,tail,token_hash,client_id,refresh_hash,oauth_redirect_uri]=args;
      keys.set(id,{id,user_id,label,tail,token_hash,client_id,refresh_hash,oauth_redirect_uri,kind:'oauth',revoked:false});return result({});
    }
    if (sql.includes('FROM mcp_keys WHERE refresh_hash')) {
      const key=find(keys,k=>k.refresh_hash===args[0]&&k.client_id===args[1]);return result(key?[key]:[]);
    }
    if (sql.includes('UPDATE mcp_keys SET token_hash')) {
      const key=find(keys,k=>k.refresh_hash===args[3]&&k.client_id===args[4]&&!k.revoked);
      if(key) Object.assign(key,{token_hash:args[0],tail:args[1],refresh_hash:args[2]});
      return result({affectedRows:key?1:0});
    }
    if (sql.includes('FROM mcp_keys m JOIN users')) {
      const key=find(keys,k=>k.token_hash===args[0]&&!k.revoked);
      return result(key?[{...clients.get(key.client_id),...key,...user(key.user_id),id:key.id}]:[]);
    }
    if (sql.includes('UPDATE mcp_keys m JOIN oauth_clients')) {
      assert.match(sql,/registration_policy = 'gemini'/);
      for(const key of keys.values()) if(clients.get(key.client_id)?.registration_policy==='gemini') key.revoked=true;
      return result({});
    }
    if (sql.includes('DELETE oc FROM oauth_codes')) {
      for(const [id,code] of codes) if(clients.get(code.client_id)?.registration_policy==='gemini') codes.delete(id);
      return result({});
    }
    if (sql.includes('INSERT INTO audit_events')) return result({});
    throw Error('Unexpected query: '+sql);
  };
  db.getConnection=async()=>({execute:(...args)=>db.execute(...args),beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{}});
  const app=express();
  app.use(oauthApi);
  app.use(express.urlencoded({extended:false}));
  app.use((req,res,next)=>{
    req.user=loggedIn ? user(loggedIn) : undefined;
    res.set('Content-Security-Policy',"form-action 'self'");
    res.render=(view,props)=>res.json({view,params:props.params,nextPath:props.nextPath});
    next();
  });
  app.use(auth,oauthCallbacks,oauthWeb);
  app.get('/check',authentication,(req,res)=>res.sendStatus(204));
  app.use((err,req,res,next)=>res.status(err.status||500).json({error:err.message}));
  const listener=app.listen(0,'127.0.0.1');await new Promise(resolve=>listener.once('listening',resolve));
  const origin='http://127.0.0.1:'+listener.address().port;
  const post=(path,body)=>fetch(origin+path,{method:'POST',redirect:'manual',body:new URLSearchParams(body)});
  const register=(redirect_uris,token_endpoint_auth_method='client_secret_post')=>fetch(origin+'/oauth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_name:'Google',redirect_uris,token_endpoint_auth_method,grant_types:['authorization_code','refresh_token'],response_types:['code']})});
  const toggle=decision=>post('/integrations/providers/gemini',{decision});
  const verifier=randomBytes(32).toString('base64url');
  // Google has been observed sending opaque state values over 1 KiB.
  const longState=randomBytes(834).toString('base64url');
  const params=(client,redirect_uri)=>({client_id:client.client_id,redirect_uri,response_type:'code',state:longState,code_challenge_method:'S256',code_challenge:pkceDigest(verifier)});
  const authorize=(client,uri,decision='allow')=>post('/oauth/authorize',{...params(client,uri),decision});
  const bridgeTarget=async response=>{
    assert.equal(response.status,200);
    assert.equal(response.headers.get('location'),null);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.get('referrer-policy'),'no-referrer');
    assert.match(response.headers.get('content-security-policy'),/form-action 'none'/);
    const html=await response.text();
    const meta=html.match(/<meta http-equiv="refresh" content="0;url=([^"]+)">/);
    const link=html.match(/<a href="([^"]+)" rel="noreferrer">/);
    assert.ok(meta);
    assert.equal(link?.[1],meta[1]);
    assert.doesNotMatch(html,/<script|<form/i);
    return new URL(meta[1].replaceAll('&amp;','&').replaceAll('&quot;','"').replaceAll('&lt;','<').replaceAll('&gt;','>'));
  };
  const exchange=(client,code,uri,extra={})=>post('/oauth/token',{grant_type:'authorization_code',client_id:client.client_id,...(client.client_secret&&{client_secret:client.client_secret}),redirect_uri:uri,code,code_verifier:verifier,...extra});
  const refresh=(client,token)=>post('/oauth/token',{grant_type:'refresh_token',client_id:client.client_id,...(client.client_secret&&{client_secret:client.client_secret}),refresh_token:token});
  const check=token=>fetch(origin+'/check',{headers:{Authorization:'Bearer '+token}});
  try {
    assert.equal((await register(uris)).status,400);
    assert.equal((await toggle('enable')).status,403);
    loggedIn='owner';assert.equal((await toggle('enable')).status,303);
    assert.equal(enabled,true);
    assert.equal((await register([uris[0],otherUris[1]])).status,400);
    const res=await register(uris);assert.equal(res.status,201);
    const client=await res.json();assert.deepEqual(client.redirect_uris,uris);assert.ok(client.client_secret);
    assert.equal(clients.get(client.client_id).client_secret_hash,digest(client.client_secret));
    assert.notEqual(clients.get(client.client_id).client_secret_hash,client.client_secret);
    const second=await (await register(otherUris)).json();
    assert.notEqual(second.client_id,client.client_id);assert.notEqual(second.client_secret,client.client_secret);
    // No callback reuse or substitution between users, even on a trusted Google host.
    assert.equal((await authorize(client,otherUris[0])).status,400);
    // Reproduce the initial Gemini GET as an unauthenticated visitor, then the
    // login continuation and consent GET. No external Google request is made.
    loggedIn=null;
    const encodedState = longState + ' +%&= <script> "quoted" ';
    const authorizationQuery = new URLSearchParams({...params(client,uris[1]),state:encodedState});
    const attempt=await fetch(origin+'/oauth/authorize?'+authorizationQuery,{redirect:'manual'});
    assert.equal(attempt.status,303);
    const loginUrl=new URL(attempt.headers.get('location'),origin);
    assert.equal(loginUrl.pathname,'/login');
    const nextPath=loginUrl.searchParams.get('next');
    assert.equal(new URL(nextPath,origin).searchParams.get('state'),encodedState);
    const loginView=await (await fetch(loginUrl)).json();
    assert.equal(loginView.view,'login');
    assert.equal(loginView.nextPath,nextPath);
    loggedIn='admin';
    const afterLogin=await fetch(loginUrl,{redirect:'manual'});
    assert.equal(afterLogin.headers.get('location'),nextPath);
    const consentResponse=await fetch(origin+nextPath);
    assert.equal(consentResponse.headers.get('content-security-policy'),"form-action 'self'");
    const consentView=await consentResponse.json();
    assert.equal(consentView.view,'oauth-consent');
    assert.equal(consentView.params.state,encodedState);
    const specialConsent=await post('/oauth/authorize',{...consentView.params,decision:'deny'});
    assert.equal((await bridgeTarget(specialConsent)).searchParams.get('state'),encodedState);
    // Bounded, mandatory state: reject missing, duplicate, empty, overlong
    // and control-character input, without silently truncating anything.
    const query = new URLSearchParams(params(client,uris[0]));
    for (const invalid of ['', 'a'.repeat(4097), '%'.repeat(1500), 'bad\nstate']) {
      query.set('state',invalid);
      assert.equal((await fetch(origin+'/oauth/authorize?'+query,{redirect:'manual'})).status,400);
    }
    query.delete('state');
    assert.equal((await fetch(origin+'/oauth/authorize?'+query,{redirect:'manual'})).status,400);
    query.append('state','one');query.append('state','two');
    assert.equal((await fetch(origin+'/oauth/authorize?'+query,{redirect:'manual'})).status,400);
    query.set('state','x'.repeat(4096));
    assert.equal((await fetch(origin+'/oauth/authorize?'+query,{redirect:'manual'})).status,200);
    const denied=await bridgeTarget(await authorize(client,uris[0],'deny'));
    assert.equal(denied.origin+denied.pathname,uris[0]);
    assert.equal(denied.searchParams.get('error'),'access_denied');
    assert.equal(denied.searchParams.get('state'),longState);
    assert.equal(denied.searchParams.has('code'),false);
    const approved=await bridgeTarget(await authorize(client,uris[1]));
    assert.equal(approved.origin+approved.pathname,uris[1]);
    assert.equal(approved.searchParams.get('state'),longState);
    const code=approved.searchParams.get('code');assert.ok(code);
    assert.equal(approved.searchParams.has('client_secret'),false);
    assert.equal((await exchange(client,code,uris[1],{client_secret:second.client_secret})).status,400);
    assert.equal((await exchange({...client,client_secret:undefined},code,uris[1])).status,400);
    assert.equal((await exchange(client,code,uris[0])).status,400);
    assert.equal((await exchange(client,code,uris[1],{code_verifier:'x'.repeat(43)})).status,400);
    const exchanged=await exchange(client,code,uris[1]);assert.equal(exchanged.status,200);
    const tokens=await exchanged.json();assert.equal((await check(tokens.access_token)).status,204);
    assert.equal((await exchange(client,code,uris[1])).status,400);
    const rotated=await (await refresh(client,tokens.refresh_token)).json();
    assert.ok(rotated.access_token);assert.equal((await check(tokens.access_token)).status,401);
    assert.equal((await check(rotated.access_token)).status,204);
    roles.admin='core';assert.equal((await check(rotated.access_token)).status,401);
    assert.equal((await refresh(client,rotated.refresh_token)).status,400);
    roles.admin='admin';
    const pending=(await bridgeTarget(await authorize(second,otherUris[0]))).searchParams.get('code');assert.ok(pending);
    // Existing manual clients are independent of the Gemini switch.
    const manual=await (await register([legacy],'none')).json();
    const manualConsent=await fetch(origin+'/oauth/authorize?'+new URLSearchParams(params(manual,legacy)));
    assert.equal(manualConsent.headers.get('content-security-policy'),"form-action 'self' "+new URL(legacy).origin);
    const manualResponse=await authorize(manual,legacy);
    assert.equal(manualResponse.status,303);
    const manualCode=new URL(manualResponse.headers.get('location')).searchParams.get('code');
    const manualToken=await (await exchange(manual,manualCode,legacy)).json();
    assert.equal((await check(manualToken.access_token)).status,204);
    loggedIn='owner';assert.equal((await toggle('disable')).status,303);
    assert.equal((await register(uris)).status,400);
    assert.equal((await check(rotated.access_token)).status,401);
    assert.equal((await refresh(client,rotated.refresh_token)).status,400);
    assert.equal((await exchange(second,pending,otherUris[0])).status,400);
    assert.equal((await check(manualToken.access_token)).status,204);
    assert.equal((await toggle('enable')).status,303);
    assert.equal((await check(rotated.access_token)).status,401);
    assert.equal((await refresh(client,rotated.refresh_token)).status,400);
  } finally {
    listener.closeAllConnections();await new Promise(resolve=>listener.close(resolve));
    db.execute=originalExecute;db.getConnection=originalGet;await db.end();
  }
});
