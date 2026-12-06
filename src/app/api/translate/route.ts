import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI, Type } from '@google/genai';

export async function POST(req: NextRequest) {
  try {
    const { title, body } = await req.json();
    const koTitle = String(title || '').trim();
    const koBody = String(body || '').trim();

    if (!koTitle && !koBody) {
      return NextResponse.json(
        { error: '번역할 국문 제목이나 문구를 먼저 입력해 주세요.' },
        { status: 400 }
      );
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            'GEMINI_API_KEY가 설정되지 않았어요. .env.local에 키를 추가하면 자동 번역이 동작합니다.',
        },
        { status: 400 }
      );
    }

    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: `다음 한국어 숏폼 영상 제목과 본문(해시태그 포함)을 중국어(간체, 샤오홍슈 자연스러운 현지 스타일)와 영어로 번역해 주세요.
규칙:
1. 중문 제목(zh.title)은 반드시 20자 이내로 작성하세요.
2. 해시태그는 각 언어권에서 실제로 많이 검색되는 현지 해시태그로 자연스럽게 변환하세요.
3. 줄바꿈을 유지하세요.

국문 제목: ${koTitle}
국문 본문:
${koBody}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            zh: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                body: { type: Type.STRING },
              },
              required: ['title', 'body'],
            },
            en: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                body: { type: Type.STRING },
              },
              required: ['title', 'body'],
            },
          },
          required: ['zh', 'en'],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}');
    return NextResponse.json(parsed);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '번역 생성에 실패했어요.' },
      { status: 500 }
    );
  }
}
