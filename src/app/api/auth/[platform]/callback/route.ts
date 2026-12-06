import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { saveSocialAccount } from '@/lib/store';
import { verifyOAuthState } from '@/lib/oauth-state';
import { Platform } from '@/lib/types';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ platform: string }> }
) {
  const { platform } = await context.params;
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const cookieName = `oauth_csrf_${platform}`;
  const cookieNonce = req.cookies.get(cookieName)?.value || '';

  const redirectAndClear = (targetPath: string) => {
    const res = NextResponse.redirect(new URL(targetPath, req.url));
    res.cookies.set(cookieName, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: `/api/auth/${platform}/callback`,
      maxAge: 0,
    });
    return res;
  };

  if (!code) {
    return redirectAndClear('/?auth=cancelled');
  }

  if (!['youtube', 'tiktok', 'instagram'].includes(platform)) {
    return redirectAndClear('/?auth=error');
  }

  const typedPlatform = platform as Platform;
  const verified = state ? verifyOAuthState(state, typedPlatform, cookieNonce) : null;
  if (!verified) {
    return redirectAndClear('/?auth=error');
  }

  try {
    if (typedPlatform === 'youtube') {
      const oauth2 = new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        process.env.GOOGLE_REDIRECT_URI
      );
      const { tokens } = await oauth2.getToken(code);
      if (!tokens.access_token) throw new Error('No access token from Google');
      await saveSocialAccount({
        channelId: verified.channelId,
        platform: 'youtube',
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? null,
        expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
      });
      return redirectAndClear(`/?connected=youtube&channelId=${encodeURIComponent(verified.channelId)}`);
    }

    if (typedPlatform === 'tiktok') {
      const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_key: process.env.TIKTOK_CLIENT_KEY!,
          client_secret: process.env.TIKTOK_CLIENT_SECRET!,
          code,
          grant_type: 'authorization_code',
          redirect_uri: process.env.TIKTOK_REDIRECT_URI!,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.access_token) throw new Error('TikTok token exchange failed');

      let accountName: string | null = null;
      try {
        const userRes = await fetch(
          'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name',
          { headers: { Authorization: `Bearer ${json.access_token}` } }
        );
        const userJson = await userRes.json();
        accountName = userJson?.data?.user?.display_name ?? null;
      } catch {
        // best-effort display name
      }

      await saveSocialAccount({
        channelId: verified.channelId,
        platform: 'tiktok',
        platformUserId: json.open_id ?? null,
        accountName,
        accessToken: json.access_token,
        refreshToken: json.refresh_token ?? null,
        expiresAt: new Date(Date.now() + (json.expires_in || 86400) * 1000).toISOString(),
      });
      return redirectAndClear(`/?connected=tiktok&channelId=${encodeURIComponent(verified.channelId)}`);
    }

    const tokenUrl = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
    tokenUrl.searchParams.set('client_id', process.env.META_APP_ID!);
    tokenUrl.searchParams.set('client_secret', process.env.META_APP_SECRET!);
    tokenUrl.searchParams.set('redirect_uri', process.env.META_REDIRECT_URI!);
    tokenUrl.searchParams.set('code', code);

    const shortRes = await fetch(tokenUrl.toString());
    const shortJson = await shortRes.json();
    if (!shortRes.ok || !shortJson.access_token) throw new Error('Meta token exchange failed');

    // Exchange for 60-day long-lived token
    const llUrl = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
    llUrl.searchParams.set('grant_type', 'fb_exchange_token');
    llUrl.searchParams.set('client_id', process.env.META_APP_ID!);
    llUrl.searchParams.set('client_secret', process.env.META_APP_SECRET!);
    llUrl.searchParams.set('fb_exchange_token', shortJson.access_token);
    const llRes = await fetch(llUrl.toString());
    const llJson = await llRes.json();
    const accessToken = llJson.access_token || shortJson.access_token;

    // Resolve connected Instagram Business Account ID and username via Facebook Pages
    const pagesRes = await fetch(
      `https://graph.facebook.com/v21.0/me/accounts?fields=instagram_business_account{id,username}&access_token=${encodeURIComponent(accessToken)}`
    );
    const pagesJson = await pagesRes.json();
    const ig = pagesJson.data?.find(
      (p: { instagram_business_account?: { id: string; username?: string } }) =>
        p.instagram_business_account
    )?.instagram_business_account;

    await saveSocialAccount({
      channelId: verified.channelId,
      platform: 'instagram',
      platformUserId: ig?.id ?? null,
      accountName: ig?.username ?? null,
      accessToken,
      expiresAt: new Date(Date.now() + 60 * 24 * 3600 * 1000).toISOString(),
    });
    return redirectAndClear(`/?connected=instagram&channelId=${encodeURIComponent(verified.channelId)}`);
  } catch {
    return redirectAndClear('/?auth=error');
  }
}
