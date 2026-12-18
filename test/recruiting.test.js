import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'mysql://test:test@127.0.0.1:3306/test';
const { db } = await import('../src/db.js');
const { authentication } = await import('../src/mcp/credentials.js');
const { application, applications, aiApplicationsPage } = await import('../src/recruiting/service.js');
const { responsesCsv, responsesXlsx } = await import('../src/recruiting/export.js');

const form = { id: 'form1', sections: [{ fields: [
  { id: 'name', label: 'Nombre', type: 'short' },
  { id: 'email', label: 'Correo', type: 'email' },
  { id: 'links', label: 'Perfiles', type: 'links' },
  { id: 'motivation', label: 'Motivo', type: 'long' },
] }] };
const records = Array.from({ length: 8 }, (_, i) => ({
  id: String(i), form_id: form.id, applicant_name: 'Persona ' + i, email: i + '@example.test',
  status: 'new', created_at: '2026-12-18 00:00:00.000', ai_consent: i !== 3,
  answers: { name: 'Persona ' + i, email: i + '@example.test', links: { github: 'https://example.test' }, motivation: '=1+1' },
}));
const original = db.execute;
test.after(() => { db.execute = original; return db.end(); });

test('MCP owner/admin active only, including revoked/absent credentials', async () => {
  for (const [role, status, authorized] of [['owner','active',true], ['admin','active',true], ['core','active',false], ['member','active',false], ['admin','pending',false], [null,null,false]]) {
    db.execute = async (sql) => {
      assert.match(sql, /revoked_at IS NULL/); assert.match(sql, /expires_at > UTC_TIMESTAMP/);
      return [role ? [{ id: 'key', user_id: 'user', base_role: role, status }] : []];
    };
    const req = { get: () => 'Bearer sbg_at_' + 'a'.repeat(43) };
    const res = { set() { return this; }, status(code) { assert.equal(code,401); return this; }, json() {} };
    let passed = false;
    await authentication(req,res,()=>{passed=true;});
    assert.equal(passed, authorized);
  }
});

test('MCP searches and individual reads enforce consent and provide names and links', async () => {
  db.execute = async (sql, params) => {
    assert.match(sql, /ai_consent = TRUE/);
    assert.equal(params[0], form.id);
    if (sql.includes('AND id = ?')) return [records.filter(row => row.ai_consent && row.id === params[1])];
    assert.match(sql, /applicant_name LIKE/);
    return [[records[0]]];
  };
  const results = await applications(form,{ forAI:true,query:'Persona 0' });
  assert.equal(results.items[0].applicant_name,'Persona 0');
  const detail = await application(form,'0',true);
  assert.equal(detail.email,'0@example.test');
  assert.deepEqual(detail.answers.find(a=>a.id==='links').answer,{github:'https://example.test'});
  await assert.rejects(application(form,'3',true),{status:404});
});

test('keyset pagination returns every consented record once; rejects inaccessible cursor', async () => {
  const connection = { execute: async (sql, params) => {
    assert.match(sql,/ai_consent = TRUE/); assert.equal(params[0],form.id);
    if (sql.includes('SELECT id, created_at')) return [records.filter(row=>row.ai_consent && row.id===params[1])];
    const after = params.length===5 ? params[3] : '';
    return [records.filter(row=>row.ai_consent && row.id>after).slice(0,params.at(-1))];
  }};
  let after_id, ids=[];
  do {
    const page=await aiApplicationsPage(form,{after_id,size:2},connection);
    ids.push(...page.applications.map(row=>row.id)); after_id=page.next_cursor;
    assert.equal(page.more,Boolean(after_id));
  } while(after_id);
  assert.deepEqual(ids,records.filter(row=>row.ai_consent).map(row=>row.id));
  await assert.rejects(aiApplicationsPage(form,{after_id:'3'},connection),{status:404});
});

test('dashboard export includes nonconsenting rows and neutralizes spreadsheet formulas', async () => {
  const connection={execute:async(sql)=>{assert.doesNotMatch(sql,/ai_consent = TRUE/);return [records];}};
  let csv='';
  for await(const chunk of responsesCsv(form,connection)) csv+=chunk;
  assert.match(csv,/Persona 3/);
  assert.match(csv,/"'=1\+1"/);
  assert.match(csv,/https:\/\/example.test/);
  const xlsx=await responsesXlsx(form,connection);
  assert.equal(xlsx.subarray(0,4).toString('hex'),'504b0304');
  assert.match(xlsx.toString(),/Persona 3/);
  assert.match(xlsx.toString(),/<c t="inlineStr"><is><t xml:space="preserve">=1\+1<\/t>/);
});

test('MCP HTTP SDK exposes full fichas to admin but denies demoted user', async () => {
  const { default: express } = await import('express');
  const { mcp } = await import('../src/mcp/server.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const app=express(); app.use(mcp);
  let role='admin';
  const record={...records[0], id:'11111111-1111-4111-8111-111111111111'};
  db.execute=async(sql)=>{
    if(sql.includes('FROM mcp_keys')) return [[{id:'key',user_id:'user',base_role:role,status:'active'}]];
    if(sql.includes('FROM forms')) return [[{...form,slug:'test',status:'open',schema_json:form.sections}]];
    if(sql.includes('FROM applications')) {
      assert.match(sql,/ai_consent = TRUE/);
      return [[record]];
    }
    assert.match(sql,/INSERT INTO audit_events/); return [{}];
  };
  const listener=app.listen(0,'127.0.0.1'); await new Promise(resolve=>listener.once('listening',resolve));
  const url=new URL('http://127.0.0.1:'+listener.address().port+'/mcp');
  const headers={Authorization:'Bearer sbg_at_'+'a'.repeat(43)};
  const client=new Client({name:'test',version:'1.0.0'});
  try {
    await client.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers}}));
    const tools=await client.listTools();
    assert.ok(tools.tools.some(tool=>tool.name==='list_applications'));
    const response=await client.callTool({name:'read_applications',arguments:{slug:'test',ids:[record.id]}});
    assert.equal(response.structuredContent.applications[0].email,record.email);
    const page=await client.callTool({name:'list_applications',arguments:{slug:'test'}});
    assert.equal(page.structuredContent.applications[0].applicant_name,record.applicant_name);
    role='core';
    const denied=await fetch(url,{method:'GET',headers});
    assert.equal(denied.status,401);
  } finally {
    await client.close(); listener.closeAllConnections(); await new Promise(resolve=>listener.close(resolve));
  }
});
