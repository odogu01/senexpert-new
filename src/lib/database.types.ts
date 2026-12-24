/**
 * Database type definitions for SenExpert
 * MongoDB schema with string IDs for API compatibility
 */

import { ObjectId } from 'mongodb';

export type UserRole = 'super_admin' | 'admin' | 'hr' | 'accountant' | 'field' | 'operator' | 'dev';
export type EmployeeStatus = 'active' | 'on_leave' | 'terminated' | 'fired' | 'resigned';

export interface EmployeeAllowance { name: string; amount: number; }
export interface EmployeePayrollBank { bank_name: string; account_name: string; account_number: string; }
export interface EmployeePension { provider?: string; scheme?: string; pin?: string; }
export interface EmployeeDocument {
  id: string;
  category: string;
  file_name: string;
  format: string;
  bytes: number;
  public_id: string;
  resource_type: 'image' | 'raw';
  uploaded_by: string;
  created_at: Date | string;
}
export interface Employee {
  id: string;
  employee_id: string;
  full_name: string;
  category: string;
  department: string;
  job_title: string;
  official_email: string;
  personal_email?: string;
  resumption_date?: Date | string;
  date_of_birth?: Date | string;
  gender?: string;
  marital_status?: string;
  number_of_children?: number;
  contact_number?: string;
  contact_address?: string;
  next_of_kin_name?: string;
  next_of_kin_relationship?: string;
  next_of_kin_contact?: string;
  supervisor_manager?: string;
  employment_status: EmployeeStatus;
  former_employee_id?: string;
  employment_end_action?: 'contract_terminated' | 'fired' | 'resign_exit';
  employment_end_date?: Date | string;
  basic_salary?: number;
  salary_frequency?: 'monthly' | 'annual';
  christmas_bonus?: number;
  leave_allowance?: number;
  allowances?: EmployeeAllowance[];
  payroll_bank?: EmployeePayrollBank;
  annual_leave_days?: number;
  pension?: EmployeePension;
  photo?: { public_id: string; resource_type: 'image'; format: string };
  documents?: EmployeeDocument[];
  created_at: Date | string;
  updated_at: Date | string;
}

export type ToolStatus = 'available' | 'in_use' | 'maintenance' | 'retired' | 'rentals' | 'sold';
export type ToolRequestStatus = 'pending' | 'approved' | 'rejected' | 'completed';
export type MovementType = 'incoming' | 'outgoing';
export type MaintenanceType = string;
export type MaintenanceStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
export type AlertType = 'info' | 'warning' | 'critical' | 'success';
export type NotificationType =
  | 'tool_request_created'
  | 'tool_request_approved'
  | 'tool_request_rejected'
  | 'tool_request_completed'
  | 'financial_request_created'
  | 'financial_request_approved'
  | 'financial_request_rejected';

export function toObjectId(id: string): ObjectId {
  return new ObjectId(id);
}

export function isValidObjectId(id: string): boolean {
  try {
    return ObjectId.isValid(id) && new ObjectId(id).toString() === id;
  } catch {
    return false;
  }
}

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  created_at: Date;
  updated_at?: Date;
  is_active?: boolean;
  avatar_url?: string;
}

export interface Tool {
  inventory_year?: number;
  asset_id?: string;
  serial_number?: string;
  manufacturer?: string;
  condition?: string;
  ownership_type?: string;
  assigned_to?: string;
  previous_inventory_record_id?: string;
  id: string;
  name: string;
  work_order_number: string;
  work_order_numbers?: string[];
  size_thread?: string;
  material?: string;
  model?: string;
  material_no?: string;
  part_number?: string;
  category: string;
  quantity: number;
  initial_quantity?: number;
  min_quantity?: number;
  status: ToolStatus;
  location?: string;
  image_url?: string;
  description?: string;
  purchase_date?: string;
  purchase_price?: number;
  created_by?: string;
  created_at: Date;
  updated_at?: Date;
  // Receiving details
  received_from?: string;
  received_by?: string;
  vehicle_number?: string;
}

export interface ToolInsert {
  asset_id?: string;
  serial_number?: string;
  manufacturer?: string;
  condition?: string;
  ownership_type?: string;
  assigned_to?: string;
  name: string;
  work_order_number: string;
  work_order_numbers?: string[];
  size_thread?: string;
  material?: string;
  model?: string;
  material_no?: string;
  part_number?: string;
  category?: string;
  quantity?: number;
  min_quantity?: number;
  status?: ToolStatus;
  location?: string;
  image_url?: string;
  description?: string;
  purchase_date?: string;
  purchase_price?: number;
  packing_list_no?: string;
  packing_info?: string;
  created_by?: string;
  // Receiving details
  received_from?: string;
  received_by?: string;
  vehicle_number?: string;
}

export interface ToolUpdate {
  asset_id?: string;
  serial_number?: string;
  manufacturer?: string;
  condition?: string;
  ownership_type?: string;
  assigned_to?: string;
  name?: string;
  work_order_number?: string;
  work_order_numbers?: string[];
  size_thread?: string;
  material?: string;
  model?: string;
  material_no?: string;
  part_number?: string;
  category?: string;
  quantity?: number;
  min_quantity?: number;
  status?: ToolStatus;
  location?: string;
  image_url?: string;
  description?: string;
  purchase_date?: string;
  purchase_price?: number;
  updated_at?: Date;
}

export interface ToolRequestItem {
  tool_id: string;
  tool_name?: string;
  quantity: number;
  size_thread?: string;
  material?: string;
  model?: string;
  work_order_number?: string;
  work_order_numbers?: string[];
  material_no?: string;
  part_number?: string;
  category?: string;
  location?: string;
}

export interface ToolRequest {
  inventory_year?: number;
  id: string;
  ref_number?: string;       // Auto-generated: "SEG/000001"
  tool_id?: string;
  movement_type: MovementType;
  transaction_type?: 'sold' | 'rented' | 'showcase';
  requested_by?: string;
  assigned_to?: string;
  quantity: number;
  status: ToolRequestStatus;
  notes?: string;
  location?: string;
  request_date?: string;
  approved_by?: string;
  approved_at?: Date;
  completed_at?: Date;
  created_at: Date;
  updated_at?: Date;
  tool_name?: string;
  requester_name?: string;
  // New fields for tracking
  vehicle_no?: string;
  delivered_to?: string;
  delivered_by?: string;
  received_by?: string;
  received_from?: string;
  tool?: Tool;
  requested_by_profile?: { full_name: string };
  assigned_to_profile?: { full_name: string };
  new_tool_data?: Record<string, unknown>; // Tool creation payload for incoming receipt requests
  items?: ToolRequestItem[]; // Multi-tool items for outgoing requests
  /** The approved rented outgoing request this incoming return belongs to. */
  return_of_request_id?: string;
}

export interface Maintenance {
  id: string;
  tool_id?: string;
  maintenance_type: MaintenanceType;
  description: string;
  status: MaintenanceStatus;
  scheduled_date: string;
  completed_date?: string;
  performed_by?: string;
  cost?: number;
  notes?: string;
  created_at: Date;
  updated_at?: Date;
  tool_name?: string;
  tool?: { name: string; serial_number: string };
  performed_by_profile?: { full_name: string };
}

export interface Alert {
  id: string;
  title: string;
  description?: string;
  type: AlertType;
  category?: string;
  tool_id?: string;
  is_read: boolean;
  created_by?: string;
  created_at: Date;
  updated_at?: Date;
}

export interface FinancialRequest {
  id: string;
  title: string;
  description: string;
  amount: number;
  category: string;
  requested_by?: string;
  status: 'pending' | 'approved' | 'rejected';
  approved_by?: string;
  approved_at?: Date;
  notes?: string;
  created_at: Date;
  updated_at?: Date;
  requester_name?: string;
  requested_by_profile?: { full_name: string };
  approved_by_profile?: { full_name: string };
}

export interface Notification {
  id: string;
  recipient_id: string;
  sender_id?: string;
  sender_name?: string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
  related_id?: string;
  is_read: boolean;
  read_at?: Date;
  created_at: Date;
  updated_at?: Date;
}

export interface AuditLog {
  id: string;
  user_id?: string;
  user_name?: string;
  action: string;
  table_name?: string;
  record_id?: string;
  old_values?: Record<string, unknown>;
  new_values?: Record<string, unknown>;
  ip_address?: string;
  user_agent?: string;
  created_at: Date;
  updated_at?: Date;
}

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  created_at: Date;
  updated_at?: Date;
  /** Incremented on logout, reset, disable, or deletion to revoke JWTs immediately. */
  session_version?: number;
  tokens_valid_after?: Date;
}

export interface AuthError {
  message: string;
  status?: number;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface AuthState {
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  error: AuthError | null;
}
