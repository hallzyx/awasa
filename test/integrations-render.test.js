import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { renderView } from '../dist/views.js';

// Run npm run build before the tests, as documented in README.
test('integration catalog lists six providers without hydration and uses fingerprinted assets', async () => {
  const model={title:'Integraciones MCP',path:'/dashboard/integrations',
    user:{name:'Admin ficticio',base_role:'admin'},privileged:()=>true,can:()=>true,
    baseRoles:{admin:'Administrador'},csrf:'test',endpoint:'https://awasa.example.test/mcp',
    keys:[],callbacks:[],canManageCallbacks:false};
  const html=renderView('integrations',model);
  for(const provider of ['Claude Code','ChatGPT','Claude','Google Antigravity','Cursor','Otros clientes']) {
    assert.ok(html.includes('<strong>'+provider+'</strong>'),provider);
  }
  assert.equal((html.match(/<details class="provider-option"/g)||[]).length,6);
  assert.ok(!html.includes('data-island="connection"'));
  assert.ok(!html.includes('Autorizar destino'));
  const hash=createHash('sha256');
  for(const file of ['client.js','app.css','geist.woff2']) hash.update(await readFile(new URL('../dist/assets/'+file,import.meta.url)));
  const version=hash.digest('hex').slice(0,16);
  assert.ok(html.includes('/assets/client.js?v='+version));
  assert.ok(html.includes('/assets/app.css?v='+version));
});
