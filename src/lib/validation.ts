import { z } from 'zod';

// ============================================
// Helper: parse body with schema, return 400-friendly error
// ============================================
export function validate<T>(schema: z.ZodSchema<T>, data: unknown): { success: true; data: T } | { success: false; error: string } {
  const result = schema.safeParse(data);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const message = firstIssue
      ? `${firstIssue.path.join('.')}: ${firstIssue.message}`
      : 'Invalid request body';
    return { success: false, error: message };
  }
  return { success: true, data: result.data };
}

// ============================================
// Auth
// ============================================
export const loginSchema = z.object({
  email: z.string().email('Invalid email format').max(255),
  password: z.string().min(1, 'Password is required').max(255),
});

// ============================================
// Tools
// ============================================
export const createToolSchema = z.object({
  name: z.string().min(1, 'Name is required').max(200),
  asset_id: z.string().max(100).optional(), serial_number: z.string().max(100).optional(),
  manufacturer: z.string().max(150).optional(), condition: z.enum(['good','damaged','under_maintenance','unserviceable','condemned','unverified']).optional(),
  ownership_type: z.enum(['company','client','rented','borrowed','third_party']).optional(), assigned_to: z.string().max(200).optional(),
  work_order_number: z.string().max(100).optional().default(''),
  work_order_numbers: z.array(z.string().max(100)).optional(),
  size_thread: z.string().max(50).optional(),
  material: z.string().max(100).optional(),
  model: z.string().max(100).optional(),
  material_no: z.string().max(100).optional(),
  part_number: z.string().max(100).optional(),
  category: z.string().max(100).optional().default('Saleable'),
  quantity: z.number().int().min(0, 'Quantity must be >= 0').optional(),
  min_quantity: z.number().int().min(0).optional(),
  status: z.enum(['available', 'in_use', 'maintenance', 'rentals', 'sold']).optional().default('available'),
  location: z.string().max(200).optional(),
  image_url: z.string().max(500).optional(),
  description: z.string().max(1000).optional(),
  purchase_date: z.string().max(20).optional(),
  purchase_price: z.number().min(0).optional(),
  created_by: z.string().optional(),
  received_from: z.string().max(200).optional(),
  received_by: z.string().max(200).optional(),
  vehicle_number: z.string().max(100).optional(),
});

export type CreateToolInput = z.infer<typeof createToolSchema>;

const thirdPartyConditionSchema = z.enum(['new', 'good', 'fair', 'damaged', 'faulty', 'needs_inspection']);
export const createThirdPartyEquipmentSchema = z.object({
  owner: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  quantity: z.number().int().min(1),
  category: z.enum(['No Job', 'Job']),
  job_name: z.string().trim().max(200).optional(),
  size_thread: z.string().max(100).optional(),
  material: z.string().max(100).optional(),
  model: z.string().max(100).optional(),
  material_no: z.string().max(100).optional(),
  part_number: z.string().max(100).optional(),
  work_order_numbers: z.array(z.string().max(100)).optional(),
  serial_number: z.string().max(150).optional(),
  location: z.string().max(200).optional(),
  vehicle_number: z.string().max(100).optional(),
  condition: thirdPartyConditionSchema,
  notes: z.string().max(1000).optional(),
  description: z.string().max(1000).optional(),
}).refine(value => value.category !== 'Job' || !!value.job_name, { message: 'Job name is required', path: ['job_name'] });

export const updateThirdPartyDetailsSchema = z.object({
  category: z.enum(['No Job', 'Job']), job_name: z.string().trim().max(200).optional(),
  condition: thirdPartyConditionSchema,
  size_thread: z.string().max(100).optional(), material: z.string().max(100).optional(),
  model: z.string().max(100).optional(), material_no: z.string().max(100).optional(),
  part_number: z.string().max(100).optional(), serial_number: z.string().max(150).optional(),
  work_order_numbers: z.array(z.string().max(100)).optional(), location: z.string().max(200).optional(),
  vehicle_number: z.string().max(100).optional(), notes: z.string().max(1000).optional(),
  description: z.string().max(1000).optional(),
}).refine(value => value.category !== 'Job' || !!value.job_name, { message: 'Job name is required', path: ['job_name'] });

export const thirdPartyMovementSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('receive'), tool_id: z.string().min(1), quantity: z.number().int().min(1), condition: thirdPartyConditionSchema, location: z.string().max(200).optional(), notes: z.string().max(1000).optional() }),
  z.object({ action: z.literal('issue'), tool_id: z.string().min(1), quantity: z.number().int().min(1), issued_to: z.string().min(1).max(200), responsible_user_id: z.string().min(1), location: z.string().max(200).optional(), condition: thirdPartyConditionSchema, return_expected: z.boolean().optional(), expected_return_date: z.string().date().optional(), notes: z.string().max(1000).optional() }),
  z.object({ action: z.literal('return'), tool_id: z.string().min(1), issue_movement_id: z.string().min(1), quantity: z.number().int().min(1), condition: z.enum(['good', 'fair', 'damaged', 'faulty', 'needs_inspection']), location: z.string().max(200).optional(), notes: z.string().max(1000).optional() }),
  z.object({ action: z.literal('assess'), tool_id: z.string().min(1), quantity: z.number().int().min(1), assessment: z.enum(['serviceable', 'damaged', 'faulty']), notes: z.string().max(1000).optional() }),
  z.object({ action: z.literal('adjust'), tool_id: z.string().min(1), quantity: z.number().int().refine(value => value !== 0), reason: z.string().min(1).max(1000) }),
]).refine(value => value.action !== 'issue' || value.return_expected !== true || !!value.expected_return_date, { message: 'Expected return date is required', path: ['expected_return_date'] });

export const updateToolSchema = z.object({
  asset_id: z.string().max(100).optional(), serial_number: z.string().max(100).optional(),
  manufacturer: z.string().max(150).optional(), condition: z.enum(['good','damaged','under_maintenance','unserviceable','condemned','unverified']).optional(),
  ownership_type: z.enum(['company','client','rented','borrowed','third_party']).optional(), assigned_to: z.string().max(200).optional(),
  name: z.string().min(1).max(200).optional(),
  work_order_number: z.string().max(100).optional(),
  work_order_numbers: z.array(z.string().max(100)).optional(),
  size_thread: z.string().max(50).optional(),
  material: z.string().max(100).optional(),
  model: z.string().max(100).optional(),
  material_no: z.string().max(100).optional(),
  part_number: z.string().max(100).optional(),
  category: z.string().max(100).optional(),
  quantity: z.number().int().min(0).optional(),
  min_quantity: z.number().int().min(0).optional(),
  status: z.enum(['available', 'in_use', 'maintenance', 'rentals', 'sold']).optional(),
  location: z.string().max(200).optional(),
  image_url: z.string().max(500).optional(),
  description: z.string().max(1000).optional(),
  purchase_date: z.string().max(20).optional(),
  purchase_price: z.number().min(0).optional(),
  received_from: z.string().max(200).optional(),
  received_by: z.string().max(200).optional(),
  vehicle_number: z.string().max(100).optional(),
});

// ============================================
// Tool Requests
// ============================================
const toolRequestItemSchema = z.object({
  tool_id: z.string().min(1, 'Tool ID is required'),
  tool_name: z.string().optional(),
  quantity: z.number().int().min(1, 'Quantity must be >= 1'),
  size_thread: z.string().optional(),
  material: z.string().optional(),
  model: z.string().optional(),
  work_order_number: z.string().max(100).optional(),
  work_order_numbers: z.array(z.string().max(100)).optional(),
  material_no: z.string().optional(),
  part_number: z.string().optional(),
  category: z.string().optional(),
  location: z.string().optional(),
});

export const createToolRequestSchema = z.object({
  tool_id: z.string().optional().default(''),
  movement_type: z.enum(['incoming', 'outgoing']),
  transaction_type: z.enum(['sold', 'rented', 'showcase']).optional(),
  requested_by: z.string().optional(),
  assigned_to: z.string().optional(),
  quantity: z.number().int().min(1, 'Quantity must be >= 1').optional().default(1),
  notes: z.string().max(1000).optional(),
  location: z.string().max(200).optional(),
  vehicle_no: z.string().max(100).optional(),
  delivered_to: z.string().max(200).optional(),
  delivered_by: z.string().max(200).optional(),
  received_by: z.string().max(200).optional(),
  received_from: z.string().max(200).optional(),
  new_tool_data: z.record(z.string(), z.unknown()).optional(),
  items: z.array(toolRequestItemSchema).optional(),
  return_of_request_id: z.string().optional(),
});

export type CreateToolRequestInput = z.infer<typeof createToolRequestSchema>;

export const updateToolRequestSchema = z.object({
  status: z.enum(['approved', 'rejected', 'completed']),
  approved_by: z.string().optional(),
});

export const editPendingToolRequestSchema = z.object({
  items: z.array(toolRequestItemSchema).min(1, 'Add at least one tool before approval'),
  notes: z.string().max(1000).optional(),
  location: z.string().max(200).optional(),
  vehicle_no: z.string().max(100).optional(),
  delivered_to: z.string().max(200).optional(),
  delivered_by: z.string().max(200).optional(),
  received_by: z.string().max(200).optional(),
  received_from: z.string().max(200).optional(),
});

// ============================================
// Financial Requests
// ============================================
export const createFinancialRequestSchema = z.object({
  title: z.string().min(1, 'Title is required').max(200),
  description: z.string().min(1, 'Description is required').max(2000),
  amount: z.number().positive('Amount must be > 0'),
  category: z.string().min(1, 'Category is required').max(100),
  requested_by: z.string().optional(),
});

export type CreateFinancialRequestInput = z.infer<typeof createFinancialRequestSchema>;

export const updateFinancialRequestSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  approved_by: z.string().optional(),
  notes: z.string().max(1000).optional(),
});

// ============================================
// Maintenance
// ============================================
export const createMaintenanceSchema = z.object({
  // `tool_id` is retained for existing API clients; new scheduling supports a batch.
  tool_id: z.string().optional(),
  tool_ids: z.array(z.string().min(1)).min(1, 'Select at least one tool').optional(),
  maintenance_type: z.string().min(1, 'Maintenance type is required').max(100),
  description: z.string().min(1, 'Description is required').max(2000),
  scheduled_date: z.string().min(1, 'Scheduled date is required').max(30),
  notes: z.string().max(1000).optional(),
}).refine(data => Boolean(data.tool_id || data.tool_ids?.length), {
  message: 'Select at least one tool', path: ['tool_ids'],
});

export type CreateMaintenanceInput = z.infer<typeof createMaintenanceSchema>;

export const updateMaintenanceSchema = z.object({
  status: z.enum(['scheduled', 'in_progress', 'completed', 'cancelled']),
  performed_by: z.string().optional(),
});
