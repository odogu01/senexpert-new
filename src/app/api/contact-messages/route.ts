import { NextRequest, NextResponse } from 'next/server';
import { isAuthFailure, requireActiveUser, requireRole } from '@/lib/apiAuth';
import { listContactMessages } from '@/services/websiteWorkspaceService';

export async function GET(request: NextRequest) {
  const auth = await requireActiveUser(request);
  if (isAuthFailure(auth)) return auth;
  const denied = requireRole(auth, ['super_admin','admin','dev']);
  if (denied) return denied;
  try { return NextResponse.json({ success: true, data: await listContactMessages() }); }
  catch { return NextResponse.json({ success: false, error: 'Unable to load messages' }, { status: 500 }); }
}
