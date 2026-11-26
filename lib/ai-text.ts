/**
 * Presentation cleanup for assistant transcripts.
 *
 * The Live API transcribes spoken answers, so punctuation can be missing or
 * abbreviations can arrive as plain lowercase letters. This keeps the visible
 * assistant text consistent with the spelling and abbreviation rules in both
 * system prompts without changing tool arguments or stored form values.
 */
const ABBREVIATIONS: Record<string, string> = {
  ekg: 'E.K.G.',
  mchj: 'M.C.H.J.',
  opp: 'O.P.P.',
  oshp: 'O.S.H.P.',
  svp: 'S.V.P.',
  ttb: 'T.T.B.',
  utt: 'U.T.T.',
  uzi: 'U.Z.I.',
};

const abbreviationPattern =
  /\b(?:e[\s.]*k[\s.]*g|m[\s.]*c[\s.]*h[\s.]*j|o[\s.]*p[\s.]*p|o[\s.]*sh[\s.]*p|s[\s.]*v[\s.]*p|t[\s.]*t[\s.]*b|u[\s.]*t[\s.]*t|u[\s.]*z[\s.]*i)\.?(?=\W|$)/gi;

function dottedAbbreviation(match: string) {
  const letters = match.replace(/[\s.]/g, '').toLocaleLowerCase('uz');
  return ABBREVIATIONS[letters] ?? match;
}

export function formatAiText(value: string) {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const withAbbreviations = cleaned.replace(abbreviationPattern, dottedAbbreviation);
  const spaced = withAbbreviations
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/([,;:!?])(?=\S)/g, '$1 ');
  const normalized = spaced.replace(/\s+/g, ' ').trim();
  const capitalized = normalized.charAt(0).toLocaleUpperCase('uz') + normalized.slice(1);
  return /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}
