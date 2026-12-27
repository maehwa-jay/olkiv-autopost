// 나레이션 음성 합성.
// - google: Google Cloud Text-to-Speech (GOOGLE_TTS_API_KEY). 상업적 사용 가능, 매달 무료 사용량 있음. Actions 기본값.
// - say: macOS 내장 음성. 이 Mac에서 미리 들어 보는 용도로만 쓴다 (NARRATION_ENGINE=say).
// 둘 다 없으면 null을 돌려주고, 릴스는 나레이션 없이 음악만 넣는다.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile } from "node:fs/promises";

const run = promisify(execFile);

export function ttsEngine() {
  if (process.env.NARRATION_ENGINE === "none") return null;
  if (process.env.NARRATION_ENGINE === "say") return process.platform === "darwin" ? "say" : null;
  if (process.env.GOOGLE_TTS_API_KEY) return "google";
  return null;
}

export async function audioDuration(file) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
  return parseFloat(stdout);
}

/** text를 음성 파일로 만든다. 돌려주는 값: { file, duration } 또는 엔진이 없으면 null */
export async function synthesize(text, outBase) {
  const engine = ttsEngine();
  if (!engine || !text.trim()) return null;
  let file;
  if (engine === "google") {
    file = `${outBase}.mp3`;
    const res = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(process.env.GOOGLE_TTS_API_KEY)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode: "ko-KR", name: process.env.TTS_VOICE || "ko-KR-Neural2-A" },
        audioConfig: { audioEncoding: "MP3", speakingRate: Number(process.env.TTS_RATE || 1.05), sampleRateHertz: 44100 },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.audioContent) throw new Error(`Google TTS 실패 (${res.status}): ${data.error?.message || "응답 없음"}`);
    await writeFile(file, Buffer.from(data.audioContent, "base64"));
  } else {
    file = `${outBase}.aiff`;
    await run("say", ["-v", process.env.SAY_VOICE || "Yuna", "-r", "200", "-o", file, text]);
  }
  return { file, duration: await audioDuration(file), engine };
}
