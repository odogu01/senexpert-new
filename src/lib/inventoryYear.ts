/** Calendar boundaries in the company timezone. Set COMPANY_TIMEZONE to an IANA zone. */
export const companyTimezone = process.env.COMPANY_TIMEZONE || 'Africa/Lagos';

export function inventoryYearAt(date: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: companyTimezone, year: 'numeric' }).format(date));
}

function midnight(year: number): Date {
  const target = Date.UTC(year, 0, 1);
  let instant = target;
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: companyTimezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  for (let i = 0; i < 4; i++) {
    const p = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(part => [part.type, part.value]));
    const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
    instant += target - local;
  }
  return new Date(instant);
}

export function inventoryYearBounds(year: number) { return { start: midnight(year), end: midnight(year + 1) }; }
export function parseInventoryYear(value: string | null): number | undefined {
  if (!value || !/^\d{4}$/.test(value)) return undefined;
  const year = Number(value);
  return year >= 1900 && year <= 9998 ? year : undefined;
}

/** Read legacy documents by their original timestamp until the additive migration runs. */
export function yearScope(year: number): Record<string, unknown> {
  const { start, end } = inventoryYearBounds(year);
  return { $or: [{ inventory_year: year }, { inventory_year: { $exists: false }, created_at: { $gte: start, $lt: end } }] };
}
