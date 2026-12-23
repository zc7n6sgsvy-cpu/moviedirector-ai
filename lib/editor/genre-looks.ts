/**
 * MovieDirector.ai multi-genre "Genre / Look" suggestions for the Native Editor.
 * Additive UI metadata only: it does not change the shared editor contract or
 * the default StudioEditorProfile. Style hints are relative to the chosen look.
 */

export type GenreLookId = 'cinematic' | 'realistic' | 'action' | 'fantasy' | 'anime' | 'drama' | 'comedy' | 'documentary';

export type GenreLook = {
  id: GenreLookId;
  label: string;
  styleHint: string;
  chips: Array<{ label: string; prompt: string }>;
};

export const GENRE_LOOKS: GenreLook[] = [
  {
    id: 'cinematic',
    label: 'Cinematic (default)',
    styleHint: 'Balanced cinematic look',
    chips: [
      { label: 'Relight', prompt: 'relight the selected shot warm golden hour' },
      { label: 'Color Grade', prompt: 'grade the selected shot teal orange' },
      { label: 'Move Camera', prompt: 'zoom in slowly on the selected shot' },
      { label: 'Blur/Spot Edit', prompt: 'blur the selected region' },
      { label: 'Title Card', prompt: "add a red trailer title card 'COMING SOON'" },
      { label: 'Widescreen 2.35:1', prompt: 'crop to widescreen 2.35:1' },
      { label: 'Swap Person', prompt: 'swap the person in the selected shot' },
      { label: 'Change Background', prompt: 'change only the background in the selected shot' },
    ],
  },
  {
    id: 'realistic',
    label: 'Realistic',
    styleHint: 'Natural, true-to-life color and light',
    chips: [
      { label: 'Natural Grade', prompt: 'grade the selected shot warm film and keep the style' },
      { label: 'Soft Daylight', prompt: 'grade the selected shot spring daylight' },
      { label: 'Gentle Push In', prompt: 'zoom in slowly on the selected shot' },
      { label: 'Even Out Light', prompt: 'relight the selected shot bright lift' },
      { label: 'Clean Dialogue Audio', prompt: 'normalize audio and duck music under dialogue' },
    ],
  },
  {
    id: 'action',
    label: 'Action',
    styleHint: 'Punchy contrast and kinetic camera',
    chips: [
      { label: 'Punchy Grade', prompt: 'grade the selected shot teal orange' },
      { label: 'High-Contrast Noir', prompt: 'grade the selected shot noir' },
      { label: 'Fast Push In', prompt: 'push in on the selected shot' },
      { label: 'Cool Night Light', prompt: 'relight the selected shot cool night' },
      { label: 'Widescreen 2.35:1', prompt: 'crop to widescreen 2.35:1' },
    ],
  },
  {
    id: 'fantasy',
    label: 'Fantasy',
    styleHint: 'Rich, dreamlike color and glow',
    chips: [
      { label: 'Golden Glow', prompt: 'relight the selected shot warm golden hour' },
      { label: 'Moody Rim Light', prompt: 'relight the selected shot moody rim' },
      { label: 'Dreamy Grade', prompt: 'grade the selected shot muted drama' },
      { label: 'Spotlight Region', prompt: 'spotlight the selected region' },
      { label: 'New Fantasy World', prompt: 'change only the background in the selected shot' },
    ],
  },
  {
    id: 'anime',
    label: 'Anime',
    styleHint: 'Keeps the active anime style, palette, and character designs',
    chips: [
      { label: 'Keep Style + Relight', prompt: 'relight the selected shot warm golden hour and keep the style' },
      { label: 'Keep Characters Consistent', prompt: 'keep the character consistent and grade the selected shot spring daylight' },
      { label: 'Soft Daylight Grade', prompt: 'grade the selected shot spring daylight and keep the style' },
      { label: 'Slow Push In', prompt: 'zoom in slowly on the selected shot' },
      { label: 'Vertical 9:16', prompt: 'crop to vertical 9:16' },
    ],
  },
  {
    id: 'drama',
    label: 'Drama',
    styleHint: 'Subtle, emotional tones',
    chips: [
      { label: 'Muted Drama Grade', prompt: 'grade the selected shot muted drama' },
      { label: 'Moody Rim Light', prompt: 'relight the selected shot moody rim' },
      { label: 'Slow Push In', prompt: 'zoom in slowly on the selected shot' },
      { label: 'Clean Dialogue Audio', prompt: 'normalize audio and duck music under dialogue' },
    ],
  },
  {
    id: 'comedy',
    label: 'Comedy',
    styleHint: 'Bright and lively',
    chips: [
      { label: 'Bright Lift', prompt: 'relight the selected shot bright lift' },
      { label: 'Daylight Grade', prompt: 'grade the selected shot spring daylight' },
      { label: 'Title Card', prompt: "add a title card 'COMING SOON'" },
      { label: 'Vertical 9:16', prompt: 'crop to vertical 9:16' },
    ],
  },
  {
    id: 'documentary',
    label: 'Documentary',
    styleHint: 'Neutral and observational',
    chips: [
      { label: 'Neutral Grade', prompt: 'grade the selected shot warm film' },
      { label: 'Even Out Light', prompt: 'relight the selected shot bright lift' },
      { label: 'Clean Dialogue Audio', prompt: 'normalize audio and duck music under dialogue' },
      { label: 'Lower Third Title', prompt: "add a title card 'TITLE'" },
    ],
  },
];

export const DEFAULT_GENRE_LOOK: GenreLookId = 'cinematic';

export function genreLook(id: string | null | undefined): GenreLook {
  return GENRE_LOOKS.find((look) => look.id === id) || GENRE_LOOKS[0];
}
