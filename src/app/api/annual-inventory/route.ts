import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isAuthFailure, requireActiveUser, requireRole } from '@/lib/apiAuth';
import { inventoryYearAt, parseInventoryYear } from '@/lib/inventoryYear';
import { listInventoryYears, inventoryYearStats, compareInventoryYears, auditInventoryComparison, resolveInventoryDiscrepancy, carryForwardInventory, correctHistoricalInventory, closingReport, outstandingInventoryRequests, reissueInventoryRequest } from '@/services/annualInventoryService';

const changesSchema = z.object({ quantity: z.number().int().min(0).optional(), condition: z.enum(['good','damaged','under_maintenance','unserviceable','condemned','unverified']).optional(), status: z.enum(['available','in_use','maintenance','retired','rentals','sold']).optional(), location: z.string().max(200).optional(), category: z.string().max(100).optional(), manufacturer: z.string().max(150).optional(), model: z.string().max(100).optional(), material: z.string().max(100).optional(), size_thread: z.string().max(100).optional(), ownership_type: z.enum(['company','client','rented','borrowed','third_party']).optional(), assigned_to: z.string().max(200).optional() });
const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reissue'), id: z.string().regex(/^[a-f0-9]{24}$/i), reason: z.string().trim().min(1).max(1000) }),
  z.object({ action: z.literal('closing'), year: z.number().int().min(1900).max(9998), approve: z.boolean().optional() }),
  z.object({ action: z.literal('resolve'), source: z.number().int(), target: z.number().int(), key: z.string().max(300), status: z.enum(['Pending Review','Under Investigation','Verified','Resolved','Dismissed']), disposition: z.enum(['Physical verification','Disposed','Sold','Transferred','No longer owned','Quantity reviewed','Review only']).optional(), reason: z.string().trim().min(1).max(1000) }),
  z.object({ action: z.literal('carry'), target: z.number().int(), entries: z.array(z.object({ id: z.string().min(1), edits: changesSchema })).min(1).max(100), reason: z.string().trim().min(1).max(1000) }),
  z.object({ action: z.literal('correct'), year: z.number().int(), id: z.string().min(1), changes: changesSchema, reason: z.string().trim().min(1).max(1000) }),
]);

export async function GET(request: NextRequest) {
  const auth = await requireActiveUser(request);
  if (isAuthFailure(auth)) return auth;
  const denied = requireRole(auth, ['super_admin','admin','dev','operator','field']);
  if (denied) return denied;
  try {
    const params = request.nextUrl.searchParams;
    if (auth.role === 'field' && (params.has('stats') || params.has('compare') || params.has('outstanding'))) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    const years = await listInventoryYears();
    if (params.has('stats')) {
      if (auth.role === 'operator') return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      const year = parseInventoryYear(params.get('stats'));
      if (!year || !years.some(y => y.year === year)) return NextResponse.json({ success: false, error: 'Invalid year' }, { status: 400 });
      return NextResponse.json({ success: true, data: await inventoryYearStats(year) });
    }
    if (params.has('outstanding')) {
      if (auth.role === 'operator') return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      const year = parseInventoryYear(params.get('outstanding'));
      if (!year || !years.some(y => y.year === year)) return NextResponse.json({ success: false, error: 'Invalid year' }, { status: 400 });
      return NextResponse.json({ success: true, data: await outstandingInventoryRequests(year) });
    }
    if (!params.has('compare')) return NextResponse.json({ success: true, data: { active: inventoryYearAt(), years: ['operator','field'].includes(auth.role) ? years.filter(y => y.year === inventoryYearAt()) : years } });
    if (auth.role === 'operator') return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    const source = parseInventoryYear(params.get('source')), target = parseInventoryYear(params.get('target'));
    if (!source || !target || source >= target || !years.some(y => y.year === source) || !years.some(y => y.year === target)) return NextResponse.json({ success: false, error: 'Select two available years in chronological order' }, { status: 400 });
    const comparison = await compareInventoryYears(source, target);
    await auditInventoryComparison(source, target, auth.userId);
    return NextResponse.json({ success: true, data: comparison });
  } catch (error) { console.error('Annual inventory read failed', error); return NextResponse.json({ success: false, error: 'Unable to load annual inventory' }, { status: 500 }); }
}

export async function POST(request: NextRequest) {
  const auth = await requireActiveUser(request);
  if (isAuthFailure(auth)) return auth;
  const denied = requireRole(auth, ['super_admin','admin','dev']);
  if (denied) return denied;
  try {
    const parsed = actionSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || 'Invalid input' }, { status: 400 });
    const input = parsed.data, active = inventoryYearAt();
    if (input.action === 'reissue') {
      if (!['super_admin','admin'].includes(auth.role)) return NextResponse.json({ success: false, error: 'Administrator required' }, { status: 403 });
      await reissueInventoryRequest(input.id, auth.userId, input.reason);
    } else if (input.action === 'closing') {
      if (input.approve && auth.role !== 'super_admin') return NextResponse.json({ success: false, error: 'Super administrator required' }, { status: 403 });
      return NextResponse.json({ success: true, data: await closingReport(input.year, auth.userId, input.approve) });
    } else if (input.action === 'correct') {
      if (auth.role !== 'super_admin') return NextResponse.json({ success: false, error: 'Super administrator required' }, { status: 403 });
      await correctHistoricalInventory(input.id, input.year, input.changes, input.reason, auth.userId);
    } else if (input.action === 'carry') {
      if (auth.role !== 'super_admin' && auth.role !== 'admin') return NextResponse.json({ success: false, error: 'Administrator required' }, { status: 403 });
      await carryForwardInventory(input.entries, input.target, auth.userId, input.reason);
    } else {
      if (input.source >= input.target || input.target > active) throw new Error('Invalid comparison years');
      await resolveInventoryDiscrepancy(input.source, input.target, input.key, input.status, input.reason, auth.userId, input.disposition);
    }
    return NextResponse.json({ success: true });
  } catch (error) { return NextResponse.json({ success: false, error: error instanceof Error ? error.message : 'Unable to save' }, { status: 400 }); }
}
