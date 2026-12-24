// @ts-nocheck
/**
 * Tools Service — Server-only
 *
 * Domain operations over the repository layer.
 * All audit-log coordination stays here (repositories are pure data access).
 */
import type {
  Tool, ToolInsert, ToolUpdate, ToolRequest, Maintenance,
  Alert, FinancialRequest, AuditLog, ToolStatus, ToolRequestStatus,
  MaintenanceStatus, AlertType,
} from '@/lib/database.types';
import { inventoryYearAt, yearScope } from '@/lib/inventoryYear';
import { inventoryIdentity } from '@/lib/inventoryIdentity';

import {
  ToolRepository,
  ToolRequestRepository,
  FinancialRequestRepository,
  MaintenanceRepository,
  AlertRepository,
  AuditLogRepository,
  UserRepository,
  NotificationRepository,
} from './repositories';

// ───────── Notification helpers ─────────

/**
 * Create notifications for all users with given roles.
 */
async function notifyRoles(roles: string[], notification: {
  sender_id?: string;
  sender_name?: string;
  type: string;
  title: string;
  message: string;
  link?: string;
  related_id?: string;
}) {
  try {
    const users = await userRepo.findAll({ role: { $in: roles }, is_active: true });
    for (const u of users) {
      await notificationRepo.insertOne({
        recipient_id: u.id,
        sender_id: notification.sender_id,
        sender_name: notification.sender_name,
        type: notification.type,
        title: notification.title,
        message: notification.message,
        link: notification.link,
        related_id: notification.related_id,
        is_read: false,
      });
    }
  } catch (error) {
    console.error('Failed to send role notifications:', error);
  }
}

/**
 * Create a notification for a single user.
 */
async function notifyUser(recipientId: string, notification: {
  sender_id?: string;
  sender_name?: string;
  type: string;
  title: string;
  message: string;
  link?: string;
  related_id?: string;
}) {
  try {
    await notificationRepo.insertOne({
      recipient_id: recipientId,
      sender_id: notification.sender_id,
      sender_name: notification.sender_name,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      link: notification.link,
      related_id: notification.related_id,
      is_read: false,
    });
  } catch (error) {
    console.error('Failed to send user notification:', error);
  }
}

// ───────── Shared instances ─────────
const toolRepo = new ToolRepository();
const toolRequestRepo = new ToolRequestRepository();
const financialRequestRepo = new FinancialRequestRepository();
const maintenanceRepo = new MaintenanceRepository();
const alertRepo = new AlertRepository();
const auditRepo = new AuditLogRepository();
const userRepo = new UserRepository();
const notificationRepo = new NotificationRepository();

// ───────── Audit log helper ─────────

async function logAuditEvent(params: {
  userId?: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  tableName: string;
  recordId?: string;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  ipAddress?: string;
}) {
  try {
    await auditRepo.insertOne({
      user_id: params.userId,
      action: params.action,
      table_name: params.tableName,
      record_id: params.recordId,
      old_values: params.oldValues,
      new_values: params.newValues,
      ip_address: params.ipAddress,
    });
  } catch (error) {
    console.error('Failed to log audit event:', error);
  }
}

// ============================================
// TOOLS CRUD
// ============================================

export async function getTools(filters?: {
  inventory_year?: number;
  category?: string;
  status?: string;
  location?: string;
  size_thread?: string;
  material?: string;
  search?: string;
  lowStock?: boolean;
  created_by?: string;
  created_after?: string;
}): Promise<{ success: boolean; data?: Tool[]; error?: string }> {
  try {
    const { data } = await toolRepo.findAllFiltered(filters);
    return { success: true, data: data as any };
  } catch (error) {
    console.error('Get tools error:', error);
    return { success: false, error: 'Failed to fetch tools' };
  }
}

export async function getToolQuantityTotalsByName(scope?: {
  inventory_year?: number;
  created_by?: string;
  created_after?: string;
}): Promise<{ success: boolean; data?: Array<{ name: string; quantity: number }>; error?: string }> {
  try {
    const data = await toolRepo.getQuantityTotalsByName(scope);
    return { success: true, data };
  } catch (error) {
    console.error('Get tool quantity totals error:', error);
    return { success: false, error: 'Failed to fetch tool quantity totals' };
  }
}

export async function getToolsPaginated(filters?: {
  inventory_year?: number;
  category?: string;
  status?: string;
  location?: string;
  size_thread?: string;
  material?: string;
  search?: string;
  page?: number;
  limit?: number;
  sort?: string;
  lowStock?: boolean;
  created_by?: string;
  created_after?: string;
}): Promise<{ success: boolean; data?: Tool[]; total?: number; error?: string }> {
  try {
    const { data, total } = await toolRepo.findAllFiltered(filters);
    return { success: true, data: data as any, total };
  } catch (error) {
    console.error('Get tools paginated error:', error);
    return { success: false, error: 'Failed to fetch tools' };
  }
}

export async function getToolById(id: string): Promise<{ success: boolean; data?: Tool; error?: string }> {
  try {
    const tool = await toolRepo.findById(id);
    if (!tool) return { success: false, error: 'Tool not found' };
    return { success: true, data: tool as any };
  } catch (error) {
    console.error('Get tool error:', error);
    return { success: false, error: 'Failed to fetch tool' };
  }
}

export async function createTool(tool: ToolInsert, actingUserId?: string, ipAddress?: string): Promise<{ success: boolean; data?: Tool; error?: string }> {
  try {
    const qty = tool.quantity ?? 1;
    const workOrders = (tool.work_order_numbers || (tool.work_order_number ? [tool.work_order_number] : [])).map(value => value.trim()).filter(Boolean);
    if (workOrders.length > qty || new Set(workOrders).size !== workOrders.length) return { success: false, error: 'Enter no more than one unique work order number per unit' };
    const identity = tool.asset_id?.trim() || tool.serial_number?.trim() ? inventoryIdentity(tool) : undefined;
    if (identity) {
      const collection = await toolRepo.getCollection();
      const existing = await collection.findOne({ $and: [yearScope(inventoryYearAt()), { $or: [{ inventory_identity: identity }, ...(tool.asset_id ? [{ asset_id: { $regex: '^' + tool.asset_id.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', $options: 'i' } }] : [{ serial_number: { $regex: '^' + tool.serial_number.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', $options: 'i' } }])] }] });
      if (existing) return { success: false, error: 'This asset or serial number is already registered for the year' };
    }
    const newTool = await toolRepo.insertOne({
      inventory_year: inventoryYearAt(),
      ...(identity ? { inventory_identity: identity } : {}),
      asset_id: tool.asset_id?.trim(), serial_number: tool.serial_number?.trim(), manufacturer: tool.manufacturer,
      condition: tool.condition || 'unverified', ownership_type: tool.ownership_type || 'company', assigned_to: tool.assigned_to,
      name: tool.name,
      work_order_number: '',
      work_order_numbers: workOrders,
      size_thread: tool.size_thread,
      material: typeof tool.material === 'string' && tool.material.toUpperCase() === 'L-80' ? 'L80' : typeof tool.material === 'string' && tool.material.toUpperCase() === 'CR-L80' ? 'CHROME' : tool.material,
      model: tool.model,
      material_no: tool.material_no,
      part_number: tool.part_number,
      category: tool.category || 'Saleable',
      quantity: qty,
      initial_quantity: qty,
      min_quantity: tool.min_quantity,
      status: tool.status || 'available',
      location: tool.location,
      image_url: tool.image_url,
      description: tool.description,
      purchase_date: tool.purchase_date,
      purchase_price: tool.purchase_price,
      created_by: actingUserId || tool.created_by,
      received_from: tool.received_from,
      received_by: tool.received_by,
      vehicle_number: tool.vehicle_number,
    });

    await logAuditEvent({
      userId: actingUserId,
      action: 'INSERT',
      tableName: 'tools',
      recordId: newTool.id,
      newValues: tool as any,
      ipAddress,
    });

    return { success: true, data: newTool as any };
  } catch (error) {
    console.error('Create tool error:', error);
    return { success: false, error: 'Failed to create tool' };
  }
}

export async function updateTool(id: string, updates: ToolUpdate, actingUserId?: string, ipAddress?: string): Promise<{ success: boolean; data?: Tool; error?: string }> {
  try {
    // Capture old values BEFORE the update for audit logging
    const oldTool = await toolRepo.findById(id).catch(() => null) as any;
    if (!oldTool || (oldTool.inventory_year ?? (oldTool.created_at && inventoryYearAt(new Date(oldTool.created_at)))) !== inventoryYearAt()) return { success: false, error: 'Historical tools require a controlled correction' };

    // Never allow initial_quantity to be changed via update
    const { initial_quantity, ...safeUpdates } = updates as any;
    if (safeUpdates.work_order_numbers) {
      safeUpdates.work_order_numbers = safeUpdates.work_order_numbers.map((value: string) => value.trim()).filter(Boolean);
      if (safeUpdates.quantity !== undefined && safeUpdates.work_order_numbers.length > safeUpdates.quantity) return { success: false, error: 'Work order numbers cannot exceed the tool quantity' };
      if (new Set(safeUpdates.work_order_numbers).size !== safeUpdates.work_order_numbers.length) return { success: false, error: 'Work order numbers must be unique' };
    }
    if (typeof safeUpdates.material === 'string' && safeUpdates.material.toUpperCase() === 'L-80') safeUpdates.material = 'L80';
    if (typeof safeUpdates.material === 'string' && safeUpdates.material.toUpperCase() === 'CR-L80') safeUpdates.material = 'CHROME';
    const result = await toolRepo.updateWithAutoDelete(id, safeUpdates);

    if (result.error) return { success: false, error: result.error };

    await logAuditEvent({
      userId: actingUserId,
      action: 'UPDATE',
      tableName: 'tools',
      recordId: id,
      oldValues: oldTool,
      newValues: updates as any,
      ipAddress,
    });

    return { success: true, data: result.data as any };
  } catch (error) {
    console.error('Update tool error:', error);
    return { success: false, error: 'Failed to update tool' };
  }
}

export async function deleteTool(id: string, actingUserId?: string, ipAddress?: string): Promise<{ success: boolean; error?: string }> {
  try {
    const existing = await toolRepo.findById(id);
    if (!existing || (existing.inventory_year ?? (existing.created_at && inventoryYearAt(new Date(existing.created_at)))) !== inventoryYearAt()) return { success: false, error: 'Historical tools cannot be deleted' };
    const oldTool = await toolRepo.deleteOneWithDoc(id);
    if (!oldTool) return { success: false, error: 'Tool not found' };

    await logAuditEvent({
      userId: actingUserId,
      action: 'DELETE',
      tableName: 'tools',
      recordId: id,
      oldValues: oldTool as any,
      ipAddress,
    });

    return { success: true };
  } catch (error) {
    console.error('Delete tool error:', error);
    return { success: false, error: 'Failed to delete tool' };
  }
}

export async function getCategories(filters?: { created_by?: string; created_after?: string; inventory_year?: number }): Promise<{ success: boolean; data?: string[]; error?: string }> {
  try {
    const categories = await toolRepo.getCategories(filters);
    return { success: true, data: categories };
  } catch (error) {
    console.error('Get categories error:', error);
    return { success: false, error: 'Failed to fetch categories' };
  }
}

export async function getLocations(filters?: { created_by?: string; created_after?: string; inventory_year?: number }): Promise<{ success: boolean; data?: string[]; error?: string }> {
  try {
    const locations = await toolRepo.getLocations(filters);
    return { success: true, data: locations };
  } catch (error) {
    console.error('Get locations error:', error);
    return { success: false, error: 'Failed to fetch locations' };
  }
}

// ============================================
// TOOL REQUESTS
// ============================================

export async function getToolRequestById(id: string): Promise<{ success: boolean; data?: ToolRequest; error?: string }> {
  try {
    const data = await toolRequestRepo.findById(id);
    if (!data) return { success: false, error: 'Request not found' };
    return { success: true, data: data as any };
  } catch (error) {
    console.error('Get tool request error:', error);
    return { success: false, error: 'Failed to fetch tool request' };
  }
}

export async function getToolRequests(filters?: {
  inventory_year?: number;
  status?: string;
  movement_type?: string;
  requested_by?: string;
}): Promise<{ success: boolean; data?: ToolRequest[]; error?: string }> {
  try {
    const data = await toolRequestRepo.findAllFiltered(filters);
    return { success: true, data: data as any };
  } catch (error) {
    console.error('Get tool requests error:', error);
    return { success: false, error: 'Failed to fetch tool requests' };
  }
}

export async function createToolRequest(request: {
  tool_id?: string;
  movement_type: 'incoming' | 'outgoing';
  transaction_type?: 'sold' | 'rented' | 'showcase';
  requested_by?: string;
  assigned_to?: string;
  quantity: number;
  notes?: string;
  location?: string;
  vehicle_no?: string;
  delivered_to?: string;
  delivered_by?: string;
  received_by?: string;
  received_from?: string;
  new_tool_data?: Record<string, unknown>;
  items?: Array<{
    tool_id: string;
    tool_name?: string;
    quantity: number;
    size_thread?: string;
    material?: string;
    model?: string;
    work_order_numbers?: string[];
    material_no?: string;
    part_number?: string;
    category?: string;
    location?: string;
  }>;
  return_of_request_id?: string;
}, actingUserId?: string, ipAddress?: string): Promise<{ success: boolean; data?: ToolRequest; error?: string }> {
  try {
    // Generate unique ref_number: SEG/XXXXXX
    const lastRef = await toolRequestRepo.findLastWithRef();
    let nextNum = 1;
    if (lastRef?.ref_number) {
      const match = String(lastRef.ref_number).match(/SEG\/(\d+)/);
      if (match) nextNum = parseInt(match[1], 10) + 1;
    }
    const ref_number = `SEG/${String(nextNum).padStart(6, '0')}`;

    const insertData: Record<string, unknown> = {
      inventory_year: inventoryYearAt(),
      ref_number,
      tool_id: request.tool_id || '',
      movement_type: request.movement_type,
      transaction_type: request.transaction_type,
      requested_by: actingUserId || request.requested_by || '',
      assigned_to: request.assigned_to,
      quantity: request.quantity || 1,
      status: 'pending',
      notes: request.notes,
      location: request.location,
      vehicle_no: request.vehicle_no,
      delivered_to: request.delivered_to,
      delivered_by: request.delivered_by,
      received_by: request.received_by,
      received_from: request.received_from,
      return_of_request_id: request.return_of_request_id,
      request_date: new Date().toISOString(),
    };

    // Store multi-tool items for outgoing requests
    if (request.movement_type === 'outgoing' && !request.items?.length) {
      const tool = request.tool_id ? await toolRepo.findById(request.tool_id) : null;
      if (!tool || (tool.inventory_year ?? (tool.created_at && inventoryYearAt(new Date(tool.created_at)))) !== inventoryYearAt()) return { success: false, error: 'Only active year tools can be requested' };
    }
    if (request.items && request.items.length > 0) {
      if (request.movement_type === 'outgoing') {
        for (const item of request.items) {
          const selectedWos = item.work_order_numbers || [];
          if (selectedWos.length > item.quantity || new Set(selectedWos).size !== selectedWos.length) {
            return { success: false, error: 'Work order selections must be unique and cannot exceed the item quantity' };
          }
          const inventoryTool = await toolRepo.findById(item.tool_id);
          if (!inventoryTool || (inventoryTool.inventory_year ?? (inventoryTool.created_at && inventoryYearAt(new Date(inventoryTool.created_at)))) !== inventoryYearAt()) return { success: false, error: 'Only active year tools can be requested' };
          if (!inventoryTool || inventoryTool.quantity < item.quantity) return { success: false, error: `Insufficient available inventory for ${item.tool_name || 'a selected tool'}` };
          const availableWos: string[] = inventoryTool.work_order_numbers || (inventoryTool.work_order_number ? [inventoryTool.work_order_number] : []);
          const requiredWos = Math.min(item.quantity, availableWos.length);
          if (selectedWos.length !== requiredWos || selectedWos.some(value => !availableWos.includes(value))) {
            return { success: false, error: `Select ${requiredWos} available work order number${requiredWos === 1 ? '' : 's'} for ${item.tool_name || inventoryTool.name}` };
          }
        }
      }
      insertData.items = request.items;
      insertData.tool_name = request.items.map(i => i.tool_name || i.tool_id).join(', ');
      insertData.quantity = request.items.reduce((sum, i) => sum + i.quantity, 0);
      // Use first item's tool_id for backward compat
      if (!insertData.tool_id) insertData.tool_id = request.items[0].tool_id;
    }

    // A return must be tied to an approved dispatch. Validate against the
    // remaining quantity so tools cannot be returned twice or from another dispatch.
    if (request.movement_type === 'incoming' && (request.return_of_request_id || request.transaction_type === 'rented')) {
      if (!request.return_of_request_id || !request.items?.length) {
        return { success: false, error: 'Select at least one tool from an approved dispatch' };
      }

      const { connectToDatabase, getDatabase } = await import('@/lib/mongodb');
      const mongodb = await import('mongodb');
      await connectToDatabase();
      const db = getDatabase();
      let sourceId: any;
      try { sourceId = new mongodb.ObjectId(request.return_of_request_id); } catch {
        return { success: false, error: 'Invalid rented dispatch selected' };
      }
      const source = await db.collection('tool_requests').findOne({
        _id: sourceId, movement_type: 'outgoing', status: { $in: ['approved', 'completed'] },
      });
      if (!source) return { success: false, error: 'The selected rented dispatch is not available for return' };

      const dispatched = source.items?.length
        ? source.items
        : source.tool_id ? [{ tool_id: source.tool_id, quantity: source.quantity }] : [];
      const returns = await db.collection('tool_requests').find({
        return_of_request_id: request.return_of_request_id,
        status: { $ne: 'rejected' },
      }).toArray();
      const alreadyReturning = new Map<string, number>();
      const returnedWorkOrders = new Map<string, Set<string>>();
      for (const priorReturn of returns) {
        const priorItems = priorReturn.items?.length
          ? priorReturn.items
          : priorReturn.tool_id ? [{ tool_id: priorReturn.tool_id, quantity: priorReturn.quantity }] : [];
        for (const item of priorItems) {
          alreadyReturning.set(item.tool_id, (alreadyReturning.get(item.tool_id) || 0) + Number(item.quantity || 0));
          const returnedSet = returnedWorkOrders.get(item.tool_id) || new Set<string>();
          (item.work_order_numbers || (item.work_order_number ? [item.work_order_number] : [])).forEach((value: string) => returnedSet.add(value));
          returnedWorkOrders.set(item.tool_id, returnedSet);
        }
      }
      for (const item of request.items) {
        const dispatchedItem = dispatched.find((candidate: any) => candidate.tool_id === item.tool_id);
        const remaining = Number(dispatchedItem?.quantity || 0) - (alreadyReturning.get(item.tool_id) || 0);
        if (!dispatchedItem || item.quantity > remaining) {
          return { success: false, error: 'One or more return quantities exceed the outstanding rented quantity' };
        }
        const dispatchedWos = dispatchedItem.work_order_numbers || (dispatchedItem.work_order_number ? [dispatchedItem.work_order_number] : []);
        const availableWos = dispatchedWos.filter((value: string) => !returnedWorkOrders.get(item.tool_id)?.has(value));
        const selectedWos = item.work_order_numbers || [];
        const requiredWos = Math.min(Number(item.quantity), availableWos.length);
        if (selectedWos.length !== requiredWos || new Set(selectedWos).size !== selectedWos.length || selectedWos.some((value: string) => !availableWos.includes(value))) {
          return { success: false, error: 'Select valid work orders for the quantity being returned' };
        }
      }
    }

    // Store new_tool_data for incoming receipt requests
    if (request.new_tool_data) {
      insertData.new_tool_data = request.new_tool_data;
      insertData.transaction_type = 'receipt';
    }

    const newRequest = await toolRequestRepo.insertOne(insertData);

    await logAuditEvent({
      userId: actingUserId,
      action: 'INSERT',
      tableName: 'tool_requests',
      recordId: newRequest.id,
      newValues: request as any,
      ipAddress,
    });

    // Await delivery so approval notifications are reliably persisted before
    // the request API responds (important in serverless runtimes).
    await notifyRoles(['super_admin', 'admin', 'dev'], {
      sender_id: actingUserId,
      type: 'tool_request_created',
      title: 'New Tool Request',
      message: `A new tool request has been submitted and needs approval.`,
      link: '/dashboard/approvals',
      related_id: newRequest.id,
    });

    return { success: true, data: newRequest as any };
  } catch (error) {
    console.error('Create tool request error:', error);
    return { success: false, error: 'Failed to create tool request' };
  }
}

export async function updateToolRequestStatus(
  id: string,
  status: 'approved' | 'rejected' | 'completed',
  approved_by?: string,
  actingUserId?: string,
  ipAddress?: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const oldRequest = await toolRequestRepo.findById(id);
    if (!oldRequest) return { success: false, error: 'Request not found' };

    // Validate status transitions
    const currentStatus = oldRequest.status as ToolRequestStatus;
    const validTransitions: Record<ToolRequestStatus, ToolRequestStatus[]> = {
      pending: ['approved', 'rejected'],
      approved: ['completed'],
      rejected: [],
      completed: [],
    };

    if (!validTransitions[currentStatus]?.includes(status)) {
      return {
        success: false,
        error: `Invalid status transition: cannot change from '${currentStatus}' to '${status}'`,
      };
    }

    const { connectToDatabase, getClient, getDatabase } = await import('@/lib/mongodb');
    const mongodb = await import('mongodb');
    await connectToDatabase();
    const client = getClient();
    const db = getDatabase();
    const requestId = new mongodb.ObjectId(id);
    const now = new Date();

    await client.withSession(async (session) => {
      await session.withTransaction(async () => {
        const updates: Record<string, any> = { status, updated_at: now };
        if (status === 'approved') {
          updates.approved_by = actingUserId || approved_by;
          updates.approved_at = now;
        } else if (status === 'completed') {
          updates.completed_at = now;
        }

        // Claim the pending/approved request inside the transaction before any stock changes.
        const expectedStatus = status === 'completed' ? 'approved' : 'pending';
        const claimed = await db.collection('tool_requests').updateOne(
          { _id: requestId, status: expectedStatus },
          { $set: updates },
          { session },
        );
        if (claimed.matchedCount !== 1) throw new Error('Request was already processed');

        const rawItems = (oldRequest as any).items as Array<{ tool_id: string; quantity: number }> | undefined;
        const items = rawItems?.length ? rawItems : oldRequest.tool_id ? [{ tool_id: oldRequest.tool_id, quantity: oldRequest.quantity }] : [];

        if (status === 'approved' && oldRequest.movement_type === 'outgoing') {
          const requestYear = (oldRequest as any).inventory_year ?? inventoryYearAt(new Date(oldRequest.created_at));
          if (requestYear !== inventoryYearAt()) throw new Error('Historical requests require annual reconciliation before approval');
          for (const item of items) {
            let toolId: any;
            try { toolId = new mongodb.ObjectId(item.tool_id); } catch { throw new Error('Invalid tool in request'); }
            const selectedWos = (item as any).work_order_numbers || ((item as any).work_order_number ? [(item as any).work_order_number] : []);
            if (selectedWos.length > item.quantity || new Set(selectedWos).size !== selectedWos.length) throw new Error('Invalid work order selection');
            const currentTool = await db.collection('tools').findOne({ _id: toolId }, { session });
            if (!currentTool) throw new Error('Tool not found');
            if ((currentTool.inventory_year ?? (currentTool.created_at && inventoryYearAt(currentTool.created_at))) !== requestYear) throw new Error('Tool belongs to a different inventory year');
            const currentWos: string[] = Array.isArray(currentTool.work_order_numbers) ? currentTool.work_order_numbers : (currentTool.work_order_number ? [currentTool.work_order_number] : []);
            const requiredWos = Math.min(Number(item.quantity), currentWos.length);
            if (selectedWos.length !== requiredWos || selectedWos.some((workOrder: string) => !currentWos.includes(workOrder))) throw new Error('Work orders changed or no longer match the requested quantity');
            // The quantity predicate makes stock checks and decrements one atomic operation.
            const deducted = await db.collection('tools').updateOne(
              { _id: toolId, quantity: { $gte: item.quantity } },
              {
                $inc: { quantity: -item.quantity },
                // Normalize legacy scalar W/O fields into the array shape while removing selected units.
                $set: {
                  work_order_numbers: currentWos.filter((workOrder: string) => !selectedWos.includes(workOrder)),
                  work_order_number: '',
                  updated_at: now,
                },
              },
              { session },
            );
            if (deducted.matchedCount !== 1) throw new Error('Insufficient available inventory');
          }
        }

        if (status === 'approved' && oldRequest.movement_type === 'incoming' && oldRequest.return_of_request_id) {
          let sourceId: any;
          try { sourceId = new mongodb.ObjectId(oldRequest.return_of_request_id); } catch { throw new Error('Invalid outgoing transaction'); }
          // Serialize approvals against the same dispatch so concurrent returns cannot overfill it.
          const source = await db.collection('tool_requests').findOneAndUpdate(
            { _id: sourceId, movement_type: 'outgoing', status: { $in: ['approved', 'completed'] } },
            { $inc: { return_revision: 1 } }, { session, returnDocument: 'after' },
          );
          if (!source) throw new Error('Approved outgoing transaction not found');
          const sourceYear = source.inventory_year ?? (source.created_at && inventoryYearAt(source.created_at));
          if (!sourceYear) throw new Error('Original inventory year requires verification');
          const dispatched = source.items?.length ? source.items : [{ tool_id: source.tool_id, quantity: source.quantity }];
          const prior = await db.collection('tool_requests').find({ return_of_request_id: oldRequest.return_of_request_id, status: 'approved', _id: { $ne: requestId } }, { session }).toArray();
          const remaining = new Map<string, number>();
          for (const item of dispatched) remaining.set(item.tool_id, (remaining.get(item.tool_id) || 0) + Number(item.quantity));
          for (const record of prior) {
            const returned = record.items?.length ? record.items : [{ tool_id: record.tool_id, quantity: record.quantity }];
            for (const item of returned) remaining.set(item.tool_id, (remaining.get(item.tool_id) || 0) - Number(item.quantity));
          }
          for (const item of items) {
            const available = remaining.get(item.tool_id) || 0;
            if (item.quantity > available) throw new Error('Return quantity exceeds the outstanding quantity for this transaction');
            remaining.set(item.tool_id, available - item.quantity);
          }
          for (const item of items) {
            let toolId: any;
            try { toolId = new mongodb.ObjectId(item.tool_id); } catch { throw new Error('Invalid tool in request'); }
            if (sourceYear !== inventoryYearAt()) {
              // Cross-year returns require a verified carry-forward record. Keep the original dispatch intact.
              const { findLinkedInventoryTool } = await import('./annualInventoryService');
              const carried = await findLinkedInventoryTool(item.tool_id, inventoryYearAt(), session);
              if (!carried) throw new Error('Cross-year return requires an approved carry-forward of the original tool');
              toolId = carried._id;
            }
            const restored = await db.collection('tools').updateOne(
              { _id: toolId, ...yearScope(sourceYear === inventoryYearAt() ? sourceYear : inventoryYearAt()) },
              { $inc: { quantity: item.quantity }, ...(item.work_order_numbers?.length ? { $addToSet: { work_order_numbers: { $each: item.work_order_numbers } } } : {}), $set: { status: 'available', updated_at: now } },
              { session },
            );
            if (restored.matchedCount !== 1) throw new Error('Tool not found for return');
          }
        }

        if (status === 'approved' && oldRequest.new_tool_data && oldRequest.movement_type === 'incoming') {
          const incomingYear = (oldRequest as any).inventory_year ?? inventoryYearAt(new Date(oldRequest.created_at));
          if (incomingYear !== inventoryYearAt()) throw new Error('Historical receipts require reconciliation before approval');
          const toolData = oldRequest.new_tool_data as Record<string, unknown>;
          await db.collection('tools').insertOne({
            _id: new mongodb.ObjectId(),
            inventory_year: (oldRequest as any).inventory_year ?? inventoryYearAt(),
            name: toolData.name || '', work_order_number: '', work_order_numbers: Array.isArray(toolData.work_order_numbers) ? toolData.work_order_numbers : (toolData.work_order_number ? [toolData.work_order_number] : []),
            size_thread: toolData.size_thread || '', material: typeof toolData.material === 'string' && toolData.material.toUpperCase() === 'L-80' ? 'L80' : typeof toolData.material === 'string' && toolData.material.toUpperCase() === 'CR-L80' ? 'CHROME' : toolData.material || '', model: toolData.model || '',
            material_no: toolData.material_no || '', part_number: toolData.part_number || '',
            category: toolData.category || 'Saleable', quantity: toolData.quantity ? Number(toolData.quantity) : 1,
            initial_quantity: toolData.quantity ? Number(toolData.quantity) : 1,
            min_quantity: toolData.min_quantity ? Number(toolData.min_quantity) : 1,
            status: toolData.status || 'available', location: toolData.location || '', image_url: toolData.image_url || '',
            description: toolData.description || '', purchase_date: toolData.purchase_date || '',
            purchase_price: toolData.purchase_price ? Number(toolData.purchase_price) : 0,
            created_by: actingUserId || oldRequest.requested_by || '', received_from: toolData.received_from || '',
            received_by: toolData.received_by || '', vehicle_number: toolData.vehicle_number || '',
            created_at: now, updated_at: now,
          }, { session });
        }
      });
    });

    await logAuditEvent({
      userId: actingUserId,
      action: 'UPDATE',
      tableName: 'tool_requests',
      recordId: id,
      oldValues: oldRequest as any,
      newValues: { status, ...(approved_by && { approved_by }) },
      ipAddress,
    });

    // Notify the requester about status change
    if (oldRequest.requested_by && oldRequest.requested_by !== actingUserId) {
      const statusLabels = { approved: 'Approved', rejected: 'Rejected', completed: 'Completed' };
      await notifyUser(oldRequest.requested_by, {
        sender_id: actingUserId,
        type: `tool_request_${status}`,
        title: `Tool Request ${statusLabels[status] || status}`,
        message: `Your tool request has been ${status}.`,
        link: '/dashboard/requests',
        related_id: id,
      });
    }

    return { success: true };
  } catch (error) {
    console.error('Update tool request error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Failed to update tool request' };
  }
}

export async function getToolAttributeOptions(search?: string, scope?: { created_by?: string; created_after?: string; inventory_year?: number }) {
  try {
    return { success: true, data: await toolRepo.getAttributeOptions(search, scope) };
  } catch (error) {
    console.error('Get tool attribute options error:', error);
    return { success: false, error: 'Failed to fetch tool filter options' };
  }
}

/** Allow an approver to correct a pending request before its stock is committed. */
export async function editPendingToolRequest(
  id: string,
  changes: { items: Array<{ tool_id: string; tool_name?: string; quantity: number; size_thread?: string; material?: string; model?: string; work_order_numbers?: string[]; material_no?: string; part_number?: string; category?: string; location?: string }>; notes?: string; location?: string; vehicle_no?: string; delivered_to?: string; delivered_by?: string; received_by?: string; received_from?: string },
  actingUserId?: string,
  ipAddress?: string,
): Promise<{ success: boolean; data?: ToolRequest; error?: string }> {
  try {
    const oldRequest = await toolRequestRepo.findById(id);
    if (!oldRequest) return { success: false, error: 'Request not found' };
    if (oldRequest.status !== 'pending') return { success: false, error: 'Only pending requests can be edited' };
    if (oldRequest.movement_type !== 'outgoing') return { success: false, error: 'Only outgoing tool requests can be edited during approval' };
    const requestYear = (oldRequest as any).inventory_year ?? (oldRequest.created_at && inventoryYearAt(new Date(oldRequest.created_at)));
    if (requestYear !== inventoryYearAt()) return { success: false, error: 'Historical requests require controlled reissue' };

    const { connectToDatabase, getDatabase } = await import('@/lib/mongodb');
    const mongodb = await import('mongodb');
    await connectToDatabase();
    const db = getDatabase();
    let requestId: any;
    try { requestId = new mongodb.ObjectId(id); } catch { return { success: false, error: 'Invalid request ID' }; }

    const items = [] as any[];
    for (const item of changes.items) {
      let toolId: any;
      try { toolId = new mongodb.ObjectId(item.tool_id); } catch { return { success: false, error: 'Select a valid inventory tool for every item' }; }
      const tool = await db.collection('tools').findOne({ _id: toolId, quantity: { $gte: item.quantity }, ...yearScope(requestYear) });
      if (!tool) return { success: false, error: `Insufficient available inventory for ${item.tool_name || 'a selected tool'}` };
      const availableWos: string[] = Array.isArray(tool.work_order_numbers) ? tool.work_order_numbers : (tool.work_order_number ? [tool.work_order_number] : []);
      const selectedWos = item.work_order_numbers || ((item as any).work_order_number ? [(item as any).work_order_number] : []);
      if (selectedWos.length !== Math.min(item.quantity, availableWos.length) || new Set(selectedWos).size !== selectedWos.length || selectedWos.some(value => !availableWos.includes(value))) {
        return { success: false, error: `Update the work order selections for ${item.tool_name || tool.name}` };
      }
      items.push({ ...item, tool_name: item.tool_name || tool.name });
    }

    const now = new Date();
    const updated = await db.collection('tool_requests').findOneAndUpdate(
      { _id: requestId, status: 'pending' },
      { $set: {
        items,
        tool_id: items[0].tool_id,
        tool_name: items.map((item) => item.tool_name).join(', '),
        quantity: items.reduce((total, item) => total + item.quantity, 0),
        notes: changes.notes || '', location: changes.location || '', vehicle_no: changes.vehicle_no || '',
        delivered_to: changes.delivered_to || '', delivered_by: changes.delivered_by || '',
        received_by: changes.received_by || '', received_from: changes.received_from || '', updated_at: now,
      } },
      { returnDocument: 'after' },
    );
    if (!updated) return { success: false, error: 'Request was already processed' };

    await logAuditEvent({ userId: actingUserId, action: 'UPDATE', tableName: 'tool_requests', recordId: id, oldValues: oldRequest as any, newValues: changes as any, ipAddress });
    return { success: true, data: updated as any };
  } catch (error) {
    console.error('Edit tool request error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Failed to edit tool request' };
  }
}

// ============================================
// MAINTENANCE
// ============================================

export async function getMaintenanceRecords(filters?: {
  status?: string;
  tool_id?: string;
}): Promise<{ success: boolean; data?: Maintenance[]; error?: string }> {
  try {
    const data = await maintenanceRepo.findAllFiltered(filters);
    return { success: true, data: data as any };
  } catch (error) {
    console.error('Get maintenance error:', error);
    return { success: false, error: 'Failed to fetch maintenance records' };
  }
}

export async function createMaintenanceRecord(record: {
  tool_id?: string;
  tool_ids?: string[];
  maintenance_type: string;
  description: string;
  scheduled_date: string;
  notes?: string;
}, actingUserId?: string, ipAddress?: string): Promise<{ success: boolean; data?: Maintenance; error?: string }> {
  try {
    const toolIds = [...new Set(record.tool_ids?.length ? record.tool_ids : record.tool_id ? [record.tool_id] : [])];
    if (!toolIds.length) return { success: false, error: 'Select at least one tool' };

    // Validate every selection before writing any records.
    const tools = await Promise.all(toolIds.map(toolId => toolRepo.findById(toolId)));
    if (tools.some(tool => !tool)) return { success: false, error: 'One or more selected tools were not found' };

    const newRecords = await Promise.all(toolIds.map(toolId => maintenanceRepo.insertOne({
      tool_id: toolId, maintenance_type: record.maintenance_type, description: record.description,
      status: 'scheduled', scheduled_date: record.scheduled_date, notes: record.notes,
    })));
    await Promise.all(newRecords.map(newRecord => logAuditEvent({
      userId: actingUserId, action: 'INSERT', tableName: 'maintenance', recordId: newRecord.id,
      newValues: { ...record, tool_id: newRecord.tool_id } as any, ipAddress,
    })));

    return { success: true, data: newRecords[0] as any };
  } catch (error) {
    console.error('Create maintenance error:', error);
    return { success: false, error: 'Failed to create maintenance record' };
  }
}

export async function updateMaintenanceStatus(
  id: string,
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled',
  performed_by?: string,
  actingUserId?: string,
  ipAddress?: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const oldRecord = await maintenanceRepo.findById(id);

    const updates: Record<string, any> = { status };
    if (status === 'completed') {
      updates.completed_date = new Date().toISOString();
      updates.performed_by = performed_by;
    }

    const { matchedCount } = await maintenanceRepo.updateOneRaw(id, updates);
    if (!matchedCount) return { success: false, error: 'Maintenance record not found' };

    await logAuditEvent({
      userId: actingUserId,
      action: 'UPDATE',
      tableName: 'maintenance',
      recordId: id,
      oldValues: oldRecord as any,
      newValues: { status, ...(performed_by && { performed_by }) },
      ipAddress,
    });

    return { success: true };
  } catch (error) {
    console.error('Update maintenance error:', error);
    return { success: false, error: 'Failed to update maintenance record' };
  }
}

// ============================================
// ALERTS
// ============================================

export async function getAlerts(unreadOnly = false): Promise<{ success: boolean; data?: Alert[]; error?: string }> {
  try {
    const data = await alertRepo.findAllFiltered(unreadOnly);
    return { success: true, data: data as any };
  } catch (error) {
    console.error('Get alerts error:', error);
    return { success: false, error: 'Failed to fetch alerts' };
  }
}

export async function markAlertAsRead(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    const ok = await alertRepo.markAsRead(id);
    if (!ok) return { success: false, error: 'Alert not found' };
    return { success: true };
  } catch (error) {
    console.error('Mark alert error:', error);
    return { success: false, error: 'Failed to mark alert as read' };
  }
}

export async function createAlert(alert: {
  title: string;
  description?: string;
  type: AlertType;
  category?: string;
  tool_id?: string;
  created_by?: string;
}): Promise<{ success: boolean; data?: Alert; error?: string }> {
  try {
    const newAlert = await alertRepo.insertOne({
      title: alert.title,
      description: alert.description,
      type: alert.type,
      category: alert.category,
      tool_id: alert.tool_id,
      is_read: false,
      created_by: alert.created_by,
    });

    return { success: true, data: newAlert as any };
  } catch (error) {
    console.error('Create alert error:', error);
    return { success: false, error: 'Failed to create alert' };
  }
}

// ============================================
// DASHBOARD STATS
// ============================================

export async function getDashboardStats(): Promise<{
  success: boolean;
  data?: {
    totalTools: number;
    available: number;
    inUse: number;
    maintenance: number;
    lowStock: number;
    pendingRequests: number;
    upcomingMaintenance: number;
    pendingFinancialRequests: number;
    approvedFinancialRequests: number;
    totalFinancialAmount: number;
  };
  error?: string;
}> {
  try {
    const tools = await toolRepo.findRaw(yearScope(inventoryYearAt()));

    const totalTools = tools.reduce((sum: number, t: any) => sum + t.quantity, 0);
    const unitsWithStatus = (...statuses: string[]) => tools.filter((t: any) => statuses.includes(t.status)).reduce((sum: number, t: any) => sum + Number(t.quantity || 0), 0);
    const available = unitsWithStatus('available');
    const inUse = unitsWithStatus('in_use', 'rentals');
    const maintenance = unitsWithStatus('maintenance');
    const lowStock = tools.filter((t: any) => t.quantity <= (t.min_quantity || 1)).length;

    const pendingRequests = await toolRequestRepo.countDocuments({ $and: [yearScope(inventoryYearAt()), { status: 'pending' }] });

    const sevenDaysFromNow = new Date();
    sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7);
    const upcomingMaintenance = await maintenanceRepo.countDocuments({
      status: 'scheduled',
      scheduled_date: { $lte: sevenDaysFromNow.toISOString() },
    });

    const pendingFinancialRequests = await financialRequestRepo.countDocuments({ status: 'pending' });

    const approvedFinData = await financialRequestRepo.findAll({ status: 'approved' });
    const approvedFinancialRequests = approvedFinData.length;
    const totalFinancialAmount = approvedFinData.reduce((sum, r: any) => sum + Number(r.amount), 0);

    return {
      success: true,
      data: {
        totalTools, available, inUse, maintenance, lowStock,
        pendingRequests, upcomingMaintenance,
        pendingFinancialRequests, approvedFinancialRequests, totalFinancialAmount,
      },
    };
  } catch (error) {
    console.error('Get dashboard stats error:', error);
    return { success: false, error: 'Failed to fetch dashboard stats' };
  }
}

// ============================================
// FINANCIAL REQUESTS
// ============================================

export async function getFinancialRequests(filters?: {
  status?: string;
  requested_by?: string;
}): Promise<{ success: boolean; data?: FinancialRequest[]; error?: string }> {
  try {
    const data = await financialRequestRepo.findAllFiltered(filters);
    return { success: true, data: data as any };
  } catch (error) {
    console.error('Get financial requests error:', error);
    return { success: false, error: 'Failed to fetch financial requests' };
  }
}

export async function getFinancialRequestById(id: string): Promise<{ success: boolean; data?: FinancialRequest; error?: string }> {
  try {
    const data = await financialRequestRepo.findById(id);
    if (!data) return { success: false, error: 'Request not found' };
    return { success: true, data: data as any };
  } catch (error) {
    console.error('Get financial request error:', error);
    return { success: false, error: 'Failed to fetch financial request' };
  }
}

export async function createFinancialRequest(request: {
  title: string;
  description: string;
  amount: number;
  category: string;
  requested_by?: string;
}, actingUserId?: string, ipAddress?: string): Promise<{ success: boolean; data?: FinancialRequest; error?: string }> {
  try {
    const newRequest = await financialRequestRepo.insertOne({
      title: request.title,
      description: request.description,
      amount: request.amount,
      category: request.category,
      requested_by: actingUserId || request.requested_by,
      status: 'pending',
    });

    await logAuditEvent({
      userId: actingUserId,
      action: 'INSERT',
      tableName: 'financial_requests',
      recordId: newRequest.id,
      newValues: request as any,
      ipAddress,
    });

    // Await delivery so approval notifications are reliably persisted before
    // the request API responds (important in serverless runtimes).
    await notifyRoles(['super_admin', 'dev'], {
      sender_id: actingUserId,
      type: 'financial_request_created',
      title: 'New Financial Request',
      message: `A new financial request "${request.title}" has been submitted and needs approval.`,
      link: '/dashboard/approvals',
      related_id: newRequest.id,
    });

    return { success: true, data: newRequest as any };
  } catch (error) {
    console.error('Create financial request error:', error);
    return { success: false, error: 'Failed to create financial request' };
  }
}

export async function updateFinancialRequestStatus(
  id: string,
  status: 'approved' | 'rejected',
  approved_by?: string,
  notes?: string,
  actingUserId?: string,
  ipAddress?: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const oldRequest = await financialRequestRepo.findById(id);

    const updates: Record<string, any> = { status, notes };
    if (status === 'approved') {
      updates.approved_by = actingUserId || approved_by;
      updates.approved_at = new Date();
    }

    const { matchedCount } = await financialRequestRepo.updateOneRaw(id, updates);
    if (!matchedCount) return { success: false, error: 'Request not found' };

    await logAuditEvent({
      userId: actingUserId,
      action: 'UPDATE',
      tableName: 'financial_requests',
      recordId: id,
      oldValues: oldRequest as any,
      newValues: { status, notes },
      ipAddress,
    });

    // Notify the requester about status change
    if (oldRequest?.requested_by && oldRequest.requested_by !== actingUserId) {
      const statusLabels = { approved: 'Approved', rejected: 'Rejected' };
      await notifyUser(oldRequest.requested_by, {
        sender_id: actingUserId,
        type: `financial_request_${status}`,
        title: `Financial Request ${statusLabels[status] || status}`,
        message: `Your financial request "${oldRequest.title || ''}" has been ${status}.`,
        link: '/dashboard/financial-requests',
        related_id: id,
      });
    }

    return { success: true };
  } catch (error) {
    console.error('Update financial request error:', error);
    return { success: false, error: 'Failed to update financial request' };
  }
}

// ============================================
// ACTIVITY FEED & AUDIT LOGS
// ============================================

export async function getRecentActivity(limit = 10): Promise<{
  success: boolean;
  data?: AuditLog[];
  error?: string;
}> {
  try {
    const data = await auditRepo.getRecent(limit);
    return { success: true, data: data as any };
  } catch (error) {
    console.error('Get recent activity error:', error);
    return { success: false, error: 'Failed to fetch activity' };
  }
}

export async function getAuditLogs(filters?: {
  userId?: string;
  action?: string;
  tableName?: string;
  startDate?: Date;
  endDate?: Date;
  limit?: number;
  skip?: number;
}): Promise<{
  success: boolean;
  data?: AuditLog[];
  error?: string;
}> {
  try {
    const data = await auditRepo.findAllFiltered(filters);
    return { success: true, data: data as any };
  } catch (error) {
    console.error('Get audit logs error:', error);
    return { success: false, error: 'Failed to fetch audit logs' };
  }
}

/** Developer-only stream stored separately from the standard audit collection. */
export async function getDevAuditLogs(limit = 200): Promise<{
  success: boolean;
  data?: AuditLog[];
  error?: string;
}> {
  try {
    const { DevAuditLogRepository } = await import('./repositories/DevAuditLogRepository');
    const data = await new DevAuditLogRepository().getRecent(Math.min(Math.max(limit, 1), 500));
    return { success: true, data: data as any };
  } catch (error) {
    console.error('Get developer audit logs error:', error);
    return { success: false, error: 'Failed to fetch developer audit logs' };
  }
}
