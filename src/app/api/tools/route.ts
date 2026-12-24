import { NextRequest, NextResponse } from 'next/server';
import { getTools, getToolsPaginated, getToolQuantityTotalsByName, createTool, updateTool, deleteTool, getToolById, getCategories, getLocations, getToolAttributeOptions } from '@/services/toolsService';
import { validate, createToolSchema, updateToolSchema } from '@/lib/validation';
import { applyRateLimit } from '@/lib/rateLimit';
import { OPERATOR_VISIBILITY_WINDOW_HOURS } from '@/lib/constants';
import { isAuthFailure, requireActiveUser, requireRole } from '@/lib/apiAuth';
import { roles } from '@/lib/permissions';
import { inventoryYearAt, parseInventoryYear, yearScope } from '@/lib/inventoryYear';
import { ensureInventoryYear } from '@/services/annualInventoryService';

function getClientIp(request: NextRequest): string | undefined {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')
    || undefined;
}

// Roles allowed to create / update / delete tools. Operators are restricted
// to tools they created (checked per request below).
async function assertOperatorOwnership(toolId: string, userId: string): Promise<NextResponse | null> {
  const tool = await getToolById(toolId);
  if (!tool.success || String((tool.data as any)?.created_by) !== userId) {
    return NextResponse.json(
      { success: false, error: { message: 'Forbidden: you can only manage tools you created' } },
      { status: 403 },
    );
  }
  return null;
}

export async function GET(request: NextRequest) {
  try {
    const rl = applyRateLimit(request);
    if (rl.blocked) return NextResponse.json({ success: false, error: { message: 'Too many requests' } }, { status: 429 });

    const auth = await requireActiveUser(request);
    if (isAuthFailure(auth)) return auth;
    const roleFailure = requireRole(auth, [...roles.toolViewers]);
    if (roleFailure) return roleFailure;
    await ensureInventoryYear();

    const { searchParams } = new URL(request.url);
    const yearParam = searchParams.get('year');
    const year = yearParam ? parseInventoryYear(yearParam) : inventoryYearAt();
    if (!year || year > inventoryYearAt()) return NextResponse.json({ success: false, error: { message: 'Invalid inventory year' } }, { status: 400 });
    if (year !== inventoryYearAt() && !['super_admin', 'admin', 'dev'].includes(auth.role)) return NextResponse.json({ success: false, error: { message: 'Historical inventory access denied' } }, { status: 403 });
    const category = searchParams.get('category') || undefined;
    const status = searchParams.get('status') || undefined;
    const search = searchParams.get('search') || undefined;
    const location = searchParams.get('location') || undefined;
    const size_thread = searchParams.get('size_thread') || undefined;
    const material = searchParams.get('material') || undefined;
    const id = searchParams.get('id') || undefined;
    const page = searchParams.get('page') ? Number(searchParams.get('page')) : undefined;
    const limit = searchParams.get('limit') ? Number(searchParams.get('limit')) : undefined;
    const sort = searchParams.get('sort') || undefined;
    const lowStock = searchParams.get('lowStock') === 'true' || undefined;

    // Operators only see tools they added within the visibility window (server-enforced).
    const operatorScope = auth.role === 'operator'
      ? {
          created_by: auth.userId,
          created_after: new Date(Date.now() - OPERATOR_VISIBILITY_WINDOW_HOURS * 60 * 60 * 1000).toISOString(),
        }
      : undefined;

    // Get single tool by ID
    if (id) {
      const response = await getToolById(id);
      if (response.data) {
        const { connectToDatabase, getDatabase } = await import('@/lib/mongodb');
        await connectToDatabase();
        const { ObjectId } = await import('mongodb');
        if (!await getDatabase().collection('tools').findOne({ _id: new ObjectId(id), ...yearScope(year) })) return NextResponse.json({ success: false, error: { message: 'Tool is outside the selected year' } }, { status: 404 });
      }
      if (auth.role === 'operator' && (String((response.data as any)?.created_by) !== auth.userId || !response.data)) {
        return NextResponse.json({ success: false, error: { message: 'Forbidden' } }, { status: 403 });
      }
      return NextResponse.json(response);
    }

    // Get categories
    if (searchParams.get('categories') === 'true') {
      const response = await getCategories({ ...operatorScope, inventory_year: year });
      return NextResponse.json(response);
    }

    // Get distinct locations
    if (searchParams.get('locations') === 'true') {
      const response = await getLocations({ ...operatorScope, inventory_year: year });
      return NextResponse.json(response);
    }

    if (searchParams.get('filterOptions') === 'true') {
      const response = await getToolAttributeOptions(search, { ...operatorScope, inventory_year: year });
      return NextResponse.json(response);
    }

    if (searchParams.get('quantityTotals') === 'true') {
      const response = await getToolQuantityTotalsByName({ ...operatorScope, inventory_year: year });
      return NextResponse.json(response);
    }

    // Paginated mode — when page or limit is explicitly provided
    if (page !== undefined || limit !== undefined) {
      const response = await getToolsPaginated({ inventory_year: year, category, status, location, size_thread, material, search, page, limit, sort, lowStock, ...operatorScope });
      return NextResponse.json(response);
    }

    // Get all tools with filters (backward-compatible)
    const response = await getTools({ inventory_year: year, category, status, location, size_thread, material, search, lowStock, ...operatorScope });
    return NextResponse.json(response);
  } catch (error) {
    console.error('Tools API error:', error);
    return NextResponse.json({ success: false, error: { message: 'Internal server error' } }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const rl = applyRateLimit(request, { maxRequests: 30 });
    if (rl.blocked) return NextResponse.json({ success: false, error: { message: 'Too many requests' } }, { status: 429 });

    const auth = await requireActiveUser(request);
    if (isAuthFailure(auth)) return auth;
    const roleFailure = requireRole(auth, [...roles.toolEditors]);
    if (roleFailure) return roleFailure;

    const body = await request.json();
    const parsed = validate(createToolSchema, body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: { message: parsed.error } }, { status: 400 });
    }
    const response = await createTool(parsed.data as any, auth.userId, getClientIp(request));
    return NextResponse.json(response);
  } catch (error) {
    console.error('Tools API create error:', error);
    return NextResponse.json({ success: false, error: { message: 'Internal server error' } }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const rl = applyRateLimit(request, { maxRequests: 30 });
    if (rl.blocked) return NextResponse.json({ success: false, error: { message: 'Too many requests' } }, { status: 429 });

    const auth = await requireActiveUser(request);
    if (isAuthFailure(auth)) return auth;
    const roleFailure = requireRole(auth, [...roles.toolEditors]);
    if (roleFailure) return roleFailure;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: { message: 'Tool ID required' } }, { status: 400 });
    }

    // Operators may only edit tools they created
    if (auth.role === 'operator') {
      const ownershipCheck = await assertOperatorOwnership(id, auth.userId);
      if (ownershipCheck) return ownershipCheck;
    }

    const body = await request.json();
    const parsed = validate(updateToolSchema, body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: { message: parsed.error } }, { status: 400 });
    }
    const response = await updateTool(id, parsed.data as any, auth.userId, getClientIp(request));
    return NextResponse.json(response);
  } catch (error) {
    console.error('Tools API update error:', error);
    return NextResponse.json({ success: false, error: { message: 'Internal server error' } }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const rl = applyRateLimit(request, { maxRequests: 30 });
    if (rl.blocked) return NextResponse.json({ success: false, error: { message: 'Too many requests' } }, { status: 429 });

    const auth = await requireActiveUser(request);
    if (isAuthFailure(auth)) return auth;
    const roleFailure = requireRole(auth, [...roles.toolEditors]);
    if (roleFailure) return roleFailure;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: { message: 'Tool ID required' } }, { status: 400 });
    }

    // Operators may only delete tools they created
    if (auth.role === 'operator') {
      const ownershipCheck = await assertOperatorOwnership(id, auth.userId);
      if (ownershipCheck) return ownershipCheck;
    }

    const response = await deleteTool(id, auth.userId, getClientIp(request));
    return NextResponse.json(response);
  } catch (error) {
    console.error('Tools API delete error:', error);
    return NextResponse.json({ success: false, error: { message: 'Internal server error' } }, { status: 500 });
  }
}
