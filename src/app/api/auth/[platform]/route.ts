import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ platform: string }> }
) {
  const { platform } = await context.params;

  if (platform === 'youtube') {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      return NextResponse.json(
        { error: 'GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET 환경변수가 필요해요.' },
        { status: 400 }
      );
    }
    const oauth2 = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI
    );
    const url = oauth2.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: ['https://www.googleapis.com/auth/youtube.upload'],
    });
    return NextResponse.redirect(url);
  }

  if (platform === 'tiktok') {
    if (!process.env.TIKTOK_CLIENT_KEY || !process.env.TIKTOK_REDIRECT_URI) {
      return NextResponse.json(
        { error: 'TIKTOK_CLIENT_KEY / TIKTOK_REDIRECT_URI 환경변수가 필요해요.' },
        { status: 400 }
      );
    }
    const params = new URLSearchParams({
      client_key: process.env.TIKTOK_CLIENT_KEY,
      scope: 'user.info.basic,video.publish,video.upload',
      response_type: 'code',
      redirect_uri: process.env.TIKTOK_REDIRECT_URI,
      state: 'tiktok_oauth',
    });
    return NextResponse.redirect(`https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`);
  }

  if (platform === 'instagram') {
    if (!process.env.META_APP_ID || !process.env.META_REDIRECT_URI) {
      return NextResponse.json(
        { error: 'META_APP_ID / META_REDIRECT_URI 환경변수가 필요해요.' },
        { status: 400 }
      );
    }
    const params = new URLSearchParams({
      client_id: process.env.META_APP_ID,
      redirect_uri: process.env.META_REDIRECT_URI,
      scope: 'instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement',
      response_type: 'code',
    });
    return NextResponse.redirect(`https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`);
  }

  return NextResponse.json({ error: '지원하지 않는 플랫폼이에요.' }, { status: 404 });
}
