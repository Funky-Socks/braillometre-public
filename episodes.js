import { put, softDelete, restore, uuid } from './db.js';
import { deviceZone, localParts, zonedToUtc, fmtEpisodeWhen } from './time.js';
import { DURATION_CHIPS, INTENSITY_LABELS } from './constants.js';

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};
const activeTypes = (snap) => snap.episode_types.filter((x) => !x.archived).sort((a, b) => a.sort_order - b.sort_order);
const liveEpisodes = (snap) => snap.episodes.filter((e) => e.deleted_at === null).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
const input = (type, value, label) => {
  const wrap = el('label', 'field');
  wrap.append(el('span', '', label));
  const node = el('input', 'inp'); node.type = type; node.value = value; wrap.append(node);
  return { wrap, node };
};

export function renderHistory(ctx) {
  const section = el('section', 'screen on episode-history');
  section.setAttribute('aria-label', 'Historique');
  section.append(el('h1', 'disp', 'Historique'));
  const types = new Map(ctx.snap.episode_types.map((t) => [t.id, t.label]));
  for (const episode of liveEpisodes(ctx.snap)) {
    const row = el('button', 'episode-row'); row.type = 'button';
    row.append(el('b', '', types.get(episode.type_id) ?? 'Catégorie retirée'));
    row.append(el('span', '', `${fmtEpisodeWhen(episode.occurred_at, episode.occurred_tz)} · Intensité ${episode.intensity}/5`));
    if (episode.note) row.append(el('span', 'episode-note', episode.note));
    row.addEventListener('click', () => openEpisode(ctx, episode));
    section.append(row);
  }
  if (!liveEpisodes(ctx.snap).length) section.append(el('p', 'empty', 'Aucun épisode pour le moment.'));
  const deleted = ctx.snap.episodes.filter((e) => e.deleted_at && Date.now() - new Date(e.deleted_at).getTime() <= 30 * 86400000).sort((a, b) => b.deleted_at.localeCompare(a.deleted_at));
  if (deleted.length) {
    const details = el('details', 'episode-trash'); details.append(el('summary', 'sect disp', `Corbeille · ${deleted.length}`));
    for (const episode of deleted) {
      const row = el('div', 'episode-trash-row'); row.append(el('span', '', `${types.get(episode.type_id) ?? 'Catégorie retirée'} · ${fmtEpisodeWhen(episode.occurred_at, episode.occurred_tz)}`));
      const button = el('button', 'ghost', 'Restaurer'); button.type = 'button';
      button.addEventListener('click', async () => { button.disabled = true; try { await restore(episode.id); await ctx.reload(); ctx.toast('Épisode restauré.'); } catch { button.disabled = false; ctx.toast('Impossible de restaurer cet épisode.'); } });
      row.append(button); details.append(row);
    }
    section.append(details);
  }
  return section;
}

export function openEpisode(ctx, episode) {
  const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const returnFocusSelector = returnFocus?.id ? `#${CSS.escape(returnFocus.id)}`
    : returnFocus?.dataset.episode ? `[data-episode="${CSS.escape(returnFocus.dataset.episode)}"]` : null;
  const editing = Boolean(episode);
  const types = activeTypes(ctx.snap);
  const zone = episode?.occurred_tz || deviceZone();
  const initialDate = episode ? localParts(episode.occurred_at, zone) : localParts(new Date(), zone);
  const modal = el('div', 'sheet on episode-sheet'); modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-labelledby', 'episode-title');
  const form = el('form', 'sheet-in episode-form');
  const title = el('h2', 'disp', editing ? 'Modifier un épisode' : 'Noter un épisode'); title.id = 'episode-title'; title.tabIndex = -1; form.append(title);
  const emptyCategoryMessage = !types.length ? el('p', 'empty episode-category-empty', 'Aucune catégorie active. Tu peux en créer une ici pour continuer.') : null;
  if (emptyCategoryMessage) form.append(emptyCategoryMessage);

  const category = el('label', 'field'); category.append(el('span', '', 'Catégorie'));
  const catSelect = el('select', 'inp');
  for (const type of types) { const option = el('option', '', type.label); option.value = type.id; catSelect.append(option); }
  const selectedType = episode?.type_id || (types.length === 1 ? types[0].id : '');
  if (episode && !types.some((type) => type.id === episode.type_id)) { const old = ctx.snap.episode_types.find((type) => type.id === episode.type_id); const option = el('option', '', old?.label ?? 'Catégorie retirée'); option.value = episode.type_id; catSelect.append(option); }
  catSelect.value = selectedType; catSelect.disabled = !types.length && !episode; category.append(catSelect);
  const createCategoryButton = el('button', 'ghost', 'Créer une catégorie'); createCategoryButton.type = 'button';
  const categoryPanel = el('div', 'episode-category-create'); categoryPanel.hidden = true;
  const categoryName = input('text', '', 'Nom de la catégorie'); categoryName.node.maxLength = 40; categoryName.node.autocomplete = 'off';
  const categoryError = el('p', 'episode-category-error'); categoryError.setAttribute('role', 'alert'); categoryError.hidden = true;
  const categoryButtons = el('div', 'episode-category-actions'); const createCategorySave = el('button', 'cta', 'Ajouter la catégorie'); createCategorySave.type = 'button';
  const createCategoryCancel = el('button', 'ghost', 'Annuler'); createCategoryCancel.type = 'button';
  categoryButtons.append(createCategoryCancel, createCategorySave); categoryPanel.append(categoryName.wrap, categoryError, categoryButtons);
  createCategoryButton.addEventListener('click', () => {
    categoryPanel.hidden = !categoryPanel.hidden;
    if (!categoryPanel.hidden) categoryName.node.focus({ preventScroll: true });
    else createCategoryButton.focus({ preventScroll: true });
  });
  createCategoryCancel.addEventListener('click', () => { categoryName.node.blur(); categoryPanel.hidden = true; categoryName.node.value = ''; categoryError.hidden = true; createCategoryButton.focus({ preventScroll: true }); });
  categoryName.node.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); createCategorySave.click(); } });
  let categorySaving = false;
  const knownTypes = [...ctx.snap.episode_types];
  const showCategoryError = (message) => { categoryError.textContent = message; categoryError.hidden = false; };
  createCategorySave.addEventListener('click', async () => {
    if (categorySaving) return;
    const label = categoryName.node.value.trim();
    if (!label) { showCategoryError('Écris un nom pour la catégorie.'); categoryName.node.focus(); return; }
    const normalized = (value) => value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
    const duplicate = knownTypes.some((type) => normalized(type.label) === normalized(label));
    if (duplicate) { showCategoryError('Cette catégorie existe déjà.'); categoryName.node.focus(); return; }
    categorySaving = true; createCategorySave.disabled = createCategoryCancel.disabled = createCategoryButton.disabled = true; categoryError.hidden = true;
    const now = new Date().toISOString();
    const item = { id: uuid(), label, emoji: '', color: '', sort_order: Math.max(-1, ...knownTypes.map((type) => type.sort_order)) + 1, archived: false, updated_at: now };
    try {
      await put('episode_types', item);
      knownTypes.push(item);
      const option = el('option', '', item.label); option.value = item.id; catSelect.append(option); catSelect.disabled = false; catSelect.value = item.id;
      save.disabled = false;
      emptyCategoryMessage?.remove();
      categoryName.node.blur();
      categoryPanel.hidden = true; categoryName.node.value = '';
      try { await ctx.reload(); ctx.toast('Catégorie créée.'); }
      catch { ctx.toast('Catégorie créée. L’affichage n’a pas pu être actualisé.'); }
    } catch { showCategoryError('Impossible de créer la catégorie. Réessaie.'); categoryName.node.focus({ preventScroll: true }); }
    finally { categorySaving = false; createCategorySave.disabled = createCategoryCancel.disabled = createCategoryButton.disabled = false; if (categoryPanel.hidden) createCategoryButton.focus({ preventScroll: true }); }
  });
  form.append(category, createCategoryButton, categoryPanel);

  form.append(el('div', 'field-label', 'Intensité'));
  const scale = el('div', 'scale'); scale.setAttribute('role', 'group'); scale.setAttribute('aria-label', 'Intensité');
  let intensity = episode?.intensity || 0;
  const intensityButtons = [];
  INTENSITY_LABELS.forEach((label, index) => {
    const n = index + 1; const button = el('button', 'sc' + (intensity === n ? ' on' : ''), String(n)); button.type = 'button'; button.title = label; button.setAttribute('aria-label', `${n} sur 5 : ${label}`); button.setAttribute('aria-pressed', String(intensity === n));
    button.addEventListener('click', () => { intensity = n; intensityButtons.forEach((b, i) => { b.classList.toggle('on', i + 1 === n); b.setAttribute('aria-pressed', String(i + 1 === n)); }); });
    intensityButtons.push(button); scale.append(button);
  }); form.append(scale);

  const date = input('date', `${initialDate.year}-${String(initialDate.month).padStart(2, '0')}-${String(initialDate.day).padStart(2, '0')}`, 'Date');
  const time = input('time', `${String(initialDate.hour).padStart(2, '0')}:${String(initialDate.minute).padStart(2, '0')}`, 'Heure');
  const originalDateInput = date.node.value; const originalTimeInput = time.node.value;
  const dateRow = el('div', 'row2'); dateRow.append(date.wrap, time.wrap); form.append(dateRow);

  const details = el('details', 'episode-details'); details.open = editing;
  details.append(el('summary', '', 'Ajouter des détails facultatifs'));
  details.append(el('div', 'field-label', 'Durée (facultative)'));
  const duration = el('div', 'chips'); duration.setAttribute('role', 'group'); duration.setAttribute('aria-label', 'Durée');
  let minutes = episode?.duration_minutes ?? null;
  const durationButtons = [];
  DURATION_CHIPS.forEach((chip) => {
    const button = el('button', 'chip' + (minutes === chip.minutes ? ' on' : ''), chip.label); button.type = 'button';
    button.addEventListener('click', () => { minutes = minutes === chip.minutes ? null : chip.minutes; durationButtons.forEach((b, i) => b.classList.toggle('on', minutes === DURATION_CHIPS[i].minutes)); }); durationButtons.push(button); duration.append(button);
  }); details.append(duration);

  const triggerLabel = el('label', 'field'); triggerLabel.append(el('span', '', 'Déclencheur (facultatif)'));
  const trigger = el('select', 'inp'); const noTrigger = el('option', '', 'Aucun'); noTrigger.value = ''; trigger.append(noTrigger);
  ctx.snap.triggers.filter((t) => !t.archived).forEach((t) => { const o = el('option', '', t.label); o.value = t.id; trigger.append(o); });
  if (episode?.trigger_id && !ctx.snap.triggers.some((t) => t.id === episode.trigger_id)) { const o = el('option', '', 'Déclencheur retiré'); o.value = episode.trigger_id; trigger.append(o); }
  const addTrigger = el('button', 'ghost', 'Créer un déclencheur'); addTrigger.type = 'button';
  addTrigger.addEventListener('click', async () => { const label = window.prompt('Nom du déclencheur'); if (!label?.trim()) return; const now = new Date().toISOString(); const item = { id: uuid(), label: label.trim(), archived: false, updated_at: now }; try { await put('triggers', item); await ctx.reload(); const o = el('option', '', item.label); o.value = item.id; trigger.append(o); trigger.value = item.id; } catch { ctx.toast('Impossible de créer ce déclencheur.'); } });
  triggerLabel.append(trigger, addTrigger); trigger.value = episode?.trigger_id || ''; details.append(triggerLabel);

  const placeLabel = el('label', 'field'); placeLabel.append(el('span', '', 'Lieu (facultatif)'));
  const place = el('select', 'inp');
  for (const [value, label] of [['', 'Aucun'], ['once', 'Juste cette fois'], ...ctx.snap.places.map((p) => [p.id, p.label])]) { const o = el('option', '', label); o.value = value; place.append(o); }
  if (episode?.place_id && !ctx.snap.places.some((p) => p.id === episode.place_id)) { const o = el('option', '', 'Lieu retiré'); o.value = episode.place_id; place.append(o); }
  place.value = episode?.place_id || (episode?.place_label ? 'once' : ''); placeLabel.append(place);
  const customPlace = input('text', episode?.place_label && episode.place_label !== 'Juste cette fois' ? episode.place_label : '', 'Précision sur le lieu (facultatif)');
  customPlace.wrap.hidden = place.value !== 'once';
  place.addEventListener('change', () => { customPlace.wrap.hidden = place.value !== 'once'; }); placeLabel.append(customPlace.wrap);
  const addPlace = el('button', 'ghost', 'Créer un lieu avec ma position'); addPlace.type = 'button';
  addPlace.addEventListener('click', () => {
    if (!navigator.geolocation) { ctx.toast('La géolocalisation est indisponible.'); return; }
    const label = window.prompt('Nom du lieu'); if (!label?.trim()) return;
    addPlace.disabled = true;
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const now = new Date().toISOString(); const item = { id: uuid(), label: label.trim(), lat: coords.latitude, lng: coords.longitude, radius_m: 150, tz: deviceZone(), shareable: false, updated_at: now };
      try { await put('places', item); await ctx.reload(); const o = el('option', '', item.label); o.value = item.id; place.append(o); place.value = item.id; } catch { ctx.toast('Impossible de créer ce lieu.'); }
      finally { addPlace.disabled = false; }
    }, () => { addPlace.disabled = false; ctx.toast('Position refusée ou indisponible. Tu peux continuer sans lieu.'); }, { enableHighAccuracy: false, timeout: 10000 });
  }); placeLabel.append(addPlace); details.append(placeLabel);

  const note = el('label', 'field'); note.append(el('span', '', 'Note (facultative)'));
  const textarea = el('textarea', 'inp'); textarea.rows = 3; textarea.maxLength = 4000; textarea.value = episode?.note ?? ''; note.append(textarea); details.append(note);
  form.append(details);
  const actions = el('div', 'episode-actions'); const cancel = el('button', 'ghost', 'Annuler'); cancel.type = 'button'; cancel.addEventListener('click', close);
  const save = el('button', 'cta', 'Enregistrer'); save.type = 'submit'; save.disabled = !catSelect.value;
  catSelect.addEventListener('change', () => { save.disabled = !catSelect.value; });
  actions.append(cancel, save); form.append(actions);
  if (editing) {
    const deleteRow = el('div', 'episode-delete-row'); const del = el('button', 'ghost danger', 'Supprimer'); del.type = 'button';
    del.addEventListener('click', async () => { if (!window.confirm('Mettre cet épisode à la corbeille ? Tu pourras le restaurer pendant 30 jours.')) return; del.disabled = true; try { await softDelete(episode.id); close(); await ctx.reload(); ctx.toast('Épisode déplacé dans la corbeille.'); } catch { del.disabled = false; ctx.toast('Impossible de supprimer cet épisode.'); } });
    deleteRow.append(del); form.append(deleteRow);
  }
  function close() {
    modal.remove(); document.removeEventListener('keydown', escape);
    const target = returnFocus?.isConnected ? returnFocus : (returnFocusSelector ? document.querySelector(returnFocusSelector) : null);
    target?.focus({ preventScroll: true });
  }
  function escape(event) {
    if (event.key !== 'Escape') return;
    if (!categoryPanel.hidden) {
      if (categorySaving) return;
      categoryName.node.blur(); categoryPanel.hidden = true; categoryName.node.value = ''; categoryError.hidden = true; createCategoryButton.focus({ preventScroll: true }); return;
    }
    if (details.open) { details.open = false; details.querySelector('summary')?.focus({ preventScroll: true }); return; }
    close();
  }
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); }); document.addEventListener('keydown', escape);
  form.addEventListener('submit', async (event) => {
    event.preventDefault(); if (save.disabled) return;
    if (!intensity) { ctx.toast('Choisis une intensité.'); scale.scrollIntoView({ block: 'center' }); return; }
    if (!catSelect.value) { ctx.toast('Choisis une catégorie.'); return; }
    if (!date.node.value || !time.node.value) { ctx.toast('Choisis une date et une heure.'); return; }
    const [year, month, day] = date.node.value.split('-').map(Number); const [hour, minute] = time.node.value.split(':').map(Number);
    const now = new Date().toISOString(); const selectedPlace = ctx.snap.places.find((p) => p.id === place.value);
    const record = { ...(episode || {}), id: episode?.id || uuid(), type_id: catSelect.value, trigger_id: trigger.value || null,
      occurred_at: episode && date.node.value === originalDateInput && time.node.value === originalTimeInput ? episode.occurred_at : zonedToUtc(year, month, day, hour, minute, zone), occurred_tz: zone, logged_at: episode?.logged_at || now,
      place_id: selectedPlace?.id || null,
      place_label: place.value === 'once' ? (customPlace.node.value.trim() || 'Juste cette fois') : null,
      raw_lat: selectedPlace ? null : ((place.value === (episode?.place_id || '') || (place.value === 'once' && Boolean(episode?.place_label))) ? episode?.raw_lat ?? null : null),
      raw_lng: selectedPlace ? null : ((place.value === (episode?.place_id || '') || (place.value === 'once' && Boolean(episode?.place_label))) ? episode?.raw_lng ?? null : null),
      intensity, duration_minutes: minutes, note: textarea.value.trim() || null, visibility: 'private', deleted_at: null, updated_at: now };
    save.disabled = cancel.disabled = true;
    try {
      await put('episodes', record);
      close();
      try { await ctx.reload(); ctx.toast(editing ? 'Épisode modifié.' : 'Épisode enregistré.'); }
      catch { ctx.toast('Épisode enregistré, mais l’affichage n’a pas pu être actualisé.'); }
    } catch { save.disabled = cancel.disabled = false; ctx.toast('Impossible d’enregistrer. Tes réponses sont encore là.'); }
  });
  modal.append(form); document.body.append(modal); title.focus({ preventScroll: true });
  return modal;
}
