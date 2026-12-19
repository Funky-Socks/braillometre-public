import { put, softDelete, restore, uuid } from './db.js';
import { deviceZone, localParts, zonedToUtc, fmtEpisodeWhen } from './time.js';
import { DURATION_CHIPS, INTENSITY_LABELS } from './constants.js';
import { iconUrl, createSeriesPicker } from './series.js?v=categories-2';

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
const peanutStatus = (number, message) => {
  const status = el('span', 'episode-peanut-status'); status.setAttribute('role', 'status');
  const image = el('img', 'episode-status-peanut'); image.src = new URL(`./peanut/${number}.webp`, import.meta.url).href; image.alt = ''; image.setAttribute('aria-hidden', 'true');
  status.append(image, el('span', '', message)); return status;
};

export function renderHistory(ctx) {
  const section = el('section', 'screen on episode-history');
  section.setAttribute('aria-label', 'Historique');
  section.append(el('h1', 'disp', 'Historique'));
  const types = new Map(ctx.snap.episode_types.map((t) => [t.id, t]));
  for (const episode of liveEpisodes(ctx.snap)) {
    const row = el('button', 'episode-row'); row.type = 'button';
    row.dataset.episodeId = episode.id;
    const type = types.get(episode.type_id);
    row.append(el('b', '', type?.label ?? 'Catégorie retirée'));
    row.append(el('span', '', fmtEpisodeWhen(episode.occurred_at, episode.occurred_tz)));
    if (episode.intensity != null) {
      const intensityMeta = el('span', 'episode-history-intensity');
      const icon = el('img', 'episode-history-peanut'); icon.src = iconUrl(type?.iconSeries, episode.intensity); icon.alt = ''; icon.setAttribute('aria-hidden', 'true');
      intensityMeta.append(icon, el('span', '', `Intensité ${episode.intensity}/5`)); row.append(intensityMeta);
    }
    if (episode.note) row.append(el('span', 'episode-note', episode.note));
    row.addEventListener('click', () => openEpisode(ctx, episode));
    section.append(row);
  }
  if (!liveEpisodes(ctx.snap).length) section.append(el('p', 'empty', 'Aucun épisode pour le moment.'));
  const deleted = ctx.snap.episodes.filter((e) => e.deleted_at && Date.now() - new Date(e.deleted_at).getTime() <= 30 * 86400000).sort((a, b) => b.deleted_at.localeCompare(a.deleted_at));
  if (deleted.length) {
    const details = el('details', 'episode-trash'); details.append(el('summary', 'sect disp', `Corbeille · ${deleted.length}`));
    for (const episode of deleted) {
      const row = el('div', 'episode-trash-row'); row.append(el('span', '', `${types.get(episode.type_id)?.label ?? 'Catégorie retirée'} · ${fmtEpisodeWhen(episode.occurred_at, episode.occurred_tz)}`));
      const button = el('button', 'ghost', 'Restaurer'); button.type = 'button';
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await restore(episode.id); await ctx.reload();
          document.querySelector(`[data-episode-id="${CSS.escape(episode.id)}"]`)?.append(peanutStatus(15, 'Épisode restauré.'));
        } catch { button.disabled = false; ctx.toast('Impossible de restaurer cet épisode.'); }
      });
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
  const feedback = el('div', 'episode-form-feedback'); feedback.setAttribute('role', 'status'); feedback.setAttribute('aria-live', 'polite');
  const feedbackImage = el('img', 'episode-status-peanut'); feedbackImage.alt = ''; feedbackImage.setAttribute('aria-hidden', 'true');
  const feedbackText = el('span'); feedback.append(feedbackImage, feedbackText); form.append(feedback);
  const showFeedback = (sticker, message, kind) => {
    feedback.dataset.kind = kind; feedbackImage.src = new URL(`./peanut/${sticker}.webp`, import.meta.url).href; feedbackImage.style.visibility = 'visible'; feedbackText.textContent = message;
    const rect = feedback.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) feedback.scrollIntoView({ block: 'nearest' });
  };
  const clearFeedback = () => { delete feedback.dataset.kind; feedbackImage.style.visibility = 'hidden'; feedbackText.textContent = ''; };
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
  const picker = createSeriesPicker();
  const categoryError = el('p', 'episode-category-error'); categoryError.setAttribute('role', 'alert'); categoryError.hidden = true;
  const categoryButtons = el('div', 'episode-category-actions'); const createCategorySave = el('button', 'cta', 'Ajouter la catégorie'); createCategorySave.type = 'button';
  const createCategoryCancel = el('button', 'ghost', 'Annuler'); createCategoryCancel.type = 'button';
  categoryButtons.append(createCategoryCancel, createCategorySave); categoryPanel.append(categoryName.wrap, picker.element, categoryError, categoryButtons);
  createCategoryButton.addEventListener('click', () => {
    categoryPanel.hidden = !categoryPanel.hidden;
    if (!categoryPanel.hidden) categoryName.node.focus({ preventScroll: true });
    else createCategoryButton.focus({ preventScroll: true });
  });
  createCategoryCancel.addEventListener('click', () => { categoryName.node.blur(); categoryPanel.hidden = true; categoryName.node.value = ''; picker.reset(); categoryError.hidden = true; createCategoryButton.focus({ preventScroll: true }); });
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
    const item = { id: uuid(), label, emoji: '', color: '', sort_order: Math.max(-1, ...knownTypes.map((type) => type.sort_order)) + 1, archived: false, updated_at: now, ...picker.fields() };
    try {
      await put('episode_types', item);
      knownTypes.push(item);
      const option = el('option', '', item.label); option.value = item.id; catSelect.append(option); catSelect.disabled = false; catSelect.value = item.id; catSelect.dispatchEvent(new Event('change'));
      save.disabled = false;
      emptyCategoryMessage?.remove();
      categoryName.node.blur();
      categoryPanel.hidden = true; categoryName.node.value = '';
      picker.reset();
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
  const iconForSelectedType = (n) => {
    const type = knownTypes.find((item) => item.id === catSelect.value);
    return iconUrl(type?.iconSeries, n);
  };
  INTENSITY_LABELS.forEach((label, index) => {
    const n = index + 1; const button = el('button', 'sc' + (intensity === n ? ' on' : '')); button.type = 'button'; button.title = label; button.setAttribute('aria-label', `${n} sur 5 : ${label}`); button.setAttribute('aria-pressed', String(intensity === n));
    const sticker = el('img', 'episode-peanut'); sticker.src = iconForSelectedType(n); sticker.alt = ''; sticker.setAttribute('aria-hidden', 'true');
    button.append(sticker, el('span', 'episode-intensity-number', String(n)));
    button.addEventListener('click', () => { intensity = n; clearFeedback(); intensityButtons.forEach((b, i) => { b.classList.toggle('on', i + 1 === n); b.setAttribute('aria-pressed', String(i + 1 === n)); }); });
    intensityButtons.push(button); scale.append(button);
  }); form.append(scale);
  catSelect.addEventListener('change', () => intensityButtons.forEach((button, index) => { button.querySelector('img').src = iconForSelectedType(index + 1); }));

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

  const placeField = el('label', 'field'); placeField.append(el('span', '', 'Lieu (facultatif)'));
  const place = el('select', 'inp');
  const noPlace = el('option', '', 'Aucun lieu'); noPlace.value = ''; place.append(noPlace);
  const knownPlaces = [...ctx.snap.places];
  for (const item of knownPlaces) { const option = el('option', '', item.label); option.value = item.id; place.append(option); }
  let legacyPlaceValue = null;
  if (episode && !knownPlaces.some((item) => item.id === episode.place_id) && (episode.place_label || episode.place_id)) {
    legacyPlaceValue = episode.place_id || '__legacy_place__';
    if (!knownPlaces.some((item) => item.id === legacyPlaceValue)) { const option = el('option', '', episode.place_label || 'Lieu retiré'); option.value = legacyPlaceValue; place.append(option); }
  }
  place.value = episode?.place_id || (episode?.place_label ? legacyPlaceValue : ''); placeField.append(place);
  const addPlace = el('button', 'ghost', 'Créer un lieu'); addPlace.type = 'button';
  const placePanel = el('div', 'episode-category-create episode-place-create'); placePanel.hidden = true;
  const placeName = input('text', '', 'Nom du lieu'); placeName.node.maxLength = 40; placeName.node.autocomplete = 'off';
  const placeError = el('p', 'episode-category-error'); placeError.setAttribute('role', 'alert'); placeError.hidden = true;
  const placeActions = el('div', 'episode-category-actions'); const placeSave = el('button', 'cta', 'Ajouter le lieu'); placeSave.type = 'button';
  const placeCancel = el('button', 'ghost', 'Annuler'); placeCancel.type = 'button';
  placeActions.append(placeCancel, placeSave); placePanel.append(placeName.wrap, placeError, placeActions);
  const showPlaceError = (message) => { placeError.textContent = message; placeError.hidden = false; };
  addPlace.addEventListener('click', () => { placePanel.hidden = !placePanel.hidden; if (!placePanel.hidden) placeName.node.focus({ preventScroll: true }); else addPlace.focus({ preventScroll: true }); });
  placeCancel.addEventListener('click', () => { placeName.node.blur(); placePanel.hidden = true; placeName.node.value = ''; placeError.hidden = true; addPlace.focus({ preventScroll: true }); });
  placeName.node.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); placeSave.click(); } });
  let placeSaving = false;
  placeSave.addEventListener('click', async () => {
    if (placeSaving) return;
    const label = placeName.node.value.trim();
    if (!label) { showPlaceError('Écris un nom pour le lieu.'); placeName.node.focus({ preventScroll: true }); return; }
    const normalize = (value) => value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
    if (knownPlaces.some((item) => normalize(item.label) === normalize(label))) { showPlaceError('Ce lieu existe déjà.'); placeName.node.focus({ preventScroll: true }); return; }
    placeSaving = true; placeSave.disabled = placeCancel.disabled = addPlace.disabled = true; save.disabled = true; placeError.hidden = true;
    const item = { id: uuid(), label, updated_at: new Date().toISOString() };
    try {
      await put('places', item); knownPlaces.push(item);
      const option = el('option', '', item.label); option.value = item.id; place.append(option); place.value = item.id;
      placeName.node.blur(); placePanel.hidden = true; placeName.node.value = '';
      try { await ctx.reload(); ctx.toast('Lieu créé.'); }
      catch { ctx.toast('Lieu créé. L’affichage n’a pas pu être actualisé.'); }
    } catch { showPlaceError('Impossible de créer le lieu. Réessaie.'); placeName.node.focus({ preventScroll: true }); }
    finally { placeSaving = false; placeSave.disabled = placeCancel.disabled = addPlace.disabled = false; save.disabled = !catSelect.value; if (placePanel.hidden) addPlace.focus({ preventScroll: true }); }
  });
  details.append(placeField, addPlace, placePanel);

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
      createCategoryCancel.click(); return;
    }
    if (!placePanel.hidden) {
      if (placeSaving) return;
      placeName.node.blur(); placePanel.hidden = true; placeName.node.value = ''; placeError.hidden = true; addPlace.focus({ preventScroll: true }); return;
    }
    if (details.open) { details.open = false; details.querySelector('summary')?.focus({ preventScroll: true }); return; }
    close();
  }
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); }); document.addEventListener('keydown', escape);
  form.addEventListener('submit', async (event) => {
    event.preventDefault(); if (save.disabled) return;
    if (!intensity) { showFeedback(10, 'Choisis une intensité.', 'validation'); return; }
    if (!catSelect.value) { showFeedback(10, 'Choisis une catégorie.', 'validation'); return; }
    if (!date.node.value || !time.node.value) { showFeedback(10, 'Choisis une date et une heure.', 'validation'); return; }
    const [year, month, day] = date.node.value.split('-').map(Number); const [hour, minute] = time.node.value.split(':').map(Number);
    const now = new Date().toISOString(); const selectedPlace = knownPlaces.find((p) => p.id === place.value);
    const record = { ...(episode || {}), id: episode?.id || uuid(), type_id: catSelect.value, trigger_id: trigger.value || null,
      occurred_at: episode && date.node.value === originalDateInput && time.node.value === originalTimeInput ? episode.occurred_at : zonedToUtc(year, month, day, hour, minute, zone), occurred_tz: zone, logged_at: episode?.logged_at || now,
      place_id: selectedPlace?.id || (place.value === legacyPlaceValue ? episode?.place_id ?? null : null),
      place_label: place.value === legacyPlaceValue ? episode?.place_label ?? null : null,
      raw_lat: null, raw_lng: null,
      intensity, duration_minutes: minutes, note: textarea.value.trim() || null, visibility: 'private', deleted_at: null, updated_at: now };
    save.disabled = cancel.disabled = true;
    try {
      await put('episodes', record);
      close();
      try { await ctx.reload(); ctx.toast(editing ? 'Épisode modifié.' : 'Épisode enregistré.'); }
      catch { ctx.toast('Épisode enregistré, mais l’affichage n’a pas pu être actualisé.'); }
    } catch { save.disabled = cancel.disabled = false; showFeedback(12, 'Impossible d’enregistrer. Tes réponses sont encore là.', 'save-error'); }
  });
  form.addEventListener('input', clearFeedback);
  form.addEventListener('change', clearFeedback);
  modal.append(form); document.body.append(modal); title.focus({ preventScroll: true });
  return modal;
}
