// When a truck's papers need renewing. No database, network or page code.
// Plain JavaScript, because the Settings page uses this same file.
import { addDays } from './cost-rules.js';

/** The papers of a truck. Each truck has one of each, and any number of others. */
export const PAPERS = {
  insurance: 'Insurance', permit: 'Permit', fitness: 'Fitness certificate', pollution: 'Pollution certificate', cylinder: 'CNG cylinder test', tax: 'Road tax', plan: 'Fleet Edge plan', other: 'Other'
};
/** @typedef {keyof typeof PAPERS} PaperKind */
/** How many days before expiry a reminder appears, and turns red, until the owner changes it. */
export const REMIND_DAYS = 15, RED_DAYS = 7;

/** Where a paper stands on a day, or null when there is nothing to say. It is still good on the day it expires, which is the last of its red days.
 * @param {{ expires_on: string | null, active: boolean, remind_days: number, red_days: number }} paper @param {string} day @returns {'soon' | 'red' | 'expired' | null} */
export function paperState({ expires_on, active, remind_days, red_days }, day) {
  if (!active || !expires_on) return null;
  if (expires_on < day) return 'expired';
  if (red_days && addDays(day, red_days) >= expires_on) return 'red';
  return addDays(day, remind_days) >= expires_on ? 'soon' : null;
}

/** The first day a renewed paper covers. Days on which it had lapsed are not covered. @param {string | null} old @param {string} renewed the day it was renewed */
export const coverFrom = (old, renewed) => old && old >= renewed ? addDays(old, 1) : renewed;
