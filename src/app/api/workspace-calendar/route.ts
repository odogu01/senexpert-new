import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isAuthFailure, requireActiveUser, requireRole } from '@/lib/apiAuth';
import { listCalendarMeetings, createCalendarMeeting } from '@/services/websiteWorkspaceService';

const meetingSchema = z.object({
  title: z.string().trim().min(1).max(200),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, 'Invalid date'),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  location: z.string().trim().max(200).optional(),
  attendees: z.string().trim().max(1000).optional(),
});

export async function GET(request: NextRequest) {
  const auth = await requireActiveUser(request);
  if (isAuthFailure(auth)) return auth;
  const denied = requireRole(auth, ['super_admin','admin','dev']);
  if (denied) return denied;
  try { return NextResponse.json({ success: true, data: await listCalendarMeetings() }); }
  catch { return NextResponse.json({ success: false, error: 'Unable to load meetings' }, { status: 500 }); }
}

export async function POST(request: NextRequest) {
  const auth = await requireActiveUser(request);
  if (isAuthFailure(auth)) return auth;
  const denied = requireRole(auth, ['super_admin','admin','dev']);
  if (denied) return denied;
  try {
    const parsed = meetingSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message }, { status: 400 });
    return NextResponse.json({ success: true, data: await createCalendarMeeting(parsed.data, auth.userId) });
  } catch { return NextResponse.json({ success: false, error: 'Unable to save meeting' }, { status: 500 }); }
}
