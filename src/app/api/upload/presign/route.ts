import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createUploadPresignedUrl, isR2Configured } from '@/lib/r2';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const filename = String(body.filename || 'video.mp4');
    const contentType = String(body.contentType || 'video/mp4');
    const isScheduled = Boolean(body.isScheduled);
    const isDraft = Boolean(body.isDraft);

    if (!['video/mp4', 'video/quicktime'].includes(contentType)) {
      return NextResponse.json(
        { error: 'MP4 또는 MOV 영상 파일만 업로드할 수 있어요.' },
        { status: 400 }
      );
    }

    // drafts/: kept until the project is deleted (no lifecycle rule)
    const prefix = isDraft ? 'uploads/drafts' : isScheduled ? 'uploads/scheduled' : 'uploads/temp';
    const ext = filename.toLowerCase().endsWith('.mov') ? 'mov' : 'mp4';
    const objectKey = `${prefix}/${Date.now()}-${crypto.randomUUID()}.${ext}`;

    if (!isR2Configured()) {
      return NextResponse.json({
        mode: 'demo',
        objectKey,
        uploadUrl: null,
      });
    }

    const uploadUrl = await createUploadPresignedUrl(objectKey, contentType);
    return NextResponse.json({
      mode: 'r2',
      objectKey,
      uploadUrl,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '업로드 URL 발급에 실패했어요.' },
      { status: 500 }
    );
  }
}
