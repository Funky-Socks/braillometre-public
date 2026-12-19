// Insert each original Peanut sticker at the level that matches its expression.
export const series = [
  { id: 'worried', label: 'Inquiétude', sticker: 10, level: 3 },
  { id: 'angry', label: 'Colère', sticker: 11, level: 3 },
  { id: 'dizzy', label: 'Étourdissement', sticker: 12, level: 4 },
  { id: 'tired', label: 'Fatigue', sticker: 13, level: 3 },
  { id: 'forced', label: 'Sourire forcé', sticker: 16, level: 3 },
  { id: 'happy', label: 'Joie', sticker: 2, level: 4 },
  { id: 'laughing', label: 'Larmes de joie', sticker: 14, level: 3 },
  { id: 'calm', label: 'Sérénité', sticker: 3, level: 3 },
  { id: 'relieved', label: 'Soulagement', sticker: 15, level: 2 },
  { id: 'hug', label: 'Câlin', sticker: 4, level: 2 },
  { id: 'neutral', label: 'Neutre', sticker: 1, level: 2 },
];

export function iconUrl(id, intensity) {
  const n = Number.isInteger(intensity) && intensity >= 1 && intensity <= 5 ? intensity : 1;
  const choice = series.find(item => item.id === id);
  if (!choice) return `./peanut/${4 + n}.webp`;
  if (n === choice.level) return `./peanut/${choice.sticker}.webp`;
  const column = n < choice.level ? n - 1 : n - 2;
  return `./peanut/series/${choice.sticker}-${column}.webp`;
}

// One independent picker per category form, including the inline episode form.
export function createSeriesPicker(initialId) {
  const options = [{ id: '', label: 'Pleurs (par défaut)' }, ...series];
  const element = document.createElement('fieldset');
  element.className = 'category-series';
  element.innerHTML = `<legend>Série d’icônes</legend>
    <button type="button" class="series-choice series-toggle" aria-expanded="false"></button>
    <div class="series-list" hidden></div>`;
  const toggle = element.querySelector('.series-toggle');
  const list = element.querySelector('.series-list');
  let selected;

  function expand(open) {
    toggle.setAttribute('aria-expanded', String(open));
    list.hidden = !open;
  }
  function select(id) {
    selected = options.find(option => option.id === id) || options[0];
    for (const button of list.children) {
      const on = button.dataset.series === selected.id;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
      if (on) toggle.innerHTML = button.innerHTML;
    }
    toggle.setAttribute('aria-label', 'Changer de série, choix actuel : ' + selected.label);
    expand(false);
  }

  for (const { id, label } of options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'series-choice';
    button.dataset.series = id;
    button.innerHTML = `<span>${label}</span><span class="series-preview">${[1,2,3,4,5]
      .map(n => `<img src="${iconUrl(id,n)}" alt="" loading="lazy">`).join('')}</span>`;
    button.onclick = () => { select(id); toggle.focus(); };
    list.append(button);
  }
  toggle.onclick = () => expand(list.hidden);
  select(initialId);
  return {
    element,
    fields: () => selected.id ? { iconSeries: selected.id } : {},
    reset: () => select(initialId),
  };
}
