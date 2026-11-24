'use strict';
// Opções do site ligadas e desligadas pelo proprietário do software no painel /suporte.
//   showLocation → mostra a loja (nome e endereço) nos anúncios, nos cards, no filtro "Loja" e na comparação
//   financeSim   → mostra o simulador de financiamento no anúncio e a parcela estimada na comparação
const { db } = require('./db');

db.exec('CREATE TABLE IF NOT EXISTS system_state (key TEXT PRIMARY KEY, value TEXT)');

const DEFAULTS = { showLocation: true, financeSim: true };
const LABELS = {
  showLocation: 'Mostrar a loja nos anúncios',
  financeSim: 'Simulador de financiamento'
};

let cache = null, cacheAt = 0;
/** Opções em vigor (com cache curto: são lidas em toda página). */
function get() {
  if (cache && Date.now() - cacheAt < 5000) return cache;
  let saved = {};
  try { const r = db.prepare("SELECT value FROM system_state WHERE key='features'").get(); if (r) saved = JSON.parse(r.value); } catch {}
  cache = {};
  for (const k of Object.keys(DEFAULTS)) cache[k] = typeof saved[k] === 'boolean' ? saved[k] : DEFAULTS[k];
  cacheAt = Date.now();
  return cache;
}

/** Grava as opções recebidas (só as conhecidas, só booleanos). */
function save(b) {
  const cur = get(), next = { ...cur };
  for (const k of Object.keys(DEFAULTS)) if (typeof b[k] === 'boolean') next[k] = b[k];
  db.prepare("INSERT INTO system_state(key,value) VALUES('features',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(next));
  cache = null;
  return get();
}

module.exports = { get, save, DEFAULTS, LABELS };
