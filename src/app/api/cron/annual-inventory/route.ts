import { NextRequest, NextResponse } from 'next/server';
import { ensureInventoryYear, compareInventoryYears } from '@/services/annualInventoryService';
export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ success: false }, { status: 401 });
  try {
    const year = await ensureInventoryYear();
    await compareInventoryYears(year - 1, year);
    return NextResponse.json({ success: true, year });
  }
  catch (error) { console.error('Annual transition failed', error); return NextResponse.json({ success: false }, { status: 500 }); }
}
