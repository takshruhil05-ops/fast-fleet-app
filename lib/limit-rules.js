// The limits behind Needs review. No database, network or page code.
// Plain JavaScript, because the Settings page uses this same file for its boxes.

/** Each limit: its label, its unit, the usual value, and the least and most it can be. The order is the order on the page.
 * @satisfies {Record<string, [label: string, unit: string, usual: number, least: number, most: number]>} */
export const LIMITS = {
  refillRise: ['Refill found when fuel rises by', '% of tank', 5, 3, 30],
  billPercent: ['Bill higher than the fuel that went in, by', '%', 10, 1, 50],
  firstBillPercent: ['Truck\'s first bill higher than the fuel that went in, by', '%', 25, 1, 60],
  lossPercent: ['Fuel lost when this much is missing', '% of tank', 7, 3, 50],
  fastPercent: ['Fuel falls faster than usual by', '%', 50, 20, 200],
  mileagePercent: ['Mileage below average by', '%', 15, 1, 90],
  silentKm: ['Truck moved without Tata data, more than', 'km', 15, 1, 500],
  silentMinutes: ['Truck moved without Tata data, for at least', 'minutes', 30, 10, 600],
  silentHours: ['No Tata data with the engine on, for', 'hours', 2, 1, 48],
  pumpGap: ['Pump and payment differ by more than', '₹', 10, 0, 1000],
  pricePercent: ['Fuel price changed by more than', '%', 15, 1, 90],
  sameDays: ['Same expense again within', 'days', 3, 0, 30],
  tollMinutes: ['Toll close to a trip change, within', 'minutes', 30, 0, 180],
  sameTollMinutes: ['Same toll again within', 'minutes', 60, 0, 600],
  statementDays: ['FASTag statement not uploaded for', 'days', 8, 1, 60],
  proofDays: ['Delivery proof not sent within', 'days', 2, 0, 30],
  diaryDays: ['Diary total not entered after', 'days', 7, 0, 60],
  tripDays: ['Trip still running after', 'days', 10, 1, 60],
  stillDays: ['Truck still for', 'days', 3, 1, 30]
};
/** @typedef {Record<keyof typeof LIMITS, number>} Limits */
/** @type {Limits} */
export const USUAL = /** @type {any} */ (Object.fromEntries(Object.entries(LIMITS).map(([name, [, , usual]]) => [name, usual])));
