import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { renderView } from '../dist/views.js';

// Run npm run build before the tests, as documented in README.
test('pilot catalog renders four entries, copyable prompt and limited Gemini without hydration', async () => {
  const model={title:'Integraciones MCP',path:'/dashboard/integrations',
    user:{name:'Admin ficticio',base_role:'admin'},privileged:()=>true,can:()=>true,
    baseRoles:{admin:'Administrador'},csrf:'test',endpoint:'https://awasa.example.test/mcp',
    keys:[],callbacks:[],canManageCallbacks:false};
  const html=renderView('integrations',model);
  for(const provider of ['ChatGPT','Claude','Gemini','Otros clientes']) {
    assert.ok(html.includes('<strong>'+provider+'</strong>'),provider);
  }
  assert.equal((html.match(/<details class="provider-option"/g)||[]).length,4);
  for (const provider of ['Claude Code','Google Antigravity','Cursor']) {
    assert.ok(!html.includes('<strong>'+provider+'</strong>'),provider);
  }
  assert.ok(html.includes('Web y móvil · Pendiente de habilitar'));
  assert.ok(html.includes('El propietario debe habilitar Gemini una sola vez'));
  assert.ok(html.includes('data-copy-target="mcp-setup-prompt"'));
  assert.ok(html.includes('Copiar prompt'));
  assert.match(html, /<code id="mcp-setup-prompt">[^<]*https:\/\/awasa\.example\.test\/mcp[^<]*tools\/list[^<]*<\/code>/s);
  assert.equal((html.match(/id="mcp-setup-prompt"/g)||[]).length,1);
  assert.ok(!html.includes('data-island="connection"'));
  assert.ok(!html.includes('Autorizar destino'));
  assert.ok(!html.includes('Habilitar Gemini</button>'));
  const owner = renderView('integrations', {...model, user:{name:'Owner',base_role:'owner'}, canManageCallbacks:true});
  assert.ok(owner.includes('Habilitar Gemini</button>'));
  const enabled = renderView('integrations', {...model, geminiEnabled:true});
  assert.ok(enabled.includes('Web y móvil · OAuth (piloto)'));
  assert.ok(enabled.includes('Deja el ID y el secreto de cliente vacíos'));
  assert.ok(!enabled.includes('Deshabilitar Gemini</button>'));
  const ownerEnabled = renderView('integrations', {...model, canManageCallbacks:true, geminiEnabled:true});
  assert.ok(ownerEnabled.includes('Deshabilitar Gemini</button>'));
  const hash=createHash('sha256');
  for(const file of ['client.js','app.css','geist.woff2']) hash.update(await readFile(new URL('../dist/assets/'+file,import.meta.url)));
  const version=hash.digest('hex').slice(0,16);
  assert.ok(html.includes('/assets/client.js?v='+version));
  assert.ok(html.includes('/assets/app.css?v='+version));
});
