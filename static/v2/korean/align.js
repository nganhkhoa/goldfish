// Garu 0.15.4 returns Unicode-code-point offsets for an entire eojeol,
// shared by all its morphemes. Convert those coarse, overlapping spans into
// an exact UTF-16 partition; never display a normalized/invented surface.
const predicate = /^(VV|VA|VX|VCP|VCN|XSV|XSA)$/;
const nominal = /^(NNG|NNP|NNB|NNM|NP|NR|XR)$/;
const terminalEnding = /^(EF|EC|ETN|ETM)$/;

function form(token) {
  if (!token.text) return null;
  if (predicate.test(token.pos)) return token.text + '다';
  if (nominal.test(token.pos)) return token.text;
  return null;
}

// A predicate and its grammatical endings constitute one selectable word,
// even when their literal morphemes can be matched independently (녹 + 지).
// Literal concatenation is only an alignment hint: contractions and irregular
// forms must always retain the source slice, not reconstructed spelling.
function units(group) {
  const result = [];
  for (let i = 0; i < group.length; i++) {
    let token = group[i];
    if (nominal.test(token.pos) && i + 1 < group.length && /^(XSV|XSA)$/.test(group[i + 1].pos)) {
      const suffix = group[++i];
      token = { text: token.text + suffix.text, pos: suffix.pos };
    }
    let text = token.text;
    const basicForm = form(token);
    if (predicate.test(token.pos)) {
      while (i + 1 < group.length && group[i + 1].pos === 'EP') text += group[++i].text;
      if (i + 1 < group.length && terminalEnding.test(group[i + 1].pos)) text += group[++i].text;
    }
    result.push({ text, basicForm });
  }
  return result;
}

export function alignKorean(text, raw) {
  if (!Array.isArray(raw)) throw new Error('Invalid analyzer output');
  const codepoints = [0];
  for (const ch of text) codepoints.push(codepoints[codepoints.length - 1] + ch.length);
  const output = [];
  const push = (start, end, basicForm = null) => {
    if (end > start) output.push({ start, end, surface: text.slice(start, end), basicForm });
  };
  let cursor = 0;
  for (let i = 0; i < raw.length;) {
    const { start, end } = raw[i];
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end >= codepoints.length) {
      throw new Error('Invalid analyzer span');
    }
    const from = codepoints[start], to = codepoints[end];
    if (from < cursor) throw new Error('Overlapping analyzer spans');
    push(cursor, from); // whitespace or other material skipped by the analyzer
    const group = [];
    do {
      const item = raw[i++];
      if (typeof item.text !== 'string' || typeof item.pos !== 'string') throw new Error('Invalid analyzer token');
      group.push(item);
    } while (i < raw.length && raw[i].start === start && raw[i].end === end);
    const items = units(group);
    let left = from, right = to, a = 0, b = items.length;
    const prefix = [], suffix = [];
    // Match whole units from both ends; punctuation, particles and other
    // independently matching morphemes remain separate source slices.
    while (a < b && items[a].text && left + items[a].text.length <= right &&
      (a + 1 === b || left + items[a].text.length < right) && text.startsWith(items[a].text, left)) {
      const next = left + items[a].text.length;
      prefix.push([left, next, items[a].basicForm]);
      left = next; a++;
    }
    while (a < b && items[b - 1].text && right - items[b - 1].text.length >= left &&
      (a + 1 === b || right - items[b - 1].text.length > left) && text.slice(right - items[b - 1].text.length, right) === items[b - 1].text) {
      const next = right - items[b - 1].text.length;
      suffix.push([next, right, items[b - 1].basicForm]);
      right = next; b--;
    }
    for (const item of prefix) push(...item);
    // Only an isolated unmatched unit can safely inherit its lemma. If two
    // unrelated units overlap or otherwise cannot be located, preserve their
    // source as a single slice without guessing which lemma belongs to it.
    push(left, right, b - a === 1 ? items[a].basicForm : null);
    for (const item of suffix.reverse()) push(...item);
    cursor = to;
  }
  push(cursor, text.length);
  return output;
}
