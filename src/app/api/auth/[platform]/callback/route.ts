import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { saveSocialAccount } from '@/lib/store';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ platform: string }> }
) {
  const { platform } = await context.params;
  const code = req.nextUrl.searchParams.get('code');

  if (!code) {
    return NextResponse.redirect(new URL('/?auth=cancelled', req.url));
  }

  try {
    if (platform === 'youtube') {
      const oauth2 = new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        process.env.GOOGLE_REDIRECT_URI
      );
      const { tokens } = await oauth2.getToken(code);
      if (!tokens.access_token) throw new Error('No access token from Google');
      await saveSocialAccount({
        platform: 'youtube',
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? null,
        expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
      });
      return NextResponse.redirect(new URL('/?connected=youtube', req.url));
    }

    if (platform === 'tiktok') {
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
      await saveSocialAccount({
        platform: 'tiktok',
        platformUserId: json.open_id ?? null,
        accessToken: json.access_token,
        refreshToken: json.refresh_token ?? null,
        expiresAt: new Date(Date.now() + (json.expires_in || 86400) * 1000).toISOString(),
      });
      return NextResponse.redirect(new URL('/?connected=tiktok', req.url));
    }

    if (platform === 'instagram') {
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

      // Resolve connected Instagram Business Account ID via Facebook Pages
      const pagesRes = await fetch(
        `https://graph.facebook.com/v21.0/me/accounts?fields=instagram_business_account&access_token=${encodeURIComponent(accessToken)}`
      );
      const pagesJson = await pagesRes.json();
      const igAccountId =
        pagesJson.data?.find((p: { instagram_business_account?: { id: string } }) => p.instagram_business_account)
          ?.instagram_business_account?.id ?? null;

      await saveSocialAccount({
        platform: 'instagram',
        platformUserId: igAccountId,
        accessToken,
        expiresAt: new Date(Date.now() + 60 * 24 * 3600 * 1000).toISOString(),
      });
      return NextResponse.redirect(new URL('/?connected=instagram', req.url));
    }

    return NextResponse.redirect(new URL('/?auth=error', req.url));
  } catch {
    return NextResponse.redirect(new URL('/?auth=error', req.url));
  }
}
