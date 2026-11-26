/* The prompt a user pastes into any AI chat to get cards back in a format this app imports. */
import type { Card } from './types';

export function aiPrompt(letters: string[], cards?: Card[]): string {
  const map = letters.map((l, d) => `${d}=${l || '?'}`).join('  ');
  const base = `You are helping me edit the picture list of my 00–99 memory system (a Major-system style peg list).
Each two-digit number 00–99 has one vivid picture. I train them in a flashcard app that imports JSON.

My digit → letter code (only consonants count, first two give the number): ${map}
Pictures may also come from a number fact (AK-47), a shape (22 = two swans), a country code, a date, etc.

Return ONLY a JSON array, no prose, no markdown fences. One object per card:
{
  "n": "07",            // required, two-digit string "00"–"99"
  "title": "Octopus",   // the picture, 1–4 words
  "scene": "grabbing with all eight arms",   // a short, physical, moving action
  "link": "eight arms", // why this picture means this number
  "type": "Number fact",// one of: Letters, Letters (sound), Letters (initials), Number fact, Shape, Country code, Story, Personal
  "risk": "",           // "", "Medium" or "High": how easily it gets confused with another card
  "watch": "",          // if risky: which numbers it clashes with and the detail that tells them apart
  "backup": "",         // optional second picture if this one fails
  "notes": ""           // optional
}

Rules:
- Only include the cards I ask you to change. Fields you leave out stay as they are (the app patches).
- To clear a field, set it to "-".
- Keep every picture distinct: no two cards should share a category or action (two foxes, two towers, two birds...). If one does, set "risk" and explain the difference in "watch".
- Prefer concrete things I can see and touch, doing something violent, funny or strange.`;
  if (!cards) return base + '\n\nWhat I want you to do:\n';
  const slim = cards.map(({ n, title, scene, link, type, risk, watch, backup, notes }) => ({ n, title, scene, link, type, risk, watch, backup, notes }));
  return `${base}

Here is my current list as JSON:
${JSON.stringify(slim)}

What I want you to do:
`;
}

export const CSV_TEMPLATE = `n,title,scene,link,type,risk,watch,backup,notes
07,Octopus,grabbing with all eight arms,eight arms,Number fact,,,,
`;
