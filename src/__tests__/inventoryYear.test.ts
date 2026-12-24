import { describe, it, expect } from 'vitest';
import { inventoryYearAt, inventoryYearBounds, parseInventoryYear, yearScope } from '@/lib/inventoryYear';

describe('annual inventory calendar', () => {
  it('uses the company timezone at year boundaries', () => {
    expect(inventoryYearAt(new Date('2026-12-31T23:30:00Z'))).toBe(2027);
    expect(inventoryYearAt(new Date('2028-12-31T23:30:00Z'))).toBe(2029);
  });
  it('creates adjacent calendar boundaries', () => {
    expect(inventoryYearBounds(2027).end.getTime()).toBe(inventoryYearBounds(2028).start.getTime());
    expect(inventoryYearBounds(2028).end.getTime() - inventoryYearBounds(2028).start.getTime()).toBe(366 * 86400000);
  });
  it('scopes tagged and legacy documents and rejects invalid years', () => {
    expect(yearScope(2027)).toMatchObject({ $or: [{ inventory_year: 2027 }, { inventory_year: { $exists: false }, created_at: { $gte: inventoryYearBounds(2027).start, $lt: inventoryYearBounds(2027).end } }] });
    expect(parseInventoryYear('2028')).toBe(2028);
    expect(parseInventoryYear('2028x')).toBeUndefined();
  });
});
