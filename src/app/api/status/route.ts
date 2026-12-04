import { NextResponse } from 'next/server';
import { getAccountStatuses, isSupabaseConfigured } from '@/lib/store';
import { isR2Configured } from '@/lib/r2';

export async function GET() {
  const accounts = await getAccountStatuses();
  return NextResponse.json({
    accounts,
    r2Configured: isR2Configured(),
    supabaseConfigured: isSupabaseConfigured(),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
  });
}
