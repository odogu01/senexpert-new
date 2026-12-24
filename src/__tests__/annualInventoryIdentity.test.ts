import { describe, expect, it } from 'vitest';
import { inventoryIdentity } from '@/lib/inventoryIdentity';
import { annualWorkbook } from '@/lib/annualInventoryExport';

describe('annual inventory identities', () => {
  it('matches normalized identifiers and prefers asset IDs', () => {
    expect(inventoryIdentity({ asset_id: ' ab-12 ', serial_number: 'SN1' })).toBe('asset:AB-12');
    expect(inventoryIdentity({ serial_number: ' sn1 ' })).toBe('serial:SN1');
  });
  it('preserves identity through multiple carry-forwards without matching by name', () => {
    expect(inventoryIdentity({ _id: 'new', inventory_identity: 'record:original' })).toBe('record:original');
    expect(inventoryIdentity({ _id: 'one' })).not.toBe(inventoryIdentity({ _id: 'two' }));
  });
  it('exports text safely and preserves numeric values', () => {
    const workbook = annualWorkbook([['=1+1', '<asset & 1>', 42]]);
    expect(workbook).toContain('ss:Type="String">=1+1');
    expect(workbook).toContain('&lt;asset &amp; 1&gt;');
    expect(workbook).toContain('ss:Type="Number">42');
  });
});
