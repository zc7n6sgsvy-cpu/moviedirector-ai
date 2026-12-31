/**
 * Character-reference sheet rules.
 *
 * A controlled 168-render test found that sheet quality and face size in frame
 * mattered more than the reference method. Follow-up research found most drift
 * happens in details the sheet did not cover, especially asymmetric props,
 * accessories, and marks whose side was never named.
 *
 * These rules are appended wherever the app builds character sheets or locked
 * character-reference prompts. Shot prompts for locked characters also restate
 * the extracted side-specific details.
 */

export const CHARACTER_REFERENCE_SHEET_RULES = [
  'CHARACTER REFERENCE SHEET RULES:',
  'Neutral face, lips closed.',
  'One large close-up of the face.',
  'Plain background.',
  'One sheet per look (outfit, age, or style variant).',
  'No emotion sheet — emotion goes in the shot text prompt instead.',
  'Locked leads framed at medium shot or closer.',
  'Sheet quality and face size in frame matter more than the reference method.',
  'Specify every asymmetric prop, accessory, and detail with its side (for example earring on left ear, eye patch on right eye, scar on left cheek).',
  'Most drift happens in details the sheet did not cover.',
].join(' ');

const SIDE_WORD = /\b(left|right)\b/i;
const SIDE_DETAIL_CUE =
  /\b(ear|ears|eye|eyes|cheek|brow|eyebrow|temple|jaw|hand|wrist|arm|shoulder|hip|leg|ankle|earring|earrings|patch|eyepatch|scar|tattoo|mole|birthmark|bracelet|watch|holster|badge|pin|glove|ring|bandage|prosthetic|hearing aid)\b/i;

export type SideDetailSource = {
  name?: string;
  faceNotes?: string;
  signatureProp?: string;
  wardrobe?: string;
  description?: string;
  memoryNotes?: string;
  memoryFacts?: string[];
  consistencyLock?: {
    modelSheet?: string;
    doNotChange?: string;
    locked?: boolean;
  };
  doNotChange?: string[] | string;
};

export function withCharacterReferenceSheetRules(prompt: string): string {
  const base = prompt.trim();
  if (!base) return CHARACTER_REFERENCE_SHEET_RULES;
  if (base.includes('CHARACTER REFERENCE SHEET RULES:')) return base;
  return `${base} ${CHARACTER_REFERENCE_SHEET_RULES}`;
}

function splitDetailClauses(text: string): string[] {
  return text
    .split(/[.;|\n]+|—/)
    .flatMap((part) => part.split(/,(?=\s)/))
    .map((part) => part.replace(/^[\s:—-]+|[\s:—-]+$/g, '').replace(/^(face|wardrobe|prop|memory|sheet):\s*/i, '').trim())
    .filter(Boolean);
}

function collectSourceText(source: SideDetailSource): string[] {
  const lock = source.consistencyLock;
  const doNotChange = Array.isArray(source.doNotChange)
    ? source.doNotChange.join('. ')
    : source.doNotChange;
  return [
    source.faceNotes,
    source.signatureProp,
    source.wardrobe,
    source.description,
    source.memoryNotes,
    ...(source.memoryFacts || []),
    lock?.modelSheet,
    lock?.doNotChange,
    doNotChange,
  ].filter((value): value is string => Boolean(value && value.trim()));
}

/** Pull clauses that name an asymmetric detail and the side it belongs on. */
export function extractSideSpecificDetails(source: SideDetailSource): string[] {
  const seen = new Set<string>();
  const details: string[] = [];
  for (const text of collectSourceText(source)) {
    for (const clause of splitDetailClauses(text)) {
      if (!SIDE_WORD.test(clause) || !SIDE_DETAIL_CUE.test(clause)) continue;
      const key = clause.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      details.push(clause);
    }
  }
  return details;
}

export function formatSideSpecificDetails(details: string[]): string {
  return details.join('; ');
}

/**
 * Restate a locked character's side-specific details for a shot prompt.
 * Empty when the character has no extractable side details.
 */
export function lockedCharacterSideDetailsRestatement(source: SideDetailSource): string {
  const details = extractSideSpecificDetails(source);
  if (!details.length) return '';
  const name = source.name?.trim() || 'locked character';
  return (
    `LOCKED SIDE DETAILS for "${name}": ${formatSideSpecificDetails(details)}. ` +
    `Restate these details and sides in this shot.`
  );
}

export function lockedCastSideDetailsRestatement(sources: SideDetailSource[]): string {
  return sources
    .map((source) => lockedCharacterSideDetailsRestatement(source))
    .filter(Boolean)
    .join(' ');
}

export function withLockedCharacterSideDetails(prompt: string, source: SideDetailSource): string {
  const restatement = lockedCharacterSideDetailsRestatement(source);
  const withRules = withCharacterReferenceSheetRules(prompt);
  if (!restatement) return withRules;
  if (withRules.includes(restatement)) return withRules;
  return `${withRules} ${restatement}`;
}
