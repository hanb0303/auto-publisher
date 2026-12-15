import { GoogleGenAI, Type } from '@google/genai';

export interface HindiYouTubeAssets {
  title: string;
  description: string;
  srt: string;
}

const MAX_INLINE_VIDEO_BYTES = 15 * 1024 * 1024; // 15 MB (safe under Gemini 20 MB inline limit)

/**
 * Generates Hindi (`hi`) YouTube localization (title + description) and `.srt` subtitles
 * using Gemini. Uses inline video audio/visuals when <= 15 MB, otherwise falls back to
 * translating the title/description into timed `.srt` cues.
 */
export async function generateHindiYouTubeAssets(params: {
  title: string;
  body: string;
  videoBuffer?: Buffer | null;
}): Promise<HindiYouTubeAssets | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const ai = new GoogleGenAI({ apiKey });
  const useVideo = Boolean(
    params.videoBuffer &&
      params.videoBuffer.length > 0 &&
      params.videoBuffer.length <= MAX_INLINE_VIDEO_BYTES
  );

  const prompt = useVideo
    ? `You are a Hindi localization expert for YouTube Shorts.
1. Translate the video's title and description into natural, engaging Hindi (Devanagari script). Keep hashtags relevant and concise.
2. Listen to the spoken narration and read any on-screen text in the attached video, then produce accurate timed SubRip (.srt) subtitles in Hindi matching the video's spoken timing.
3. Ensure valid SRT format (1-indexed sequence numbers, HH:MM:SS,mmm --> HH:MM:SS,mmm timestamps, non-empty text).

Original Title: ${params.title}
Original Description:
${params.body}`
    : `You are a Hindi localization expert for YouTube Shorts.
1. Translate the video's title and description into natural, engaging Hindi (Devanagari script). Keep hashtags relevant and concise.
2. Convert the key points of the title and description into short, natural Hindi SubRip (.srt) subtitle cues spaced across an 18-second YouTube Short (e.g., 5–6 cues of 2.5–3.5 seconds each starting at 00:00:00,000).
3. Ensure valid SRT format (1-indexed sequence numbers, HH:MM:SS,mmm --> HH:MM:SS,mmm timestamps, non-empty text).

Original Title: ${params.title}
Original Description:
${params.body}`;

  const contents = useVideo && params.videoBuffer
    ? [
        {
          inlineData: {
            mimeType: 'video/mp4',
            data: params.videoBuffer.toString('base64'),
          },
        },
        { text: prompt },
      ]
    : prompt;

  const response = await ai.models.generateContent({
    model: useVideo ? 'gemini-2.5-flash' : 'gemini-3.5-flash-lite',
    contents,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          srt: { type: Type.STRING },
        },
        required: ['title', 'description', 'srt'],
      },
    },
  });

  let parsed: Partial<HindiYouTubeAssets> = {};
  try {
    parsed = JSON.parse(response.text || '{}') as Partial<HindiYouTubeAssets>;
  } catch {
    return null;
  }
  if (!parsed.title && !parsed.srt) return null;
  return {
    title: (parsed.title || params.title).slice(0, 100),
    description: parsed.description || params.body,
    srt: (parsed.srt || '').trim(),
  };
}
