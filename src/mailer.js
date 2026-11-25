'use strict';
// Envio de e-mail pela API HTTP do Resend (o Railway bloqueia SMTP nos planos Hobby/Trial).
// Variáveis: RESEND_API_KEY e MAIL_FROM (ex.: "SuperSport Veículos <nao-responda@supersportveiculos.com.br>").
const KEY = process.env.RESEND_API_KEY || '';
const FROM = process.env.MAIL_FROM || '';

const enabled = () => !!(KEY && FROM);

async function send({ to, subject, html, text }) {
  if (!enabled()) throw new Error('Envio de e-mail não configurado (RESEND_API_KEY / MAIL_FROM)');
  const r = await fetch(process.env.RESEND_API_URL || 'https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject, html, text }),
    signal: AbortSignal.timeout(15000)
  });
  if (!r.ok) throw new Error(`Resend respondeu ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

module.exports = { enabled, send };
