import express, { Router } from 'express';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';
import { all, audit, one, transaction } from '../db.js';
import { lockAdmin, privileged } from '../auth/access.js';
import { digest, pkceDigest, secret } from '../auth/crypto.js';
import { HttpError, redirect, string, uuid } from '../http.js';
import { scope } from './credentials.js';
import { allowedCallback, allowedClientCallback, geminiEnabled } from './callbacks.js';
import { geminiRedirectId, isLoopbackRedirect, validGeminiRegistration } from './redirect-policy.js';

export const oauthApi = Router();
export const oauthWeb = Router();
const grantTypes = ['authorization_code', 'refresh_token'];
const tokenSeconds = 8 * 60 * 60;
const oauthLimit = rateLimit({ windowMs: 60 * 1000, limit: 40, standardHeaders: 'draft-8', legacyHeaders: false });
const codeIsValid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const resourceMatches = value => value === undefined || value === config.resource;
// State is opaque client data (RFC 6749), not a token issued by Awasa.
// Gemini can send over 1 KiB. Bound its URL-encoded size to keep the login
// continuation and response Location header within practical proxy limits.
const maxStateLength = 4096;
const validState = value => typeof value === 'string' && value.length > 0 &&
  value.length <= maxStateLength && !/[\u0000-\u001f\u007f]/.test(value) &&
  new URLSearchParams({ state: value }).toString().length <= maxStateLength + 'state='.length;

function protectedResource(req, res) {
  res.json({ resource: config.resource, authorization_servers: [config.origin], bearer_methods_supported: ['header'], scopes_supported: [scope] });
}
oauthApi.get('/.well-known/oauth-protected-resource/mcp', protectedResource);
oauthApi.get('/.well-known/oauth-protected-resource', protectedResource);
oauthApi.get('/.well-known/oauth-authorization-server', (req, res) => {
  res.json({
    issuer: config.origin, authorization_response_iss_parameter_supported: true,
    authorization_endpoint: config.origin + '/oauth/authorize',
    token_endpoint: config.origin + '/oauth/token',
    registration_endpoint: config.origin + '/oauth/register',
    response_types_supported: ['code'], grant_types_supported: grantTypes,
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post'], code_challenge_methods_supported: ['S256'],
    scopes_supported: [scope],
  });
});

function bad(res, error, error_description) {
  return res.status(400).json({ error, ...(error_description && { error_description }) });
}

oauthApi.post('/oauth/register', oauthLimit, express.json({ limit: '12kb' }), async (req, res) => {
  const body = req.body || {};
  const uris = body.redirect_uris;
  const authMethod = body.token_endpoint_auth_method ?? 'none';
  if (!['none', 'client_secret_post'].includes(authMethod) ||
      (body.grant_types !== undefined && (!Array.isArray(body.grant_types) || !body.grant_types.every(type => grantTypes.includes(type)))) ||
      (body.response_types !== undefined && (!Array.isArray(body.response_types) || body.response_types.join(',') !== 'code'))) {
    return bad(res, 'invalid_client_metadata');
  }
  if (!Array.isArray(uris) || !uris.length || uris.length > 6) {
    return bad(res, 'invalid_redirect_uri', 'Se requiere una lista de hasta seis destinos de retorno.');
  }
  const callback = uris[0];
  const gemini = validGeminiRegistration(uris);
  const confidential = authMethod === 'client_secret_post';
  const result = await transaction(async connection => {
    // An exact manual destination continues working, independently of the
    // Google policy. Multi-URI automatic registration is restricted to Gemini.
    const automatic = gemini && await geminiEnabled(connection, true);
    if (!automatic && (uris.length !== 1 || !await allowedCallback(callback, connection, true))) return null;
    const id = randomUUID();
    const name = automatic ? 'Gemini' : string(body.client_name).slice(0, 100) || 'Cliente MCP';
    if (!automatic && !confidential) {
      // Keep stable IDs for existing public clients such as ChatGPT and Claude.
      await all('INSERT INTO oauth_clients (id, name, redirect_uri) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE id = id', [id, name, callback], connection);
      return { client: await one('SELECT id, name FROM oauth_clients WHERE redirect_uri = ?', [callback], connection) };
    }
    const clientSecret = confidential ? secret() : null;
    await all(`INSERT INTO oauth_clients
      (id, name, redirect_uri, redirect_uris_json, registration_policy, client_secret_hash)
      VALUES (?, ?, NULL, ?, ?, ?)`, [id, name, JSON.stringify(uris), automatic ? 'gemini' : 'manual',
      clientSecret ? digest(clientSecret) : null], connection);
    return { client: { id, name }, clientSecret };
  });
  if (!result) return bad(res, 'invalid_redirect_uri', 'Autoriza un destino exacto o habilita Gemini desde el portal.');
  const { client, clientSecret } = result;
  res.status(201).json({
    client_id: client.id, client_name: client.name, redirect_uris: uris, scope,
    token_endpoint_auth_method: authMethod, grant_types: grantTypes, response_types: ['code'],
    ...(clientSecret && { client_secret: clientSecret, client_secret_expires_at: 0 }),
  });
});

function oauthRedirect(res, params, values, post = false) {
  const url = new URL(params.redirect_uri);
  for (const [key, value] of Object.entries({ ...values, iss: config.origin, state: params.state })) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  if (post && geminiRedirectId(params.redirect_uri)) {
    // Chromium evaluates form-action against the whole form submission's
    // redirect chain. Google's relay redirects to a second origin. Complete
    // the form POST with a new document, then navigate normally; no CSP
    // relaxation or extra redirect destinations are needed.
    const href = url.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;')
      .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    return res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    }).type('html').send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Volviendo a Gemini</title><meta http-equiv="refresh" content="0;url=${href}"></head><body><main><h1>Volviendo a Gemini</h1><p>Si la ventana no continúa automáticamente, <a href="${href}" rel="noreferrer">volver a Gemini</a>.</p></main></body></html>`);
  }
  return redirect(res, url.href);
}

async function authorization(req, res, params, post = false) {
  const client = uuid(params.client_id) && await one('SELECT * FROM oauth_clients WHERE id = ?', [params.client_id]);
  if (!client || !await allowedClientCallback(client, params.redirect_uri)) {
    throw new HttpError(400, 'La aplicación solicitante o su URL de retorno no están autorizadas.');
  }
  if (!validState(params.state)) throw new HttpError(400, 'La solicitud OAuth requiere un estado válido (hasta 4 KiB codificados). Inicia la conexión nuevamente desde tu asistente.');
  if (params.response_type !== 'code') return oauthRedirect(res, params, { error: 'unsupported_response_type' }, post);
  if (!resourceMatches(params.resource) || params.code_challenge_method !== 'S256' || !codeIsValid(params.code_challenge)) {
    return oauthRedirect(res, params, { error: 'invalid_request' }, post);
  }
  if (params.scope !== undefined && params.scope !== scope && params.scope !== '') {
    return oauthRedirect(res, params, { error: 'invalid_scope' }, post);
  }
  if (!req.user) return redirect(res, '/login?next=' + encodeURIComponent('/oauth/authorize?' + new URLSearchParams(params).toString()));
  if (!privileged(req.user) || (post && req.body.decision !== 'allow')) return oauthRedirect(res, params, { error: 'access_denied' }, post);
  if (!post) {
    // Gemini's form submits only to Awasa and completes with the bridge
    // document, so keep the original self-only form-action directive.
    if (!geminiRedirectId(params.redirect_uri)) {
      const csp = res.get('Content-Security-Policy');
      res.set('Content-Security-Policy', csp.replace("form-action 'self'", "form-action 'self' " + new URL(params.redirect_uri).origin));
    }
    return res.render('oauth-consent', { title: 'Autorizar conexión', params, client, callbackHost: new URL(params.redirect_uri).host, localCallback: isLoopbackRedirect(params.redirect_uri) });
  }
  const code = secret();
  await transaction(async connection => {
    await lockAdmin(req.user, connection);
    if (!await allowedClientCallback(client, params.redirect_uri, connection, true)) throw new HttpError(400, 'La URL de retorno ya no está autorizada.');
    await all('INSERT INTO oauth_codes (token_hash, user_id, client_id, redirect_uri, challenge, expires_at) VALUES (?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 MINUTE))',
      [digest(code), req.user.id, client.id, params.redirect_uri, params.code_challenge], connection);
  });
  oauthRedirect(res, params, { code }, post);
}

const authKeys = ['client_id', 'redirect_uri', 'state', 'response_type', 'resource', 'code_challenge_method', 'code_challenge', 'scope'];
const authParams = values => Object.fromEntries(authKeys.filter(key => typeof values[key] === 'string').map(key => [key, values[key]]));
oauthWeb.get('/oauth/authorize', (req, res) => authorization(req, res, authParams(req.query)));
oauthWeb.post('/oauth/authorize', (req, res) => authorization(req, res, authParams(req.body), true));

oauthApi.post('/oauth/token', oauthLimit, express.urlencoded({ extended: false, limit: '12kb' }), async (req, res) => {
  const body = req.body || {};
  if (!grantTypes.includes(body.grant_type)) return bad(res, 'unsupported_grant_type');
  if (!uuid(body.client_id)) return bad(res, 'invalid_client');
  if (!resourceMatches(body.resource)) return bad(res, 'invalid_target');
  const client = await one('SELECT * FROM oauth_clients WHERE id = ?', [body.client_id]);
  if (!client || !validClientSecret(client, body.client_secret)) return bad(res, 'invalid_client');

  const accessToken = 'sbg_at_' + secret();
  const refreshToken = 'sbg_rt_' + secret();
  const issued = await transaction(connection => body.grant_type === 'authorization_code' ?
    exchangeCode(body, client, accessToken, refreshToken, connection) :
    rotateToken(body, client, accessToken, refreshToken, connection));
  if (!issued) return bad(res, 'invalid_grant');
  res.json({ access_token: accessToken, token_type: 'Bearer', expires_in: tokenSeconds, refresh_token: refreshToken, scope });
});

function validClientSecret(client, supplied) {
  if (!client.client_secret_hash) return supplied === undefined || supplied === '';
  return /^[a-f0-9]{64}$/.test(client.client_secret_hash) && typeof supplied === 'string' && /^[A-Za-z0-9_-]{43}$/.test(supplied) &&
    timingSafeEqual(Buffer.from(digest(supplied)), Buffer.from(client.client_secret_hash));
}

async function exchangeCode(body, client, access, refresh, connection) {
  if (!codeIsValid(body.code) || typeof body.code_verifier !== 'string' ||
      !/^[A-Za-z0-9_.~-]{43,128}$/.test(body.code_verifier) || typeof body.redirect_uri !== 'string') return false;
  const tokenHash = digest(body.code);
  const candidate = await one('SELECT user_id FROM oauth_codes WHERE token_hash = ? AND client_id = ?', [tokenHash, client.id], connection);
  if (!candidate || !await activeAdmin(candidate.user_id, connection) || !await allowedClientCallback(client, body.redirect_uri, connection, true)) return false;
  const row = await one('SELECT * FROM oauth_codes WHERE token_hash = ? AND client_id = ? AND expires_at > UTC_TIMESTAMP() FOR UPDATE', [tokenHash, client.id], connection);
  if (!row || row.redirect_uri !== body.redirect_uri || row.challenge !== pkceDigest(body.code_verifier)) return false;
  const id = randomUUID();
  await all('DELETE FROM oauth_codes WHERE token_hash = ?', [tokenHash], connection);
  await all(`INSERT INTO mcp_keys (id, user_id, label, tail, token_hash, kind, expires_at, client_id, refresh_hash, refresh_expires_at, oauth_redirect_uri)
    VALUES (?, ?, ?, ?, ?, 'oauth', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 8 HOUR), ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 30 DAY), ?)`,
  [id, row.user_id, client.name, access.slice(-6), digest(access), client.id, digest(refresh), body.redirect_uri], connection);
  await audit(row.user_id, 'mcp.oauth_connected', id, connection);
  return true;
}

async function rotateToken(body, client, access, refresh, connection) {
  if (typeof body.refresh_token !== 'string' || !/^sbg_rt_[A-Za-z0-9_-]{43}$/.test(body.refresh_token) ||
      (body.scope !== undefined && body.scope !== scope)) return false;
  const refreshHash = digest(body.refresh_token);
  const row = await one('SELECT user_id, oauth_redirect_uri FROM mcp_keys WHERE refresh_hash = ? AND client_id = ?', [refreshHash, client.id], connection);
  if (!row || !await activeAdmin(row.user_id, connection) || !await allowedClientCallback(client, row.oauth_redirect_uri ?? client.redirect_uri, connection, true)) return false;
  const changed = await all(`UPDATE mcp_keys SET token_hash = ?, tail = ?, expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 8 HOUR), refresh_hash = ?
    WHERE refresh_hash = ? AND client_id = ? AND revoked_at IS NULL AND refresh_expires_at > UTC_TIMESTAMP()`,
  [digest(access), access.slice(-6), digest(refresh), refreshHash, client.id], connection);
  return changed.affectedRows === 1;
}

async function activeAdmin(id, connection) {
  return privileged(await one('SELECT base_role, status FROM users WHERE id = ? FOR UPDATE', [id], connection));
}

