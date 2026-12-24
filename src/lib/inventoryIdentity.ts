export function inventoryIdentity(tool: { asset_id?: string; serial_number?: string; inventory_identity?: string; previous_inventory_record_id?: string; _id?: unknown; id?: string }): string {
  if (tool.asset_id?.trim()) return `asset:${tool.asset_id.trim().toUpperCase()}`;
  if (tool.serial_number?.trim()) return `serial:${tool.serial_number.trim().toUpperCase()}`;
  return tool.inventory_identity || `record:${tool.previous_inventory_record_id || tool._id || tool.id}`;
}
