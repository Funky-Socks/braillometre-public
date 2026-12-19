import { put, putMany } from './db.js';
import { fmtEpisodeWhen, localParts } from './time.js';

export const FORMAT = 1;
const APP = 'braillometre';
const BACKUP_VERSION = 1;
const KDF_ITERATIONS = 600_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class ImportError extends Error {}

export function buildExport(s, now = new Date()) {
  return { app: APP, format: FORMAT, exported_at: now.toISOString(),
    episode_types: s.episode_types, triggers: s.triggers,
    // Coordinates were part of the historic schema; manual places carry labels only.
    places: s.places.map(({ id, label, updated_at }) => ({ id, label, updated_at })),
    episodes: s.episodes.filter((e) => e.deleted_at === null).map(({ raw_lat, raw_lng, ...episode }) => episode), settings: s.settings };
}

const csvCell = (v) => {
  const t = v == null ? '' : String(v);
  return /[",;\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

export function buildCsv(s) {
  const types = new Map(s.episode_types.map((t) => [t.id, t.label]));
  const triggers = new Map(s.triggers.map((t) => [t.id, t.label]));
  const places = new Map(s.places.map((p) => [p.id, p.label]));
  const head = ['date', 'heure', 'fuseau', 'catégorie', 'intensité', 'durée (min)', 'déclencheur', 'lieu', 'note'];
  const rows = s.episodes.filter((e) => e.deleted_at === null)
    .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at)).map((e) => {
      const p = localParts(e.occurred_at, e.occurred_tz);
      const date = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
      const time = fmtEpisodeWhen(e.occurred_at, e.occurred_tz).split(' · ')[1];
      return [date, time, e.occurred_tz, types.get(e.type_id) ?? '', e.intensity,
        e.duration_minutes ?? '', e.trigger_id ? triggers.get(e.trigger_id) ?? '' : '',
        e.place_id ? places.get(e.place_id) ?? '' : e.place_label ?? '', e.note ?? ''];
    });
  return '\ufeff' + [head, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
}

export function parseImport(raw) {
  let j;
  try { j = JSON.parse(raw); } catch { throw new ImportError("Ce fichier-là se lit pas. C'est-tu le bon ?"); }
  if (!j || j.app !== APP) throw new ImportError("Ce fichier-là vient pas du Braillomètre.");
  if (typeof j.format !== 'number' || j.format > FORMAT || j.format < 1)
    throw new ImportError("Ce fichier-là vient d'une version plus récente de l'app. Mets l'app à jour pis réessaie.");
  for (const k of ['episode_types', 'triggers', 'places', 'episodes']) if (!Array.isArray(j[k])) throw new ImportError('Le fichier est incomplet.');
  for (const key of ['episode_types', 'triggers', 'places', 'episodes']) for (const record of j[key]) {
    if (!record || typeof record.id !== 'string' || !record.id || typeof record.updated_at !== 'string') throw new ImportError('Le fichier contient une entrée incomplète.');
    if (key === 'places' && typeof record.label !== 'string') throw new ImportError('Le fichier contient un lieu incomplet.');
  }
  for (const category of j.episode_types) {
    if (category.iconSeries !== undefined && typeof category.iconSeries !== 'string') throw new ImportError('Le fichier contient une catégorie incomplète.');
  }
  for (const e of j.episodes) if (!e.type_id || !e.occurred_at || !e.occurred_tz || !Number.isInteger(e.intensity) || e.intensity < 1 || e.intensity > 5) throw new ImportError('Le fichier contient un épisode incomplet.');
  if (j.settings != null && (j.settings.id !== 'main' || typeof j.settings.updated_at !== 'string')) throw new ImportError('Les réglages du fichier sont incomplets.');
  return j;
}

export function planMerge(current, incoming) {
  const pick = (cur, inc) => {
    const byId = new Map(cur.map((r) => [r.id, r]));
    return inc.filter((r) => { const c = byId.get(r.id); return !c || (r.updated_at ?? '') > (c.updated_at ?? ''); });
  };
  const episodes = pick(current.episodes, incoming.episodes.map(({ raw_lat, raw_lng, ...e }) => ({ ...e, raw_lat: null, raw_lng: null, visibility: 'private' })));
  const known = new Set(current.episode_types.map((t) => t.id));
  let next = current.episode_types.reduce((m, t) => Math.max(m, t.sort_order + 1), 0);
  const episode_types = pick(current.episode_types, incoming.episode_types)
    .sort((a, b) => a.sort_order - b.sort_order).map((t) => known.has(t.id) ? t : { ...t, sort_order: next++ });
  const triggers = pick(current.triggers, incoming.triggers);
  const places = pick(current.places, incoming.places).map(({ id, label, updated_at }) => ({ id, label, updated_at }));
  const writes = { episodes, episode_types, triggers, places };
  if (!current.settings && incoming.settings) writes.settings = [{ ...incoming.settings, id: 'main' }];
  const groups = [
    [current.episodes, incoming.episodes], [current.episode_types, incoming.episode_types],
    [current.triggers, incoming.triggers], [current.places, incoming.places],
  ];
  const counts = groups.reduce((sum, [cur, inc]) => {
    const byId = new Map(cur.map((r) => [r.id, r]));
    for (const item of inc) {
      const old = byId.get(item.id);
      if (!old) sum.additions++;
      else if ((item.updated_at ?? '') > (old.updated_at ?? '')) sum.updates++;
      else sum.retained++;
    }
    return sum;
  }, { additions: 0, updates: 0, retained: 0 });
  return { writes, counts };
}

const toBase64 = (bytes) => {
  let binary = ''; for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
};
const fromBase64 = (str) => {
  try { return Uint8Array.from(atob(str), (c) => c.charCodeAt(0)); }
  catch { throw new ImportError('La sauvegarde est endommagée.'); }
};
async function deriveKey(passphrase, salt, usages) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: KDF_ITERATIONS }, material,
    { name: 'AES-GCM', length: 256 }, false, usages);
}

export async function encryptBackup(data, passphrase) {
  if (!passphrase || passphrase.length < 10) throw new Error('Choisis une phrase secrète d’au moins 10 caractères.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(data)));
  return { app: APP, backup_version: BACKUP_VERSION, encryption: { kdf: 'PBKDF2', hash: 'SHA-256', iterations: KDF_ITERATIONS,
    cipher: 'AES-GCM', key_bits: 256, salt: toBase64(salt), iv: toBase64(iv) }, data: toBase64(new Uint8Array(ciphertext)) };
}

export async function decodeBackup(raw, passphrase) {
  let envelope;
  try { envelope = JSON.parse(raw); } catch { throw new ImportError("Ce fichier-là se lit pas. C'est-tu le bon ?"); }
  // Historical unencrypted format 1 remains importable.
  if (envelope?.app === APP && envelope.format === FORMAT) return parseImport(raw);
  const p = envelope?.encryption;
  if (envelope?.app !== APP || envelope.backup_version !== BACKUP_VERSION || !p || p.kdf !== 'PBKDF2' || p.hash !== 'SHA-256' || p.iterations !== KDF_ITERATIONS || p.cipher !== 'AES-GCM' || p.key_bits !== 256)
    throw new ImportError('La version ou les paramètres de cette sauvegarde ne sont pas reconnus.');
  const salt = fromBase64(p.salt), iv = fromBase64(p.iv);
  if (salt.length !== 16 || iv.length !== 12 || typeof envelope.data !== 'string') throw new ImportError('La sauvegarde est endommagée.');
  try {
    const key = await deriveKey(passphrase, salt, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, fromBase64(envelope.data));
    return parseImport(decoder.decode(plain));
  } catch (err) {
    if (err instanceof ImportError) throw err;
    throw new ImportError('Phrase secrète incorrecte ou fichier altéré.');
  }
}

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function saveFile(file, name) {
  if (navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: 'Sauvegarde Braillomètre' });
  else download(name, file, file.type);
}

export function renderBackup(ctx) {
  const root = el('section', 'backup-view');
  root.append(el('h2', '', 'Sauvegarde'));
  root.append(el('p', 'backup-reminder', 'Ta sauvegarde reste sur cet appareil jusqu’à ce que tu choisisses où conserver le fichier. La phrase secrète est indispensable pour le récupérer; on ne la garde pas.'));
  const settings = ctx.snap.settings;
  const modified = [settings?.updated_at, ...ctx.snap.episodes.map((e) => e.updated_at), ...ctx.snap.episode_types.map((x) => x.updated_at), ...ctx.snap.triggers.map((x) => x.updated_at), ...ctx.snap.places.map((x) => x.updated_at)].some((date) => date && (!settings?.last_export_at || date > settings.last_export_at));
  const overdue = modified && (!settings?.last_export_at || Date.now() - new Date(settings.last_export_at).getTime() >= 7 * 86400000);
  if (overdue) root.append(el('p', 'backup-alert', 'Ton journal a changé depuis la dernière sauvegarde confirmée, il y a au moins sept jours.'));

  const exportForm = el('form', 'backup-form');
  const pass = el('input'); pass.type = 'password'; pass.minLength = 10; pass.required = true; pass.autocomplete = 'new-password'; pass.placeholder = 'Phrase secrète (10 caractères minimum)'; pass.setAttribute('aria-label', 'Phrase secrète de sauvegarde');
  const exportButton = el('button', 'button-primary', 'Créer une sauvegarde chiffrée'); exportButton.type = 'submit';
  exportForm.append(pass, exportButton); root.append(exportForm);
  exportForm.addEventListener('submit', async (event) => {
    event.preventDefault(); if (!exportForm.reportValidity()) return;
    exportButton.disabled = true;
    try {
      const content = JSON.stringify(await encryptBackup(buildExport(ctx.snap), pass.value), null, 2);
      await saveFile(new File([content], `braillometre-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' }), 'braillometre.json');
      if (confirm('As-tu conservé ce fichier dans Fichiers ou un autre endroit sûr ?')) {
        if (settings) await put('settings', { ...settings, last_export_at: new Date().toISOString() });
        await ctx.reload(); ctx.toast('Sauvegarde confirmée.');
      } else ctx.toast('La feuille de partage ne confirme pas que le fichier a été conservé.');
    } catch (e) { ctx.toast(e.message || 'La sauvegarde a échoué.'); }
    finally { pass.value = ''; exportButton.disabled = false; }
  });
  const csv = el('button', 'button-secondary', 'Exporter en CSV (lisible)'); csv.type = 'button';
  csv.addEventListener('click', () => { download('braillometre-journal.csv', buildCsv(ctx.snap), 'text/csv;charset=utf-8'); ctx.toast('Le CSV est lisible et ne peut pas restaurer tout le journal.'); }); root.append(csv);

  const importTitle = el('h3', '', 'Récupérer une sauvegarde'); root.append(importTitle);
  root.append(el('p', '', 'Sélectionne un fichier JSON Braillomètre. Les anciennes sauvegardes format 1 sont acceptées.'));
  const fileInput = el('input'); fileInput.type = 'file'; fileInput.accept = '.json,application/json'; fileInput.setAttribute('aria-label', 'Fichier de sauvegarde JSON'); root.append(fileInput);
  const importPassword = el('input'); importPassword.type = 'password'; importPassword.autocomplete = 'current-password'; importPassword.placeholder = 'Phrase secrète'; importPassword.setAttribute('aria-label', 'Phrase secrète de la sauvegarde'); root.append(importPassword);
  const preview = el('div', 'backup-preview'); root.append(preview);
  let staged = null;
  fileInput.addEventListener('change', async () => {
    preview.replaceChildren(); staged = null;
    const file = fileInput.files?.[0]; if (!file) return;
    try {
      const raw = await file.text();
      let parsed;
      try { parsed = parseImport(raw); } catch (e) {
        if (!raw.includes('"backup_version"')) throw e;
        parsed = await decodeBackup(raw, importPassword.value);
      }
      staged = { parsed, raw };
      preview.append(el('p', '', 'Fichier reconnu. Appuie sur « Préparer l’import » pour voir le détail avant toute écriture.'));
      const prepare = el('button', 'button-secondary', 'Préparer l’import'); prepare.type = 'button'; preview.append(prepare);
      prepare.addEventListener('click', async () => {
        try {
          const fileData = parsed.format === FORMAT ? parsed : await decodeBackup(raw, importPassword.value);
          const plan = planMerge(ctx.snap, fileData); preview.replaceChildren();
          const counts = plan.counts;
          preview.append(el('p', '', `Ajouts : ${counts.additions}. Mises à jour : ${counts.updates}. Entrées conservées : ${counts.retained}. Les réglages existants sur cet appareil restent en place.`));
          const apply = el('button', 'button-primary', 'Confirmer la récupération'); apply.type = 'button'; preview.append(apply);
          apply.addEventListener('click', async () => {
            if (!confirm('Ajouter et mettre à jour ces entrées sur cet appareil ?')) return;
            apply.disabled = true;
            try { await putMany(plan.writes); await ctx.reload(); ctx.toast('Journal récupéré.'); preview.replaceChildren(); }
            catch (err) { apply.disabled = false; ctx.toast(err.message || 'La récupération a échoué.'); }
          });
        } catch (e) { ctx.toast(e.message || 'Impossible de lire cette sauvegarde.'); }
      });
    } catch (e) { ctx.toast(e.message || 'Impossible de lire cette sauvegarde.'); }
  });
  importPassword.addEventListener('change', () => { if (fileInput.files?.[0]) fileInput.dispatchEvent(new Event('change')); });
  return root;
}
