import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { all, audit, one, transaction } from '../db.js';
import { config } from '../config.js';
import { lockAdmin, requireAdmin, requireOwner } from '../auth/access.js';
import { HttpError, redirect, requireInput, string } from '../http.js';
import { geminiRedirectId, validRedirectUri } from './redirect-policy.js';

export const oauthCallbacks = Router();

export async function allowedCallback(value, connection, lock = false) {
  if (!validRedirectUri(value)) return false;
  if (config.callbacks.includes(value)) return true;
  const row = await one('SELECT redirect_uri FROM oauth_redirects WHERE redirect_uri = ?' +
    (lock ? ' FOR UPDATE' : ''), [value], connection);
  return row?.redirect_uri === value;
}

export async function geminiEnabled(connection, lock = false) {
  const row = await one("SELECT enabled FROM oauth_provider_policies WHERE provider = 'gemini'" +
    (lock ? ' FOR UPDATE' : ''), [], connection);
  return Number(row?.enabled) === 1;
}

export async function allowedClientCallback(client, value, connection, lock = false) {
  let registered;
  try {
    const list = client.redirect_uris_json;
    registered = list == null ? [client.redirect_uri] : (typeof list === 'string' ? JSON.parse(list) : list);
  } catch { return false; }
  if (!Array.isArray(registered) || !registered.includes(value)) return false;
  if (client.registration_policy === 'gemini') {
    return Boolean(geminiRedirectId(value) && await geminiEnabled(connection, lock));
  }
  return allowedCallback(value, connection, lock);
}

export async function listCallbacks() {
  const managed = await all('SELECT id, label, redirect_uri FROM oauth_redirects ORDER BY created_at DESC, id');
  return [
    ...config.callbacks.map(redirect_uri => ({ redirect_uri, label: 'Configuración del servidor', managed: false })),
    ...managed.filter(row => !config.callbacks.includes(row.redirect_uri)).map(row => ({ ...row, managed: true })),
  ];
}

async function lockOwner(user, connection) {
  const current = await lockAdmin(user, connection);
  if (current.base_role !== 'owner') throw new HttpError(403, 'Solo el propietario puede cambiar los destinos OAuth.');
}

oauthCallbacks.post('/integrations/providers/gemini', requireAdmin, requireOwner, async (req, res) => {
  requireInput(['enable', 'disable'].includes(req.body.decision), 'Selecciona una acción válida.');
  const enabled = req.body.decision === 'enable';
  await transaction(async connection => {
    await lockOwner(req.user, connection);
    const wasEnabled = await geminiEnabled(connection, true);
    if (wasEnabled === enabled) return;
    await all("UPDATE oauth_provider_policies SET enabled = ? WHERE provider = 'gemini'", [enabled], connection);
    if (!enabled) {
      await all(`UPDATE mcp_keys m JOIN oauth_clients c ON c.id = m.client_id
        SET m.revoked_at = UTC_TIMESTAMP() WHERE c.registration_policy = 'gemini'
        AND m.kind = 'oauth' AND m.revoked_at IS NULL`, [], connection);
      await all(`DELETE oc FROM oauth_codes oc JOIN oauth_clients c ON c.id = oc.client_id
        WHERE c.registration_policy = 'gemini'`, [], connection);
    }
    await audit(req.user.id, enabled ? 'mcp.gemini_enabled' : 'mcp.gemini_disabled', 'gemini', connection);
  });
  redirect(res, '/dashboard/integrations');
});

oauthCallbacks.post('/integrations/callbacks', requireAdmin, requireOwner, async (req, res) => {
  const label = string(req.body.label);
  const callback = string(req.body.redirect_uri);
  requireInput(label.length >= 2 && label.length <= 100, 'Escribe un nombre de 2 a 100 caracteres.');
  requireInput(validRedirectUri(callback), 'Usa una URL HTTPS exacta o una URL HTTP loopback con puerto explícito (1024–65535).');
  await transaction(async connection => {
    await lockOwner(req.user, connection);
    if (await allowedCallback(callback, connection, true)) throw new HttpError(409, 'Este destino OAuth ya está autorizado.');
    const id = randomUUID();
    await all('INSERT INTO oauth_redirects (id, label, redirect_uri) VALUES (?, ?, ?)', [id, label, callback], connection);
    await audit(req.user.id, 'mcp.callback_added', id, connection);
  });
  redirect(res, '/dashboard/integrations');
});

oauthCallbacks.post('/integrations/callbacks/:id/remove', requireAdmin, requireOwner, async (req, res) => {
  await transaction(async connection => {
    await lockOwner(req.user, connection);
    const row = await one('SELECT id, redirect_uri FROM oauth_redirects WHERE id = ? FOR UPDATE', [req.params.id], connection);
    if (!row) throw new HttpError(404, 'No se encontró el destino OAuth.');
    if (config.callbacks.includes(row.redirect_uri)) throw new HttpError(409, 'Retira primero el destino de la configuración del servidor.');
    // Revoke only credentials issued for the removed callback, not other providers or personal keys.
    await all(`UPDATE mcp_keys m JOIN oauth_clients c ON c.id = m.client_id
      SET m.revoked_at = UTC_TIMESTAMP()
      WHERE COALESCE(m.oauth_redirect_uri, c.redirect_uri) = ? AND c.registration_policy = 'manual' AND m.kind = 'oauth' AND m.revoked_at IS NULL`, [row.redirect_uri], connection);
    await all("DELETE oc FROM oauth_codes oc JOIN oauth_clients c ON c.id = oc.client_id WHERE oc.redirect_uri = ? AND c.registration_policy = 'manual'", [row.redirect_uri], connection);
    await all('DELETE FROM oauth_redirects WHERE id = ?', [row.id], connection);
    await audit(req.user.id, 'mcp.callback_removed', row.id, connection);
  });
  redirect(res, '/dashboard/integrations');
});
