import { afterEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => new Map<string, any[]>());
const database = {
  collection(name: string) {
    const docs = store.get(name) || [];
    store.set(name, docs);
    return {
      find(filter: any = {}) {
        const year = filter?.$or?.[0]?.inventory_year;
        return { toArray: async () => docs.filter(d => (year === undefined || d.inventory_year === year) && (!filter.kind || d.kind === filter.kind) && (!filter.source_year || d.source_year === filter.source_year) && (!filter.target_year || d.target_year === filter.target_year)) };
      },
      findOne: async (filter: any) => docs.find(d => String(d._id) === String(filter._id)) || null,
      updateOne: async (filter: any, update: any) => {
        let doc = docs.find(d => String(d._id) === String(filter._id));
        if (!doc) { doc = { ...filter, ...update.$setOnInsert }; docs.push(doc); }
        Object.assign(doc, update.$set);
        return { matchedCount: 1 };
      },
      updateMany: async () => ({ modifiedCount: 0 }),
    };
  },
};
vi.mock('@/lib/mongodb', () => ({
  connectToDatabase: async () => {},
  getDatabase: () => database,
  getClient: () => ({}),
}));
import { compareInventoryYears, ensureInventoryYear } from '@/services/annualInventoryService';

afterEach(() => { store.clear(); vi.useRealTimers(); });

describe('annual reconciliation', () => {
  it('flags missing records, new registrations, quantity changes and duplicate identifiers', async () => {
    store.set('tools', [
      { _id: 'a', inventory_year: 2026, asset_id: 'A', quantity: 20 },
      { _id: 'b', inventory_year: 2026, asset_id: 'B', quantity: 1, status: 'maintenance' },
      { _id: 'c', inventory_year: 2027, asset_id: 'a', quantity: 15 },
      { _id: 'd', inventory_year: 2027, asset_id: 'D', quantity: 2 },
      { _id: 'e', inventory_year: 2027, asset_id: 'D', quantity: 1 },
    ]);
    const result = await compareInventoryYears(2026, 2027);
    expect(result.rows.map((r: any) => r.type)).toEqual(expect.arrayContaining(['Quantity','Unregistered','Outstanding','Potential duplicate']));
    expect(result.rows.find((r: any) => r.type === 'Quantity').detail).toContain('20 → 15');
    expect(result.sourceQuantity).toBe(21);
    expect(result.targetQuantity).toBe(18);
  });
  it('creates one year and initial report when called repeatedly after a rollover', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-02T12:00:00Z'));
    expect(await ensureInventoryYear()).toBe(2027);
    expect(await ensureInventoryYear()).toBe(2027);
    expect(store.get('inventory_years')).toHaveLength(1);
    expect(store.get('inventory_reconciliations')).toHaveLength(1);
  });
});
