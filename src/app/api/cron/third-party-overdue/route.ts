import { NextRequest, NextResponse } from 'next/server';
import { notifyOverdueThirdPartyIssues } from '@/services/thirdPartyInventoryService';

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ success: false, error: { message: 'Unauthorized' } }, { status: 401 });
  }
  try {
    return NextResponse.json(await notifyOverdueThirdPartyIssues());
  } catch (error) {
    console.error('Overdue third-party equipment cron error:', error);
    return NextResponse.json({ success: false, error: { message: 'Unable to process overdue equipment' } }, { status: 500 });
  }
}
