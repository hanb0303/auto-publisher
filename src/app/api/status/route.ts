import { NextResponse } from 'next/server';
import { getAccountStatuses, isSupabaseConfigured, listChannelsWithAccounts } from '@/lib/store';
import { isR2Configured } from '@/lib/r2';

export async function GET() {
  const [accounts, channels] = await Promise.all([
    getAccountStatuses(),
    listChannelsWithAccounts(),
  ]);
  return NextResponse.json({
    accounts,
    channels,
    r2Configured: isR2Configured(),
    supabaseConfigured: isSupabaseConfigured(),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
  });
}
