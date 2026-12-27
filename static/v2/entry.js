import { markedPinyin, openNotebookPicker } from './search.js';

// Standalone dictionary entry view. The host owns routing and dictionary setup.
const languages = { cn: 'Chinese', jp: 'Japanese', ko: 'Korean' };
const languageTags = { cn: 'zh-Hans', jp: 'ja', ko: 'ko' };

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function text(value) {
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join('、');
  return typeof value === 'string' ? value.trim() : '';
}

/** Mount an entry by language and exact ID. Returns a cleanup function. */
export async function mountEntry(container, api, { lang, id } = {}) {
  let active = true, closePicker = null;
  const cleanup = () => { active = false; closePicker?.(); };
  lang = lang === 'ja' ? 'jp' : lang === 'kr' ? 'ko' : lang;
  const view = node('section', null, 'entry-view');
  const loadingTitle = node('h1', 'Dictionary entry');
  const status = node('p', 'Loading entry…', 'entry-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  view.append(loadingTitle, status);
  container.replaceChildren(view);

  if (!Object.hasOwn(languages, lang) || !((typeof id === 'string' && id.length > 0 && id.length <= 1024) || (typeof id === 'number' && Number.isFinite(id)))) {
    status.textContent = 'Invalid entry link: a valid language and entry ID are required.';
    return cleanup;
  }

  let entries;
  try {
    entries = await api.getEntries(lang);
    if (!Array.isArray(entries)) throw new Error('Dictionary data is unavailable.');
  } catch (_) {
    if (active) status.textContent = `Could not load the ${languages[lang]} dictionary. Check browser storage and try again.`;
    return cleanup;
  }
  if (!active) return cleanup;
  if (!entries.length) {
    status.textContent = `The ${languages[lang]} dictionary is not installed in this browser. Install dictionaries to open this entry.`;
    return cleanup;
  }
  // Compare exact string representations; retain the stored key's original type.
  const matches = entries.filter(entry => entry && (typeof entry.id === 'string' || (typeof entry.id === 'number' && Number.isFinite(entry.id))) && String(entry.id) === String(id));
  if (!matches.length) {
    status.textContent = `Entry not found in the installed ${languages[lang]} dictionary. The link may refer to a different dictionary version.`;
    return cleanup;
  }
  if (matches.length > 1) {
    status.textContent = 'This entry ID is ambiguous in the installed dictionary; the link cannot identify a single entry reliably.';
    return cleanup;
  }

  const entry = matches[0];
  const headword = text(lang === 'cn' ? entry.simplified : entry.word);
  const meaning = text(entry.meaning);
  const hero = node('header', null, 'entry-hero');
  hero.append(node('p', `${languages[lang]} dictionary entry`, 'entry-kicker'));
  const title = node('h1', headword || 'Headword unavailable', 'entry-headword');
  if (headword) title.lang = languageTags[lang];
  const heroMeaning = meaning.length > 100 ? `${meaning.slice(0, 97).trimEnd()}…` : meaning;
  hero.append(title);
  const pinyin = lang === 'cn' ? markedPinyin(text(entry.pinyin)) : '';
  if (pinyin) hero.append(node('p', pinyin, 'entry-hero-reading'));
  hero.append(node('p', heroMeaning || 'Meaning unavailable.', 'entry-hero-meaning'));

  const actions = node('div', null, 'entry-actions');
  const save = node('button', 'Save to notebook', 'entry-save');
  save.type = 'button';
  const copy = node('button', 'Copy entry link', 'entry-copy');
  copy.type = 'button';
  const addElsewhere = node('button', 'Save to a notebook…', 'entry-add-elsewhere');
  addElsewhere.type = 'button'; addElsewhere.hidden = true;
  actions.append(save, addElsewhere, copy);
  hero.append(actions);
  const actionStatus = node('div', null, 'entry-action-status');
  const saveStatus = node('p', '', 'entry-save-status');
  saveStatus.setAttribute('role', 'status');
  saveStatus.setAttribute('aria-live', 'polite');
  const copyStatus = node('p', '', 'entry-share-status');
  copyStatus.setAttribute('role', 'status');
  copyStatus.setAttribute('aria-live', 'polite');
  actionStatus.append(saveStatus, copyStatus);
  hero.append(actionStatus);

  const content = node('div', null, 'entry-content');
  const meaningSection = node('section', null, 'entry-panel');
  const meaningHeading = node('h2', 'Meaning');
  meaningSection.append(meaningHeading, node('p', meaning || 'Meaning unavailable.', 'entry-meaning'));
  content.append(meaningSection);

  const fields = [];
  const addField = (label, value, language) => {
    value = text(value);
    if (value) fields.push({ label, value, language });
  };
  if (lang === 'cn') {
    addField('Pinyin', pinyin);
    const traditional = text(entry.traditional);
    if (traditional && traditional !== headword) addField('Traditional', traditional, 'zh-Hant');
  } else if (lang === 'jp') {
    addField('Reading', entry.furigana, 'ja');
    addField('Alternative forms and readings', entry.alternatives, 'ja');
    if (Array.isArray(entry.readingForms)) {
      const associations = entry.readingForms.flatMap(f =>
        Array.isArray(f.spellings) ? f.spellings.map(spelling => {
          const level = Number(f.levels?.[spelling]) || 0;
          return `${spelling}（${f.reading}）${level ? `: JLPT N${level}` : ''}`;
        }) : []);
      addField('Compatible forms and approximate JLPT', associations, 'ja');
    }
  } else {
    addField('Pronunciation', entry.pronunciation, 'ko');
    addField('Hanja', entry.hanja, 'ko');
  }

  const detailsSection = node('section', null, 'entry-panel');
  const detailsHeading = node('h2', lang === 'cn' ? 'Reading & forms' : lang === 'jp' ? 'Reading & forms' : 'Pronunciation & forms');
  detailsSection.append(detailsHeading);
  if (fields.length) {
    const list = node('dl', null, 'entry-fields');
    fields.forEach(({ label, value, language }) => {
      const row = node('div', null, 'entry-field');
      const dd = node('dd', value);
      if (language) dd.lang = language;
      row.append(node('dt', label), dd);
      list.append(row);
    });
    detailsSection.append(list);
  } else {
    detailsSection.append(node('p', lang === 'ko' ? 'Pronunciation and forms unavailable.' : 'Reading and forms unavailable.', 'entry-unavailable'));
  }
  if (lang === 'jp') {
    detailsSection.append(node('p', Array.isArray(entry.readingForms) ? 'Compatible forms follow JMdict reading restrictions; level tags are approximate and may not distinguish senses. Lessons use the displayed primary reading.' : 'Alternative forms and readings may not be reliably associated for this installed entry.', 'entry-limitation'));
  }
  content.append(detailsSection);

  // Buttons scroll without changing the hash used by the host's router.
  const nav = node('nav', null, 'entry-nav');
  nav.setAttribute('aria-label', 'Entry sections');
  [[meaningHeading, 'Meaning'], [detailsHeading, lang === 'ko' ? 'Pronunciation & forms' : 'Reading & forms']].forEach(([heading, label]) => {
    const button = node('button', label);
    button.type = 'button';
    button.addEventListener('click', () => heading.scrollIntoView({
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start'
    }));
    nav.append(button);
  });
  view.replaceChildren(hero, nav, content);

  copy.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(location.href);
      if (active) copyStatus.textContent = 'Link copied. The recipient needs the dictionary installed.';
    } catch (_) { if (active) copyStatus.textContent = 'Copy the URL from your address bar.'; }
  });

  // Keep the state unknown until the lookup completes: otherwise a slow or
  // failed lookup could turn an intended save into an unconfirmed removal.
  let state = 'checking';
  let confirming = false, pickerBusy = false;
  const confirmation = node('div', null, 'entry-save-confirmation');
  confirmation.hidden = true;
  confirmation.append(node('p', 'Remove this word from Saved words? This deletes its saved-word records and metadata, including notes and schedules stored in those records. Personal notebooks are unchanged. Re-saving cannot restore deleted metadata.'));
  const confirmRemove = node('button', 'Confirm removal');
  confirmRemove.type = 'button';
  const cancelRemove = node('button', 'Cancel');
  cancelRemove.type = 'button';
  confirmation.append(confirmRemove, document.createTextNode(' '), cancelRemove);
  actionStatus.append(confirmation);

  function renderSave() {
    if (!active) return;
    save.disabled = state === 'checking' || state === 'saving' || state === 'removing' || confirming || pickerBusy;
    save.textContent = state === 'checking' ? 'Checking notebook…' :
      state === 'saving' ? 'Saving…' : state === 'removing' ? 'Removing…' :
      state === 'saved' ? 'Remove from Saved words' : state === 'unsaved' ? 'Save to notebook' : 'Retry notebook status';
    confirmation.hidden = !confirming;
    addElsewhere.hidden = state !== 'saved';
    addElsewhere.disabled = confirming || pickerBusy;
    confirmRemove.disabled = cancelRemove.disabled = state === 'removing';
  }

  async function checkSaved() {
    if (!active) return;
    state = 'checking';
    confirming = false;
    renderSave();
    try {
      if (typeof api.isSaved !== 'function') throw new Error('Notebook status unavailable');
      const value = await api.isSaved(lang, entry.id);
      if (!active) return;
      state = value ? 'saved' : 'unsaved';
      saveStatus.textContent = value ? 'Already saved to notebook.' : '';
    } catch (_) {
      if (!active) return;
      state = 'unknown';
      saveStatus.textContent = 'Could not check notebook status. No change was made; retry before saving or removing.';
    }
    renderSave();
  }

  function showPicker() {
    closePicker?.();
    saveStatus.textContent = '';
    closePicker = openNotebookPicker(actionStatus, api, lang, entry.id, ({ name, already, custom }) => {
      saveStatus.textContent = custom ? (already ? `Already in ${name}; saved to Saved words.` : `Saved to ${name} and Saved words.`) : 'Saved to Saved words.';
      renderSave();
    }, () => { closePicker = null; }, () => { state = 'saved'; renderSave(); }, busy => { pickerBusy = busy; renderSave(); });
  }
  addElsewhere.addEventListener('click', showPicker);

  save.addEventListener('click', async () => {
    if (!active || confirming) return;
    if (state === 'unknown') { await checkSaved(); return; }
    if (state === 'saved') {
      closePicker?.();
      confirming = true;
      saveStatus.textContent = '';
      renderSave();
      return;
    }
    if (state !== 'unsaved') return;
    showPicker();
  });
  cancelRemove.addEventListener('click', () => {
    if (!active || state !== 'saved' || !confirming) return;
    confirming = false;
    saveStatus.textContent = 'Removal cancelled; the notebook was not changed.';
    renderSave();
    save.focus();
  });
  confirmRemove.addEventListener('click', async () => {
    if (!active || state !== 'saved' || !confirming) return;
    state = 'removing';
    saveStatus.textContent = '';
    renderSave();
    try {
      const removed = await api.unsave(lang, entry.id);
      if (!active) return;
      state = 'unsaved';
      confirming = false;
      saveStatus.textContent = removed === false ? 'This word was already absent from the notebook.' : 'Removed from notebook. Deleted notes and metadata cannot be restored by saving again.';
    } catch (_) {
      if (!active) return;
      state = 'unknown';
      confirming = false;
      saveStatus.textContent = 'Could not remove this word. The notebook may have changed; retry the status check.';
    }
    renderSave();
  });
  renderSave();
  void checkSaved();
  return cleanup;
}
