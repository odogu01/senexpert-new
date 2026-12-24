import { NextRequest, NextResponse } from 'next/server';
import { createThirdPartyMovement, listThirdPartyInventory, registerThirdPartyEquipment, updateThirdPartyDetails } from '@/services/thirdPartyInventoryService';
import { validate, createThirdPartyEquipmentSchema, thirdPartyMovementSchema, updateThirdPartyDetailsSchema } from '@/lib/validation';
import { applyRateLimit } from '@/lib/rateLimit';
import { isAuthFailure, requireActiveUser, requireRole } from '@/lib/apiAuth';
import { roles } from '@/lib/permissions';
import { inventoryYearAt, parseInventoryYear } from '@/lib/inventoryYear';

function clientIp(request: NextRequest) {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || undefined;
}

export async function GET(request: NextRequest) {
  try {
    const rateLimit = applyRateLimit(request);
    if (rateLimit.blocked) return NextResponse.json({ success: false, error: { message: 'Too many requests' } }, { status: 429 });
    const auth = await requireActiveUser(request);
    if (isAuthFailure(auth)) return auth;
    const denied = requireRole(auth, [...roles.thirdPartyReaders]);
    if (denied) return denied;
    const year = request.nextUrl.searchParams.has('year') ? parseInventoryYear(request.nextUrl.searchParams.get('year')) : inventoryYearAt();
    if (!year || year > inventoryYearAt()) return NextResponse.json({ success: false, error: 'Invalid year' }, { status: 400 });
    if (year !== inventoryYearAt() && !['super_admin','admin','dev'].includes(auth.role)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    return NextResponse.json(await listThirdPartyInventory(year));
  } catch (error) {
    console.error('Third-party inventory GET error:', error);
    return NextResponse.json({ success: false, error: { message: 'Unable to load third-party inventory' } }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const rateLimit = applyRateLimit(request, { maxRequests: 30 });
    if (rateLimit.blocked) return NextResponse.json({ success: false, error: { message: 'Too many requests' } }, { status: 429 });
    const auth = await requireActiveUser(request);
    if (isAuthFailure(auth)) return auth;
    const denied = requireRole(auth, [...roles.thirdPartyManagers]);
    if (denied) return denied;
    const body = await request.json();
    if (body?.action === 'edit') {
      const parsed = validate(updateThirdPartyDetailsSchema, body);
      if (!parsed.success || typeof body.tool_id !== 'string') return NextResponse.json({ success: false, error: { message: parsed.success ? 'Tool ID is required' : parsed.error } }, { status: 400 });
      return NextResponse.json(await updateThirdPartyDetails(body.tool_id, parsed.data, auth.userId, clientIp(request)));
    }
    if (body?.action === 'register') {
      const parsed = validate(createThirdPartyEquipmentSchema, body);
      if (!parsed.success) return NextResponse.json({ success: false, error: { message: parsed.error } }, { status: 400 });
      return NextResponse.json(await registerThirdPartyEquipment(parsed.data, auth.userId, clientIp(request)));
    }
    const parsed = validate(thirdPartyMovementSchema, body);
    if (!parsed.success) return NextResponse.json({ success: false, error: { message: parsed.error } }, { status: 400 });
    return NextResponse.json(await createThirdPartyMovement(parsed.data, auth.userId, clientIp(request)));
  } catch (error) {
    console.error('Third-party inventory POST error:', error);
    return NextResponse.json({ success: false, error: { message: 'Unable to record third-party inventory movement' } }, { status: 500 });
  }
}
