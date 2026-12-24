// @ts-nocheck
/** Third-party equipment custody, balances, and immutable movement history. */
import { AuditLogRepository } from '@/services/repositories';
import { NotificationRepository } from '@/services/repositories';
import { inventoryYearAt, yearScope } from '@/lib/inventoryYear';

const auditRepo = new AuditLogRepository();
const notificationRepo = new NotificationRepository();
const AVAILABLE_CONDITIONS = new Set(['new', 'good', 'fair']);
const conditionLabel = value => ({ new: 'New', good: 'Good', fair: 'Fair', damaged: 'Damaged', faulty: 'Faulty', needs_inspection: 'Needs inspection' }[value] || value || 'Not recorded');

async function database() {
  const { connectToDatabase, getClient, getDatabase } = await import('@/lib/mongodb');
  await connectToDatabase();
  return { client: getClient(), db: getDatabase(), mongodb: await import('mongodb') };
}

function objectId(mongodb, id) {
  try { return new mongodb.ObjectId(id); } catch { return null; }
}

async function writeAudit({ userId, action, recordId, oldValues, newValues, ipAddress }) {
  try {
    await auditRepo.insertOne({ user_id: userId, action, table_name: 'third_party_inventory', record_id: recordId, old_values: oldValues, new_values: newValues, ip_address: ipAddress });
  } catch (error) { console.error('Third-party inventory audit write failed:', error); }
}

export async function listThirdPartyInventory(year = inventoryYearAt()) {
  try {
    const { db } = await database();
    const [tools, movements, profiles] = await Promise.all([
      db.collection('third_party_tools').find(yearScope(year)).sort({ name: 1, created_at: -1 }).toArray(),
      db.collection('third_party_movements').find(yearScope(year)).sort({ created_at: -1 }).limit(2000).toArray(),
      db.collection('profiles').find({}, { projection: { full_name: 1, email: 1 } }).sort({ full_name: 1 }).toArray(),
    ]);
    const profileNames = new Map(profiles.map(profile => [profile._id.toString(), profile.full_name]));
    const toolMap = new Map(tools.map(tool => [tool._id.toString(), tool]));
    const app = docs => docs.map(({ _id, ...doc }) => ({ ...doc, id: _id.toString() }));
    return { success: true, data: {
      tools: app(tools),
      movements: app(movements).map(movement => {
        const tool = toolMap.get(movement.tool_id);
        return { ...movement, performed_by_name: profileNames.get(movement.performed_by) || 'Staff', tool_name: movement.tool_name || tool?.name || 'Equipment', tool_owner: movement.tool_owner || tool?.owner || '', size_thread: movement.size_thread ?? tool?.size_thread ?? '', material: movement.material ?? tool?.material ?? '', material_no: movement.material_no ?? tool?.material_no ?? '', part_number: movement.part_number ?? tool?.part_number ?? '' };
      }),
      staff: profiles.map(profile => ({ id: profile._id.toString(), full_name: profile.full_name, email: profile.email })),
    } };
  } catch (error) {
    console.error('List third-party inventory error:', error);
    return { success: false, error: 'Failed to load third-party inventory' };
  }
}

export async function registerThirdPartyEquipment(input, actorId, ipAddress) {
  try {
    const { client, db, mongodb } = await database();
    const now = new Date();
    const toolId = new mongodb.ObjectId();
    const moveId = new mongodb.ObjectId();
    const serviceable = AVAILABLE_CONDITIONS.has(input.condition);
    const tool = {
      _id: toolId, inventory_year: inventoryYearAt(), owner: input.owner.trim(), name: input.name.trim(), category: input.category, job_name: input.category === 'Job' ? input.job_name.trim() : '',
      size_thread: input.size_thread?.trim() || '', material: input.material?.trim() || '', model: input.model?.trim() || '',
      material_no: input.material_no?.trim() || '', part_number: input.part_number?.trim() || '', serial_number: input.serial_number?.trim() || '',
      work_order_numbers: (input.work_order_numbers || []).map(value => value.trim()),
      location: input.location?.trim() || '', vehicle_number: input.vehicle_number?.trim() || '', condition: input.condition, notes: input.notes?.trim() || '', description: input.description?.trim() || '',
      total_received: input.quantity, quantity_available: serviceable ? input.quantity : 0,
      quantity_issued: 0, quantity_quarantined: serviceable ? 0 : input.quantity,
      total_issued: 0, total_returned: 0, created_by: actorId, received_by: actorId,
      created_at: now, updated_at: now,
    };
    const movement = {
      _id: moveId, inventory_year: inventoryYearAt(), tool_id: toolId.toString(), action: 'receive', quantity: input.quantity,
      condition: input.condition, location: tool.location, notes: input.notes?.trim() || '',
      tool_name: tool.name, tool_owner: tool.owner, size_thread: tool.size_thread, material: tool.material, material_no: tool.material_no, part_number: tool.part_number,
      work_order_numbers: tool.work_order_numbers,
      performed_by: actorId, created_at: now,
    };
    await client.withSession(session => session.withTransaction(async () => {
      await db.collection('third_party_tools').insertOne(tool, { session });
      await db.collection('third_party_movements').insertOne(movement, { session });
    }));
    await writeAudit({ userId: actorId, action: 'INSERT', recordId: toolId.toString(), newValues: { ...tool, _id: toolId.toString() }, ipAddress });
    return { success: true, data: { ...tool, id: toolId.toString(), first_movement_id: moveId.toString() } };
  } catch (error) {
    console.error('Register third-party equipment error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Failed to receive equipment' };
  }
}

export async function updateThirdPartyDetails(id, input, actorId, ipAddress) {
  try {
    const { client, db, mongodb } = await database();
    const toolId = objectId(mongodb, id);
    if (!toolId) return { success: false, error: 'Invalid equipment selected' };
    let before;
    const changes = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : Array.isArray(value) ? value.map(item => item.trim()) : value]));
    if (changes.category !== 'Job') changes.job_name = '';
    await client.withSession(session => session.withTransaction(async () => {
      before = await db.collection('third_party_tools').findOne({ _id: toolId, ...yearScope(inventoryYearAt()) }, { session });
      if (!before) throw new Error('Equipment was not found');
      await db.collection('third_party_tools').updateOne({ _id: toolId }, { $set: { ...changes, updated_at: new Date() } }, { session });
      await db.collection('audit_logs').insertOne({ user_id: actorId, action: 'UPDATE', table_name: 'third_party_inventory', record_id: id, old_values: before, new_values: changes, ip_address: ipAddress || '', created_at: new Date() }, { session });
    }));
    return { success: true, data: { id, ...changes } };
  } catch (error) {
    console.error('Update third-party equipment error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Failed to update equipment' };
  }
}

export async function createThirdPartyMovement(input, actorId, ipAddress) {
  try {
    const { client, db, mongodb } = await database();
    const toolObjectId = objectId(mongodb, input.tool_id);
    if (!toolObjectId) return { success: false, error: 'Invalid equipment selected' };
    const now = new Date();
    const movementId = new mongodb.ObjectId();
    let movement;
    let oldValues;

    await client.withSession(session => session.withTransaction(async () => {
      const tools = db.collection('third_party_tools');
      const movements = db.collection('third_party_movements');
      const tool = await tools.findOne({ _id: toolObjectId, ...yearScope(inventoryYearAt()) }, { session });
      if (!tool) throw new Error('Equipment was not found');
      oldValues = { quantity_available: tool.quantity_available, quantity_issued: tool.quantity_issued, quantity_quarantined: tool.quantity_quarantined };
      const base = { _id: movementId, inventory_year: inventoryYearAt(), tool_id: input.tool_id, action: input.action, performed_by: actorId, tool_name: tool.name, tool_owner: tool.owner, size_thread: tool.size_thread, material: tool.material, material_no: tool.material_no, part_number: tool.part_number, created_at: now };
      let set = { updated_at: now };
      let inc = {};

      if (input.action === 'receive') {
        const serviceable = AVAILABLE_CONDITIONS.has(input.condition);
        inc = { total_received: input.quantity, quantity_available: serviceable ? input.quantity : 0, quantity_quarantined: serviceable ? 0 : input.quantity };
        set.condition = input.condition;
        if (input.location?.trim()) set.location = input.location.trim();
        movement = { ...base, quantity: input.quantity, condition: input.condition, location: input.location?.trim() || tool.location || '', notes: input.notes?.trim() || '' };
      } else if (input.action === 'issue') {
        if (tool.quantity_available < input.quantity) throw new Error(`Only ${tool.quantity_available} units are available`);
        const responsibleId = objectId(mongodb, input.responsible_user_id);
        const responsible = responsibleId ? await db.collection('profiles').findOne({ _id: responsibleId }, { projection: { full_name: 1 }, session }) : null;
        if (!responsible) throw new Error('Select a valid responsible staff member');
        inc = { quantity_available: -input.quantity, quantity_issued: input.quantity, total_issued: input.quantity };
        const returnExpected = input.return_expected ?? !!input.expected_return_date;
        movement = { ...base, quantity: input.quantity, issued_to: input.issued_to.trim(), responsible_user_id: input.responsible_user_id, responsible_user_name: responsible.full_name, issued_condition: input.condition, location: input.location?.trim() || tool.location || '', return_expected: returnExpected, expected_return_date: returnExpected && input.expected_return_date ? new Date(input.expected_return_date) : null, notes: input.notes?.trim() || '', returned_quantity: 0 };
      } else if (input.action === 'return') {
        const issueObjectId = objectId(mongodb, input.issue_movement_id);
        if (!issueObjectId) throw new Error('Invalid sign-out record selected');
        const issue = await movements.findOne({ _id: issueObjectId, tool_id: input.tool_id, action: 'issue' }, { session });
        if (!issue) throw new Error('Sign-out record was not found');
        const returns = await movements.aggregate([
          { $match: { tool_id: input.tool_id, action: 'return', issue_movement_id: input.issue_movement_id } },
          { $group: { _id: null, quantity: { $sum: '$quantity' } } },
        ], { session }).toArray();
        const alreadyReturned = Number(returns[0]?.quantity || 0);
        const outstanding = Number(issue.quantity) - alreadyReturned;
        if (input.quantity > outstanding) throw new Error(`Only ${outstanding} units remain outstanding on this sign-out`);
        const serviceable = AVAILABLE_CONDITIONS.has(input.condition);
        inc = { quantity_issued: -input.quantity, total_returned: input.quantity, quantity_available: serviceable ? input.quantity : 0, quantity_quarantined: serviceable ? 0 : input.quantity };
        set.condition = input.condition;
        if (input.location?.trim()) set.location = input.location.trim();
        movement = { ...base, issue_movement_id: input.issue_movement_id, quantity: input.quantity, condition: input.condition, location: input.location?.trim() || tool.location || '', issued_to: issue.issued_to, responsible_user_id: issue.responsible_user_id, responsible_user_name: issue.responsible_user_name, notes: input.notes?.trim() || '' };
      } else if (input.action === 'assess') {
        if (tool.quantity_quarantined < input.quantity) throw new Error(`Only ${tool.quantity_quarantined} units are awaiting assessment`);
        const serviceable = input.assessment === 'serviceable';
        inc = { quantity_quarantined: -input.quantity, quantity_available: serviceable ? input.quantity : 0 };
        set.condition = input.assessment;
        movement = { ...base, quantity: input.quantity, assessment: input.assessment, condition: input.assessment, notes: input.notes?.trim() || '' };
      } else if (input.action === 'adjust') {
        const availableAfter = Number(tool.quantity_available) + input.quantity;
        if (availableAfter < 0) throw new Error('Adjustment cannot make available stock negative');
        inc = { quantity_available: input.quantity };
        movement = { ...base, quantity: input.quantity, reason: input.reason.trim(), notes: input.reason.trim() };
      }

      const updated = await tools.updateOne({ _id: toolObjectId }, { $inc: inc, $set: set }, { session });
      if (updated.matchedCount !== 1) throw new Error('Equipment balance could not be updated');
      await movements.insertOne(movement, { session });
    }));

    await writeAudit({ userId: actorId, action: 'UPDATE', recordId: input.tool_id, oldValues, newValues: { ...movement, _id: movementId.toString() }, ipAddress });
    return { success: true, data: { ...movement, id: movementId.toString() } };
  } catch (error) {
    console.error('Third-party movement error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Failed to record equipment movement' };
  }
}

/** Called by Vercel Cron once a day; emits one in-app alert per overdue issue. */
export async function notifyOverdueThirdPartyIssues() {
  const { db } = await database();
  const now = new Date();
  const [issues, returns] = await Promise.all([
    db.collection('third_party_movements').find({ action: 'issue', expected_return_date: { $lt: now } }).toArray(),
    db.collection('third_party_movements').aggregate([{ $match: { action: 'return' } }, { $group: { _id: '$issue_movement_id', quantity: { $sum: '$quantity' } } }]).toArray(),
  ]);
  const returnedByIssue = new Map(returns.map(record => [record._id, record.quantity]));
  let created = 0;
  for (const issue of issues) {
    const outstanding = Number(issue.quantity) - Number(returnedByIssue.get(issue._id.toString()) || 0);
    if (outstanding <= 0 || !issue.responsible_user_id) continue;
    const duplicate = await db.collection('notifications').findOne({ type: 'third_party_equipment_overdue', related_id: issue._id.toString() });
    if (duplicate) continue;
    await notificationRepo.insertOne({
      recipient_id: issue.responsible_user_id,
      sender_name: 'SenExpert Inventory',
      type: 'third_party_equipment_overdue',
      title: 'Third-party equipment overdue',
      message: `${outstanding} ${issue.tool_name || 'equipment'} unit(s) issued to ${issue.issued_to} are past their expected return date.`,
      link: '/dashboard/third-party-inventory', related_id: issue._id.toString(), is_read: false,
    });
    created++;
  }
  return { success: true, created };
}
