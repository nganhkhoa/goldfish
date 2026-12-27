// A presentation-only overlay. Never mutate the persisted record or use a
// surface-form ID as proof of a particular JMdict entry.
export function presentJapaneseEntry(e, corrections) {
  const data = corrections?.[String(e.id)];
  if (!data || data[0] !== e.word || data[4] !== e.meaning || (data[1] !== e.furigana && data[2] !== e.furigana)) return e;
  const existing = Array.isArray(e.readingForms) ? e.readingForms : [];
  const forms = data[3].map(([reading, spellings, levels], i) => {
    const previous = existing[i];
    const compatible = previous?.reading === reading && Array.isArray(previous.spellings) &&
      previous.spellings.length === spellings.length && spellings.every((word, j) => previous.spellings[j] === word);
    return {...(compatible ? previous : {}), reading, spellings: [...spellings],
      levels: Object.fromEntries(spellings.map((word, j) => [word, levels[j]]))};
  });
  const sameForms = existing.length === forms.length && forms.every((form, i) => {
    const old = existing[i];
    return old?.reading === form.reading && Array.isArray(old.spellings) &&
      old.spellings.length === form.spellings.length && form.spellings.every((word, j) =>
        old.spellings[j] === word && old.levels?.[word] === form.levels[word]) &&
      Object.keys(old.levels || {}).length === Object.keys(form.levels).length;
  });
  if (e.furigana === data[2] && sameForms) return e;
  const old = e.furigana;
  const alternatives = Array.isArray(e.alternatives) ? [...e.alternatives] : [];
  if (old && old !== data[2] && !alternatives.includes(old)) alternatives.push(old);
  return {...e, furigana: data[2], alternatives: alternatives.filter(x => x !== data[2]), readingForms: forms};
}
