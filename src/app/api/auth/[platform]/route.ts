import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { google } from 'googleapis';
import { getDefaultChannel } from '@/lib/store';
import { signOAuthState } from '@/lib/oauth-state';
import { Platform } from '@/lib/types';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ platform: string }> }
) {
  const { platform } = await context.params;
  if (!['youtube', 'tiktok', 'instagram'].includes(platform)) {
    return NextResponse.json({ error: '지원하지 않는 플랫폼이에요.' }, { status: 404 });
  }

  const typedPlatform = platform as Platform;
  const rawChannelId = req.nextUrl.searchParams.get('channelId');
  const channelId = rawChannelId || (await getDefaultChannel()).id;
  const nonce = crypto.randomBytes(16).toString('base64url');
  const state = signOAuthState({ channelId, platform: typedPlatform, nonce });

  let authUrl: string;

  if (typedPlatform === 'youtube') {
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
    authUrl = oauth2.generateAuthUrl({
      access_type: 'offline',
      prompt: 'select_account consent',
      scope: [
        'https://www.googleapis.com/auth/youtube.upload',
        'https://www.googleapis.com/auth/youtube.force-ssl',
      ],
      state,
    });
  } else if (typedPlatform === 'tiktok') {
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
      state,
    });
    authUrl = `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`;
  } else {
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
      state,
    });
    authUrl = `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`;
  }

  const res = NextResponse.redirect(authUrl);
  res.cookies.set(`oauth_csrf_${typedPlatform}`, nonce, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: `/api/auth/${typedPlatform}/callback`,
    maxAge: 600,
  });
  return res;
}
