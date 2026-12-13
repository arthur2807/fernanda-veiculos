'use strict';
// Redefinição de senha por e-mail para o painel da loja (/painel) e o painel de suporte (/suporte).
const crypto = require('node:crypto');
const { db, getSettings } = require('./db');
const auth = require('./auth');
const mailer = require('./mailer');
const stats = require('./analytics');
const { esc } = require('./views');

const STORE = require('./brand').name;
const TTL_MIN = 30;           // validade do link
const COOLDOWN_MS = 2 * 60e3; // no máximo um e-mail a cada 2 minutos por acesso
const PANEL_PATH = { painel: '/painel', suporte: '/suporte' };

db.exec(`CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  panel TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS password_resets_account ON password_resets(account);`);
setInterval(() => { try { db.prepare('DELETE FROM password_resets WHERE expires_at < ?').run(Date.now() - 86400e3); } catch {} }, 3600e3).unref();

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const validEmail = (e) => EMAIL_RE.test(String(e || '').trim()) && String(e).length <= 120;

/** Acha o acesso pelo usuário ou e-mail digitado. Devolve {account, email, name, username} ou null. */
function findAccount(panel, ident) {
  const id = String(ident || '').trim().toLowerCase();
  if (!id) return null;
  if (panel === 'suporte') {
    if (auth.VENDOR_EMAIL && (id === auth.VENDOR_USERNAME || id === auth.VENDOR_EMAIL)) return { account: 'vendor', email: auth.VENDOR_EMAIL, name: 'Suporte', username: auth.VENDOR_USERNAME };
    return null;
  }
  if (id === auth.ADMIN_USERNAME || (auth.ADMIN_EMAIL && id === auth.ADMIN_EMAIL)) {
    return auth.ADMIN_EMAIL ? { account: 'admin', email: auth.ADMIN_EMAIL, name: 'Administrador', username: auth.ADMIN_USERNAME } : null;
  }
  const u = db.prepare("SELECT id, name, username, email FROM users WHERE active=1 AND email!='' AND (username=? OR lower(email)=?)").get(id, id);
  return u ? { account: 'u:' + u.id, email: u.email, name: u.name, username: u.username } : null;
}

function baseUrl(req) {
  const s = getSettings().site_url;
  return (s || `https://${req.headers.host}`).replace(/\/$/, '');
}

/** Pede o link. Nunca diz se o acesso existe (resposta sempre igual para quem pediu). */
async function request(req, panel, ident) {
  const acc = findAccount(panel, ident);
  if (!acc) return;
  const recent = db.prepare('SELECT 1 FROM password_resets WHERE account=? AND created_at > ?').get(acc.account, Date.now() - COOLDOWN_MS);
  if (recent) return;
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO password_resets(id, account, panel, expires_at, created_at) VALUES(?,?,?,?,?)').run(sha(token), acc.account, panel, Date.now() + TTL_MIN * 60e3, Date.now());
  const link = `${baseUrl(req)}${PANEL_PATH[panel]}?redefinir=${token}`;
  const where = panel === 'suporte' ? 'painel de suporte' : 'painel da loja';
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#1d2433">
<h2 style="margin:0 0 12px">${esc(STORE)}</h2>
<p>Olá, ${esc(acc.name)}.</p>
<p>Recebemos um pedido para redefinir a senha do ${where} (usuário <b>${esc(acc.username)}</b>).</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#c8102e;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Criar nova senha</a></p>
<p style="font-size:13px;color:#5b6880">O link vale por ${TTL_MIN} minutos e só pode ser usado uma vez. Se não foi você que pediu, ignore este e-mail: sua senha continua a mesma.</p>
</div>`;
  const text = `Olá, ${acc.name}.\n\nRecebemos um pedido para redefinir a senha do ${where} (usuário ${acc.username}).\n\nCrie a nova senha neste link (vale ${TTL_MIN} minutos):\n${link}\n\nSe não foi você que pediu, ignore este e-mail.`;
  try {
    await mailer.send({ to: acc.email, subject: `Redefinir senha — ${STORE}`, html, text });
    stats.audit(acc.username, 'senha_link_enviado');
  } catch (e) {
    console.error('[e-mail] falha ao enviar redefinição de senha:', e.message);
  }
}

function lookup(panel, token) {
  if (!token || String(token).length > 100) return null;
  const r = db.prepare('SELECT * FROM password_resets WHERE id=?').get(sha(token));
  return r && r.panel === panel && !r.used && r.expires_at > Date.now() ? r : null;
}
/** O link ainda vale? */
const valid = (panel, token) => !!lookup(panel, token);

/** Grava a nova senha. Devolve {ok} ou {error}. */
function confirm(panel, token, password) {
  const r = lookup(panel, token);
  if (!r) return { error: 'Este link expirou ou já foi usado. Peça um novo em "Esqueci minha senha".' };
  const pw = String(password || '').trim();
  if (pw.length < 8) return { error: 'A senha precisa ter pelo menos 8 caracteres.' };
  let username;
  if (r.account === 'admin') { auth.setAdminPassword(pw); username = auth.ADMIN_USERNAME; }
  else if (r.account === 'vendor') { auth.setVendorPassword(pw); username = auth.VENDOR_USERNAME; }
  else {
    const uid = +r.account.slice(2);
    const u = db.prepare('SELECT username, active FROM users WHERE id=?').get(uid);
    if (!u || !u.active) return { error: 'Este acesso foi desativado. Fale com o gerente da loja.' };
    db.prepare('UPDATE users SET pass_hash=?, must_change=0 WHERE id=?').run(auth.hashPassword(pw), uid);
    auth.revokeUser(uid);
    username = u.username;
  }
  db.prepare('UPDATE password_resets SET used=1 WHERE account=?').run(r.account);
  stats.audit(username, 'senha_redefinida');
  return { ok: true, username };
}

module.exports = { request, valid, confirm, validEmail, enabled: mailer.enabled };
