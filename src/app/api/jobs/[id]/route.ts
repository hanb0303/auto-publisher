import { NextRequest, NextResponse } from 'next/server';
import { deleteJob, getJob, updateJob } from '@/lib/store';
import { deleteR2Object } from '@/lib/r2';
import { CaptionsMap, PublishJob } from '@/lib/types';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const patch: Partial<PublishJob> = {};

    if ('project_name' in body || 'projectName' in body) {
      const raw = body.project_name ?? body.projectName;
      patch.project_name = typeof raw === 'string' && raw.trim() ? raw.trim() : null;
    }
    if ('video_filename' in body || 'videoFilename' in body) {
      const raw = body.video_filename ?? body.videoFilename;
      if (typeof raw === 'string' && raw.trim()) {
        patch.video_filename = raw.trim();
      }
    }
    if ('r2_object_key' in body || 'r2ObjectKey' in body) {
      const raw = body.r2_object_key ?? body.r2ObjectKey;
      patch.r2_object_key = raw ? String(raw) : null;
    }
    if ('file_size' in body || 'fileSize' in body) {
      const raw = body.file_size ?? body.fileSize;
      patch.file_size = Number(raw || 0);
    }
    if ('captions' in body && body.captions) {
      patch.captions = body.captions as CaptionsMap;
    }

    const updated = await updateJob(id, patch);
    if (!updated) {
      return NextResponse.json({ error: '프로젝트를 찾을 수 없어요.' }, { status: 404 });
    }
    const full = await getJob(id);
    return NextResponse.json({ job: full || updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '프로젝트 수정에 실패했어요.' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const job = await getJob(id);
    if (job?.r2_object_key) {
      await deleteR2Object(job.r2_object_key).catch(() => {});
    }
    await deleteJob(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '프로젝트 삭제에 실패했어요.' },
      { status: 500 }
    );
  }
}
