import { ChevronDown, KeyRound, Plus } from 'lucide-react';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Input } from './ui/input';
import { connectionProviders } from '../mcp/providers.js';
import { CopyButton, Csrf, date, Empty, Field, Heading, SectionCard, Status } from './shared';

export function ConnectionInstructions({ endpoint, provider, geminiEnabled }) {
  const guide = connectionProviders(endpoint, { geminiEnabled }).find(item => item.id === provider);
  if (!guide) return null;
  return <div className="connection-guide">
    {guide.steps && <ol>{guide.steps.map(step => <li key={step}>{step}</li>)}</ol>}
    {guide.note && <p>{guide.note}</p>}
    {guide.prompt && <>
      <div><CopyButton target="mcp-setup-prompt" label="Copiar prompt"/></div>
      <pre><code id="mcp-setup-prompt">{guide.prompt}</code></pre>
    </>}
    {guide.docs && <a className="text-link" href={guide.docs} target="_blank" rel="noreferrer">Documentación del cliente</a>}
  </div>;
}

function OAuthCallbacks({ callbacks, csrf, canManageCallbacks, geminiEnabled }) {
  return <SectionCard title="Destinos OAuth autorizados" description={canManageCallbacks
    ? 'Autoriza la URL de retorno exacta de un cliente nuevo sin redesplegar Awasa.'
    : 'Los clientes que usan OAuth necesitan una URL de retorno autorizada por el propietario.'}>
    {canManageCallbacks && <div className="stack">
      <div><strong>Gemini · Registro automático</strong><p className="muted">{geminiEnabled ? 'Habilitado para las cuentas de Awasa con permisos de administración.' : 'Deshabilitado. Actívalo una sola vez para todo el equipo.'}</p></div>
      <form method="post" action="/dashboard/integrations/providers/gemini" data-confirm={geminiEnabled ? '¿Deshabilitar Gemini y revocar todas sus conexiones automáticas?' : undefined}>
        <Csrf value={csrf}/>
        <input type="hidden" name="decision" value={geminiEnabled ? 'disable' : 'enable'}/>
        <Button variant={geminiEnabled ? 'outline' : 'default'}>{geminiEnabled ? 'Deshabilitar Gemini' : 'Habilitar Gemini'}</Button>
      </form>
    </div>}
    {canManageCallbacks && <form method="post" action="/dashboard/integrations/callbacks" className="stack">
      <Csrf value={csrf}/>
      <div className="field-grid">
        <Field label="Nombre del cliente" name="callback-label"><Input name="label" id="callback-label" required minLength={2} maxLength={100} placeholder="Ej. Mi asistente"/></Field>
        <Field label="URI de retorno OAuth" name="callback-url"><Input name="redirect_uri" id="callback-url" required type="url" maxLength={512} placeholder="https://…/callback"/></Field>
      </div>
      <p className="muted">HTTPS o HTTP loopback con puerto explícito. Copia la URL exacta desde la configuración del cliente. Autoriza únicamente destinos de confianza.</p>
      <Button type="submit" className="self-start"><Plus/> Autorizar destino</Button>
    </form>}
    {callbacks.length ? <div className="table-wrap"><table>
      <thead><tr><th>Cliente</th><th>URI de retorno</th><th>Origen</th>{canManageCallbacks && <th><span className="sr-only">Acciones</span></th>}</tr></thead>
      <tbody>{callbacks.map(callback => <tr key={callback.redirect_uri}>
        <td><strong>{callback.label}</strong></td><td><code className="callback-uri">{callback.redirect_uri}</code></td>
        <td>{callback.managed ? 'Panel' : 'Servidor'}</td>
        {canManageCallbacks && <td>{callback.managed && <form method="post" action={'/dashboard/integrations/callbacks/' + callback.id + '/remove'} data-confirm="¿Retirar este destino y revocar todas las conexiones OAuth que lo usan?">
          <Csrf value={csrf}/><Button variant="outline" size="sm" aria-label={'Retirar ' + callback.label}>Retirar</Button>
        </form>}</td>}
      </tr>)}</tbody>
    </table></div> : <Empty Icon={KeyRound} title="Sin destinos OAuth autorizados">Los clientes con clave personal no requieren un destino OAuth.</Empty>}
  </SectionCard>;
}

export function Integrations({ endpoint, keys, created, csrf, callbacks = [], canManageCallbacks = false, geminiEnabled = false }) {
  return <>
    <Heading title="Integraciones MCP" description="Conecta tu agente preferido con tu propia cuenta de Awasa."/>
    <Card className="public-link-card"><div className="link-icon"><KeyRound size={20}/></div>
      <div><strong>Endpoint MCP para todos los asistentes</strong><code id="mcp-endpoint">{endpoint}</code></div><CopyButton target="mcp-endpoint" label="Copiar URL"/>
    </Card>
    {created && <Card className="public-link-card secret-card" data-agent-hidden>
      <div className="link-icon"><KeyRound size={20}/></div><div><strong>Nueva clave personal</strong><code id="mcp-secret">{created}</code><small>Guárdala ahora. El valor completo se muestra una sola vez.</small></div>
      <CopyButton target="mcp-secret" label="Copiar clave"/>
    </Card>}
    <div className="split">
      <SectionCard title="Conectar un asistente" description="Conecta ChatGPT, Claude o Gemini con tu cuenta de Awasa. Para otros clientes compatibles, utiliza la guía genérica.">
        <div className="provider-list" aria-label="Asistentes MCP">
          {connectionProviders(endpoint, { geminiEnabled }).map(provider => <details className="provider-option" name="mcp-provider" key={provider.id}>
            <summary>
              <span><strong>{provider.name}</strong><small>{provider.surface}</small></span>
              <ChevronDown size={17} aria-hidden="true"/>
            </summary>
            <ConnectionInstructions endpoint={endpoint} provider={provider.id} geminiEnabled={geminiEnabled}/>
          </details>)}
        </div>
      </SectionCard>
      <SectionCard title="Generar clave personal" description="Una clave por cliente, válida 30 días. Guarda el valor como secreto y revócalo si dejas de usarlo.">
        <form method="post" className="stack" action="/dashboard/integrations/keys"><Csrf value={csrf}/>
          <Field label="Nombre de la clave" name="key-label"><Input name="label" id="key-label" required minLength={2} maxLength={100} placeholder="Ej. Mi asistente personal"/></Field>
          <Button className="self-start"><Plus/> Generar clave</Button>
        </form>
      </SectionCard>
    </div>
    <OAuthCallbacks callbacks={callbacks} csrf={csrf} canManageCallbacks={canManageCallbacks} geminiEnabled={geminiEnabled}/>
    <SectionCard title="Mis claves y conexiones">
      {keys.length ? <div className="table-wrap"><table>
        <thead><tr><th>Nombre</th><th>Tipo</th><th>Vence</th><th>Estado</th><th><span className="sr-only">Acciones</span></th></tr></thead>
        <tbody>{keys.map(key => {
          const state = key.revoked_at ? 'revoked' : key.expired ? 'expired' : 'active';
          return <tr key={key.id}><td><strong>{key.label}</strong>{key.kind === 'personal' && <small>••••{key.tail}</small>}</td>
            <td>{key.kind === 'oauth' ? 'OAuth' : 'Clave personal'}</td><td>{date(key.valid_until)}</td>
            <td><Status state={state} labels={{ active: 'Activa', revoked: 'Revocada', expired: 'Vencida' }}/></td><td>
              {state === 'active' && <form method="post" action={'/dashboard/integrations/keys/' + key.id + '/revoke'}><Csrf value={csrf}/><Button variant="outline" size="sm" aria-label={'Revocar ' + key.label}>Revocar</Button></form>}
            </td></tr>;
        })}</tbody>
      </table></div> : <Empty Icon={KeyRound} title="Sin claves ni conexiones"/>}
    </SectionCard>
  </>;
}

