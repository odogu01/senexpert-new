// @ts-nocheck
import { inventoryYearAt, inventoryYearBounds, yearScope } from '@/lib/inventoryYear';
import { inventoryIdentity as identity } from '@/lib/inventoryIdentity';

async function database() {
  const { connectToDatabase, getDatabase, getClient } = await import('@/lib/mongodb');
  await connectToDatabase();
  return { db: getDatabase(), client: getClient(), mongodb: await import('mongodb') };
}

async function notificationId(key) {
  const { createHash } = await import('node:crypto');
  const { ObjectId } = await import('mongodb');
  return new ObjectId(createHash('sha256').update(key).digest('hex').slice(0, 24));
}

/** Safe to invoke on every request and from cron. Unique _id values enforce idempotency. */
export async function ensureInventoryYear() {
  const { db } = await database();
  const year = inventoryYearAt();
  const now = new Date();
  const bounds = inventoryYearBounds(year);
  await db.collection('inventory_years').updateOne({ _id: year }, {
    $setOnInsert: { year, ...bounds, created_at: now, status: 'active', transition_pending: true },
  }, { upsert: true });
  await db.collection('inventory_years').updateMany({ _id: { $lt: year }, status: 'active' }, { $set: { status: 'historical', updated_at: now } });
  const record = await db.collection('inventory_years').findOne({ _id: year });
  if (record.transition_pending) {
    // Deterministic IDs make retries safe after an interrupted transition.
    const comparison = await compareInventoryYears(year - 1, year);
    await db.collection('inventory_reconciliations').updateOne({ _id: `${year - 1}:${year}:report` }, {
      $setOnInsert: { source_year: year - 1, target_year: year, kind: 'report', summary: { sourceCount: comparison.sourceCount, targetCount: comparison.targetCount, discrepancies: comparison.progress.total }, created_at: now },
    }, { upsert: true });
    const admins = await db.collection('users').find({ role: { $in: ['super_admin', 'admin', 'operator'] }, is_active: true }, { projection: { _id: 1 } }).toArray();
    for (const user of admins) {
      await db.collection('notifications').updateOne({ _id: await notificationId(`inventory-year:${year}:${user._id}`) }, {
        $setOnInsert: { recipient_id: user._id.toString(), type: 'inventory_year_created', title: `Inventory ${year} is ready`, message: `Review the annual inventory and reconciliation for ${year}.`, link: '/dashboard/annual-reconciliation', is_read: false, created_at: now },
      }, { upsert: true });
    }
    await db.collection('audit_logs').updateOne({ _id: `inventory-year:${year}` }, { $setOnInsert: { user_id: 'system', action: 'INSERT', table_name: 'inventory_years', record_id: String(year), new_values: { year, status: 'active' }, created_at: now } }, { upsert: true });
    await db.collection('inventory_years').updateOne({ _id: year }, { $set: { transition_pending: false, updated_at: now } });
  }
  return year;
}

export async function listInventoryYears() {
  const active = await ensureInventoryYear();
  const { db } = await database();
  const { companyTimezone } = await import('@/lib/inventoryYear');
  const [years, ...groups] = await Promise.all([
    db.collection('inventory_years').find({ year: { $lte: active } }).toArray(),
    ...['tools','third_party_tools','tool_requests'].map(name => db.collection(name).aggregate([
      { $group: { _id: { $ifNull: ['$inventory_year', { $cond: [{ $eq: [{ $type: '$created_at' }, 'date'] }, { $year: { date: '$created_at', timezone: companyTimezone } }, null] }] } } },
    ]).toArray()),
  ]);
  return [...new Set([active, ...years.map(y => y.year), ...groups.flat().map(g => g._id)])]
    .filter(y => Number.isInteger(y) && y <= active).sort((a,b) => b-a).map(year => ({ year, status: year === active ? 'active' : 'historical' }));
}

export async function inventoryYearStats(year) {
  const { db } = await database();
  const [tools, third, requests] = await Promise.all([
    db.collection('tools').find(yearScope(year), { projection: { quantity: 1, status: 1, condition: 1, ownership_type: 1 } }).toArray(),
    db.collection('third_party_tools').find(yearScope(year), { projection: { quantity_available: 1, quantity_issued: 1, quantity_quarantined: 1 } }).toArray(),
    db.collection('tool_requests').countDocuments({ $and: [yearScope(year), { status: 'pending' }] }),
  ]);
  const sum = (items, key) => items.reduce((n,t) => n + Number(t[key] || 0), 0);
  return {
    registered: tools.length + third.length,
    available: sum(tools.filter(t => t.status === 'available'), 'quantity') + sum(third,'quantity_available'),
    issued: sum(tools.filter(t => ['in_use','rentals'].includes(t.status)), 'quantity') + sum(third,'quantity_issued'),
    maintenance: sum(tools.filter(t => t.status === 'maintenance'), 'quantity'),
    damaged: sum(tools.filter(t => t.condition === 'damaged'), 'quantity') + sum(third,'quantity_quarantined'),
    company: sum(tools.filter(t => !t.ownership_type || t.ownership_type === 'company'), 'quantity'),
    thirdParty: sum(third,'quantity_available') + sum(third,'quantity_issued') + sum(third,'quantity_quarantined'),
    pendingRequests: requests,
  };
}

/** Locate the current record even when an asset was carried through several years. */
export async function findLinkedInventoryTool(id, year, session) {
  const { db, mongodb } = await database();
  const original = await db.collection('tools').findOne({ _id: new mongodb.ObjectId(id) }, { session });
  if (!original) return null;
  return db.collection('tools').findOne({ $and: [yearScope(year), { $or: [
    { previous_inventory_record_id: id }, { inventory_identity: identity(original) },
    ...(original.asset_id ? [{ asset_id: original.asset_id }] : original.serial_number ? [{ serial_number: original.serial_number }] : []),
  ] }] }, { session });
}

const app = ({ _id, ...doc }) => ({ ...doc, id: _id.toString() });

async function notifyReconciliation(db, year, type, message) {
  const users = await db.collection('users').find({ role: { $in: ['super_admin','admin','operator'] }, is_active: true }, { projection: { _id: 1 } }).toArray();
  for (const user of users) await db.collection('notifications').updateOne({ _id: await notificationId(`inventory:${year}:${type}:${user._id}`) }, { $setOnInsert: {
    recipient_id: user._id.toString(), type: `inventory_${type}`, title: `Inventory ${year} reconciliation`, message, link: '/dashboard/annual-reconciliation', is_read: false, created_at: new Date(),
  } }, { upsert: true });
}

export async function compareInventoryYears(sourceYear, targetYear) {
  const { db } = await database();
  const [source, target, thirdSource, thirdTarget] = await Promise.all([
    sourceYear ? db.collection('tools').find(yearScope(sourceYear)).toArray() : [],
    db.collection('tools').find(yearScope(targetYear)).toArray(),
    sourceYear ? db.collection('third_party_tools').find(yearScope(sourceYear)).toArray() : [],
    db.collection('third_party_tools').find(yearScope(targetYear)).toArray(),
  ]);
  const third = doc => ({ ...doc, inventory_collection: 'third_party', ownership_type: 'third_party', quantity: Number(doc.quantity_available || 0) + Number(doc.quantity_issued || 0) + Number(doc.quantity_quarantined || 0) });
  const groups = docs => { const map = new Map(); for (const doc of docs) { const key = identity(doc); map.set(key, [...(map.get(key) || []), doc]); } return map; };
  const a = groups([...source, ...thirdSource.map(third)]), b = groups([...target, ...thirdTarget.map(third)]), rows = [];
  const resolutions = await db.collection('inventory_reconciliations').find({ source_year: sourceYear, target_year: targetYear, kind: 'resolution' }).toArray();
  const resolved = new Map(resolutions.map(r => [r.key, r]));
  const add = (type, key, previous, current, detail) => {
    const id = `${type}:${key}`;
    rows.push({ key: id, type, previous: previous ? app(previous) : null, current: current ? app(current) : null, detail, status: resolved.get(id)?.status || 'Pending Review', resolution: resolved.get(id) ? app(resolved.get(id)) : null });
  };
  for (const [label, docs] of [['source', [...source, ...thirdSource]], ['target', [...target, ...thirdTarget]]]) {
    for (const field of ['asset_id','serial_number']) {
      const identifiers = new Map();
      for (const doc of docs) {
        const value = String(doc[field] || '').trim().toUpperCase();
        if (value) identifiers.set(value, [...(identifiers.get(value) || []), doc]);
      }
      for (const [value, matches] of identifiers) if (matches.length > 1) add('Potential duplicate', `${label}:${field}:${value}`, label === 'source' ? matches[0] : null, label === 'target' ? matches[0] : null, `${matches.length} records share this ${field} in the ${label} year.`);
    }
  }
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const left = a.get(key) || [], right = b.get(key) || [];
    if (left.length > 1 || right.length > 1) { add('Potential duplicate', key, left[0], right[0], 'Repeated asset or serial identifier requires review.'); continue; }
    const p = left[0], c = right[0];
    if (!c) { add('Unregistered', key, p, null, 'Previous record has no matching registration. Verify physical presence.'); if (['in_use','maintenance','rentals'].includes(p.status)) add('Outstanding', key, p, null, `Previous status: ${p.status}`); continue; }
    if (!p) { add('New', key, null, c, 'No matching previous record.'); continue; }
    for (const [field, type] of [['name','Specification'], ['quantity','Quantity'], ['condition','Condition'], ['status','Status'], ['location','Location'], ['ownership_type','Ownership'], ['assigned_to','Assignment'], ['category','Category'], ['manufacturer','Manufacturer'], ['model','Model'], ['size_thread','Specification'], ['material','Specification']]) {
      if ((p[field] ?? '') !== (c[field] ?? '')) add(type, `${key}:${field}`, p, c, `${field}: ${p[field] ?? 'Not recorded'} → ${c[field] ?? 'Not recorded'}`);
    }
  }
  const progress = { total: rows.length, resolved: rows.filter(r => ['Resolved','Dismissed','Verified'].includes(r.status)).length };
  if (targetYear === inventoryYearAt()) {
    for (const type of ['Unregistered','Quantity','Potential duplicate','Outstanding']) {
      if (rows.some(r => r.type === type)) await notifyReconciliation(db, targetYear, type, `${type} records require annual review.`);
    }
  }
  return { sourceYear, targetYear, rows, progress, sourceCount: source.length + thirdSource.length, targetCount: target.length + thirdTarget.length, sourceQuantity: [...source, ...thirdSource.map(third)].reduce((n,t) => n + Number(t.quantity || 0),0), targetQuantity: [...target, ...thirdTarget.map(third)].reduce((n,t) => n + Number(t.quantity || 0),0) };
}

export async function auditInventoryComparison(sourceYear, targetYear, actor) {
  const { db } = await database();
  await db.collection('audit_logs').insertOne({ user_id: actor, action: 'READ', table_name: 'inventory_reconciliations', record_id: `${sourceYear}:${targetYear}`, new_values: { source_year: sourceYear, target_year: targetYear }, created_at: new Date() });
}

export async function outstandingInventoryRequests(year) {
  const { db } = await database();
  const records = await db.collection('tool_requests').find({ $and: [yearScope(year), { $or: [{ status: 'pending' }, { movement_type: 'outgoing', status: { $in: ['approved','completed'] } }] }] }).toArray();
  const returns = await db.collection('tool_requests').find({ return_of_request_id: { $in: records.map(r => r._id.toString()) }, status: { $ne: 'rejected' } }).toArray();
  const returned = new Map();
  for (const r of returns.filter(r => ['approved','completed','pending'].includes(r.status))) {
    const byTool = returned.get(r.return_of_request_id) || new Map();
    for (const item of r.items?.length ? r.items : [{ tool_id: r.tool_id, quantity: r.quantity }]) {
      const prior = byTool.get(item.tool_id) || { quantity: 0, orders: [] };
      byTool.set(item.tool_id, { quantity: prior.quantity + Number(item.quantity || 0), orders: [...prior.orders, ...(item.work_order_numbers || (item.work_order_number ? [item.work_order_number] : []))] });
    }
    returned.set(r.return_of_request_id, byTool);
  }
  return records.map(r => {
    const byTool = returned.get(r._id.toString()) || new Map();
    const remaining_items = (r.items?.length ? r.items : [{ tool_id: r.tool_id, tool_name: r.tool_name, quantity: r.quantity }]).map(item => {
      const prior = byTool.get(item.tool_id) || { quantity: 0, orders: [] };
      return { ...item, quantity: Math.max(0, Number(item.quantity || 0) - prior.quantity), work_order_numbers: (item.work_order_numbers || (item.work_order_number ? [item.work_order_number] : [])).filter(wo => !prior.orders.includes(wo)) };
    }).filter(item => item.quantity > 0);
    return { ...app(r), remaining_items, outstanding: r.status === 'pending' ? Number(r.quantity || 0) : remaining_items.reduce((n,item) => n + item.quantity, 0) };
  }).filter(r => r.outstanding > 0);
}

/** Reissue a pending request explicitly against verified current records. The original stays linked. */
export async function reissueInventoryRequest(id, actor, reason) {
  const year = inventoryYearAt();
  const { db, client, mongodb } = await database();
  const newId = new mongodb.ObjectId();
  await client.withSession(session => session.withTransaction(async () => {
    const original = await db.collection('tool_requests').findOne({ _id: new mongodb.ObjectId(id), status: 'pending', movement_type: 'outgoing' }, { session });
    const originalYear = original?.inventory_year ?? (original?.created_at && inventoryYearAt(original.created_at));
    if (!original || !originalYear || originalYear >= year) throw new Error('Select a historical pending outgoing request');
    const items = original.items?.length ? original.items : [{ tool_id: original.tool_id, tool_name: original.tool_name, quantity: original.quantity }];
    const mapped = [];
    for (const item of items) {
      const tool = await findLinkedInventoryTool(item.tool_id, year, session);
      if (!tool || Number(tool.quantity) < Number(item.quantity)) throw new Error('Carry forward sufficient verified stock for every item first');
      const available = tool.work_order_numbers || [];
      if ((item.work_order_numbers || []).some(wo => !available.includes(wo))) throw new Error('Work orders must be verified on the carried record');
      mapped.push({ ...item, tool_id: tool._id.toString() });
    }
    const now = new Date();
    const { _id, ...fields } = original;
    await db.collection('tool_requests').insertOne({ ...fields, _id: newId, ref_number: `SEG/REISSUED-${newId.toString()}`, inventory_year: year, items: mapped, tool_id: mapped[0].tool_id, status: 'pending', original_request_id: id, reissued_by: actor, created_at: now, updated_at: now }, { session });
    const claimed = await db.collection('tool_requests').updateOne({ _id, status: 'pending' }, { $set: { status: 'rejected', superseded_by: newId.toString(), resolution_reason: reason, updated_at: now } }, { session });
    if (claimed.matchedCount !== 1) throw new Error('Request already processed');
    await db.collection('audit_logs').insertOne({ user_id: actor, action: 'UPDATE', table_name: 'tool_requests', record_id: id, old_values: { status: 'pending' }, new_values: { status: 'rejected', superseded_by: newId.toString(), inventory_year: year, reason }, created_at: now }, { session });
  }));
}

export async function resolveInventoryDiscrepancy(sourceYear, targetYear, key, status, reason, actor, disposition) {
  const { db } = await database();
  const comparison = await compareInventoryYears(sourceYear, targetYear);
  if (!comparison.rows.some(row => row.key === key)) throw new Error('Discrepancy no longer exists');
  const now = new Date();
  const id = `${sourceYear}:${targetYear}:${key}`;
  await db.collection('inventory_reconciliations').updateOne({ _id: id }, { $set: {
    source_year: sourceYear, target_year: targetYear, kind: 'resolution', key, status, reason, disposition, resolved_by: actor, resolved_at: now,
  }, $setOnInsert: { created_at: now } }, { upsert: true });
  await db.collection('audit_logs').insertOne({ user_id: actor, action: 'UPDATE', table_name: 'inventory_reconciliations', record_id: id, new_values: { status, reason, disposition, source_year: sourceYear, target_year: targetYear }, created_at: now });
  if (comparison.rows.every(row => row.key === key ? ['Verified','Resolved','Dismissed'].includes(status) : ['Verified','Resolved','Dismissed'].includes(row.status))) await notifyReconciliation(db, targetYear, 'completed', 'Annual reconciliation review is complete.');
}

export async function carryForwardInventory(ids, targetYear, actor, reason) {
  if (targetYear !== inventoryYearAt()) throw new Error('Carry-forward is only available to the active year');
  const { db, client, mongodb } = await database();
  const { createHash } = await import('node:crypto');
  const results = [];
  await client.withSession(session => session.withTransaction(async () => {
    for (const entry of ids) {
      const original = await db.collection('tools').findOne({ _id: new mongodb.ObjectId(entry.id) }, { session });
      const thirdParty = !original;
      const source = original || await db.collection('third_party_tools').findOne({ _id: new mongodb.ObjectId(entry.id) }, { session });
      const originalYear = source?.inventory_year ?? (source?.created_at && inventoryYearAt(source.created_at));
      if (!originalYear || originalYear >= targetYear) throw new Error('Select a historical tool with a known year');
      const collection = db.collection(thirdParty ? 'third_party_tools' : 'tools');
      const identityKey = identity(source);
      const identityField = source.asset_id ? { asset_id: source.asset_id } : source.serial_number ? { serial_number: source.serial_number } : {};
      if (await collection.findOne({ $and: [yearScope(targetYear), { $or: [{ inventory_identity: identityKey }, { previous_inventory_record_id: source._id.toString() }, ...(Object.keys(identityField).length ? [identityField] : [])] }] }, { session })) throw new Error('Tool already registered for this year');
      if (thirdParty) {
        const identityFilter = source.asset_id ? { asset_id: source.asset_id } : source.serial_number ? { serial_number: source.serial_number } : { previous_inventory_record_id: source._id.toString() };
        if (await db.collection('third_party_tools').findOne({ ...yearScope(targetYear), ...identityFilter }, { session })) throw new Error('Tool already registered for this year');
        const quantity = entry.edits?.quantity;
        if (!Number.isInteger(quantity) || quantity < 0) throw new Error('Enter the physically verified quantity');
        const now = new Date();
        const stableId = new mongodb.ObjectId(createHash('sha256').update(`${targetYear}:third:${source._id}`).digest('hex').slice(0,24));
        const { _id, ...fields } = source;
        const serviceable = ['new','good','fair'].includes(source.condition);
        await db.collection('third_party_tools').insertOne({ ...fields, _id: stableId, inventory_year: targetYear, inventory_identity: identity(source), previous_inventory_record_id: _id.toString(), quantity_available: serviceable ? quantity : 0, quantity_issued: 0, quantity_quarantined: serviceable ? 0 : quantity, total_received: quantity, total_issued: 0, total_returned: 0, created_by: actor, created_at: now, updated_at: now }, { session });
        await db.collection('third_party_movements').insertOne({ inventory_year: targetYear, tool_id: stableId.toString(), action: 'receive', quantity, condition: source.condition, performed_by: actor, created_at: now, reason, previous_inventory_record_id: _id.toString() }, { session });
        await db.collection('audit_logs').insertOne({ user_id: actor, action: 'INSERT', table_name: 'third_party_tools', record_id: stableId.toString(), new_values: { inventory_year: targetYear, previous_inventory_record_id: _id.toString(), reason }, created_at: now }, { session });
        results.push(stableId.toString());
        continue;
      }
      const identityFilter = original.asset_id ? { asset_id: original.asset_id } : original.serial_number ? { serial_number: original.serial_number } : { previous_inventory_record_id: original._id.toString() };
      if (await db.collection('tools').findOne({ ...yearScope(targetYear), ...identityFilter }, { session })) throw new Error('Tool already registered for this year');
      const { _id, ...fields } = original;
      const permitted = ['quantity','condition','status','location','category','model','material','size_thread','ownership_type','assigned_to','manufacturer'];
      const edits = Object.fromEntries(Object.entries(entry.edits || {}).filter(([key]) => permitted.includes(key)));
      const now = new Date();
      const stableId = new mongodb.ObjectId(createHash('sha256').update(`${targetYear}:${identityKey}`).digest('hex').slice(0,24));
      const doc = { ...fields, ...edits, _id: stableId, inventory_year: targetYear, inventory_identity: identity(original), previous_inventory_record_id: _id.toString(), created_at: now, updated_at: now, created_by: actor, carried_forward_at: now };
      await db.collection('tools').insertOne(doc, { session });
      await db.collection('audit_logs').insertOne({ user_id: actor, action: 'INSERT', table_name: 'tools', record_id: doc._id.toString(), new_values: { inventory_year: targetYear, previous_inventory_record_id: _id.toString(), reason }, created_at: now }, { session });
      results.push(doc._id.toString());
    }
  }));
  return results;
}

export async function correctHistoricalInventory(id, year, changes, reason, actor) {
  if (year >= inventoryYearAt()) throw new Error('Select a historical year');
  const { db, client, mongodb } = await database();
  await client.withSession(session => session.withTransaction(async () => {
    const filter = { _id: new mongodb.ObjectId(id), ...yearScope(year) };
    let collection = db.collection('tools');
    let old = await collection.findOne(filter, { session });
    if (!old) { collection = db.collection('third_party_tools'); old = await collection.findOne(filter, { session }); }
    if (!old) throw new Error('Historical tool not found');
    if (collection.collectionName === 'third_party_tools') throw new Error('Third-party historical balances require a movement reconciliation');
    await collection.updateOne(filter, { $set: { ...changes, updated_at: new Date() } }, { session });
    await db.collection('audit_logs').insertOne({ user_id: actor, action: 'UPDATE', table_name: collection.collectionName, record_id: id, old_values: old, new_values: { ...changes, inventory_year: year, reason }, created_at: new Date() }, { session });
  }));
}

export async function closingReport(year, actor, approve = false) {
  if (year > inventoryYearAt()) throw new Error('Cannot close a future year');
  const { db, client } = await database();
  const id = `closing:${year}`;
  const existing = await db.collection('inventory_reconciliations').findOne({ _id: id });
  if (existing?.approved_at) return existing;
  if (approve && !existing) throw new Error('Generate a closing report before approving');
  if (approve) {
    await client.withSession(session => session.withTransaction(async () => {
      const result = await db.collection('inventory_reconciliations').updateOne({ _id: id, approved_at: { $exists: false } }, { $set: { approved_by: actor, approved_at: new Date() } }, { session });
      if (result.matchedCount) await db.collection('audit_logs').insertOne({ user_id: actor, action: 'UPDATE', table_name: 'inventory_reconciliations', record_id: id, new_values: { year, approved: true }, created_at: new Date() }, { session });
    }));
  } else {
    const [tools, third, requests] = await Promise.all([
      db.collection('tools').find(yearScope(year)).toArray(), db.collection('third_party_tools').find(yearScope(year)).toArray(),
      db.collection('tool_requests').find(yearScope(year)).toArray(),
    ]);
    const comparison = await compareInventoryYears(year - 1, year);
    const outstanding = await outstandingInventoryRequests(year);
    const sum = predicate => tools.filter(predicate).reduce((n,t) => n + Number(t.quantity || 0), 0);
    const summary = { registered: tools.length + third.length, available: sum(t => t.status === 'available') + third.reduce((n,t) => n + Number(t.quantity_available || 0),0), issued: sum(t => t.status === 'in_use' || t.status === 'rentals') + third.reduce((n,t) => n + Number(t.quantity_issued || 0),0), maintenance: sum(t => t.status === 'maintenance'), damaged: sum(t => t.condition === 'damaged'), unserviceable: sum(t => ['unserviceable','condemned'].includes(t.condition)), thirdParty: third.length, pendingRequests: requests.filter(r => r.status === 'pending').length, outstandingRequests: outstanding.filter(r => r.status !== 'pending').length, unresolvedDiscrepancies: comparison.progress.total - comparison.progress.resolved, reviewed: comparison.progress.resolved };
    await db.collection('inventory_reconciliations').updateOne({ _id: id, approved_at: { $exists: false } }, { $set: { kind: 'closing', year, summary, generated_by: actor, generated_at: new Date() } }, { upsert: !existing });
  }
  return db.collection('inventory_reconciliations').findOne({ _id: id });
}
