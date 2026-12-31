/**
 * Character-reference sheet rules.
 *
 * A controlled 168-render test found that sheet quality and face size in frame
 * mattered more than the reference method. These rules are appended wherever
 * the app builds character sheets or locked character-reference prompts.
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
].join(' ');

export function withCharacterReferenceSheetRules(prompt: string): string {
  const base = prompt.trim();
  if (!base) return CHARACTER_REFERENCE_SHEET_RULES;
  if (base.includes('CHARACTER REFERENCE SHEET RULES:')) return base;
  return `${base} ${CHARACTER_REFERENCE_SHEET_RULES}`;
}
