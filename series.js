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
