/** Additive migration. Dry run by default. Use --apply to tag dated legacy records. */
import { config } from 'dotenv';

async function migrateInventoryYears() {
  config({ path: '.env.local' });
  const { inventoryYearAt, inventoryYearBounds } = await import('../lib/inventoryYear');
  const { connectToDatabase, getDatabase, closeDatabase } = await import('../lib/mongodb');
  const apply = process.argv.includes('--apply');
  await connectToDatabase();
  const db = getDatabase();
  try {
    for (const name of ['tools', 'tool_requests', 'third_party_tools', 'third_party_movements', 'maintenance']) {
      let tagged = 0, unknown = 0;
      const cursor = db.collection(name).find({ inventory_year: { $exists: false } }, { projection: { created_at: 1 } });
      for await (const doc of cursor) {
        const date = doc.created_at;
        if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
          unknown++;
          if (apply) await db.collection('inventory_year_review').updateOne({ _id: `${name}:${doc._id}` }, { $setOnInsert: { collection: name, record_id: doc._id.toString(), reason: 'Missing reliable creation date', created_at: new Date() } }, { upsert: true });
          continue;
        }
        const year = inventoryYearAt(date);
        tagged++;
        if (apply) await db.collection(name).updateOne({ _id: doc._id, inventory_year: { $exists: false } }, { $set: { inventory_year: year, inventory_year_migration: 'v1' } });
      }
      console.log(`${name}: ${tagged} dated, ${unknown} require review`);
    }
    if (apply) {
      await db.collection('tools').createIndex({ inventory_year: 1, name: 1 });
      await db.collection('tools').createIndex({ inventory_year: 1, asset_id: 1 });
      for (const name of ['tools', 'third_party_tools']) await db.collection(name).createIndex({ inventory_year: 1, inventory_identity: 1 }, { unique: true, partialFilterExpression: { inventory_identity: { $type: 'string' } } });
      await db.collection('tool_requests').createIndex({ inventory_year: 1, status: 1 });
      await db.collection('inventory_reconciliations').createIndex({ source_year: 1, target_year: 1, kind: 1 });
      // Historical year metadata is additive and uses unique year IDs.
      const years = await db.collection('tools').distinct('inventory_year');
      const active = inventoryYearAt();
      for (const year of years.filter(y => Number.isInteger(y) && y <= active)) {
        await db.collection('inventory_years').updateOne({ _id: year }, { $setOnInsert: { year, ...inventoryYearBounds(year), status: year === active ? 'active' : 'historical', created_at: new Date() } }, { upsert: true });
      }
    }
    console.log(apply ? 'Migration complete. Rollback: remove only v1 migration tags after review.' : 'Dry run only. No records changed.');
  } finally { await closeDatabase(); }
}
migrateInventoryYears().catch(error => { console.error(error); process.exitCode = 1; });
