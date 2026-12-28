// 장면 목록(slides)을 카드 JPEG 여러 장 또는 릴스 MP4로 만든다.
// Instagram 게시 API는 이미지로 JPEG만 받으므로 JPEG로 만든다.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import { ROOT } from "./common.js";

const tpl = (name) => pathToFileURL(path.join(ROOT, "src/templates", name)).href;

/** 카드 1장 또는 캐러셀: card-1.jpg, card-2.jpg ... 를 만들고 파일 이름 목록을 돌려준다 */
export async function renderCards(slides, outDir) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
    await page.goto(tpl("card.html"));
    await page.evaluate(() => document.fonts.ready);
    const files = [];
    let pointNo = 0;
    for (let i = 0; i < slides.length; i++) {
      if (slides[i].kind === "point") pointNo++;
      await page.evaluate(([s, i, n, p]) => window.renderSlide(s, i, n, p), [slides[i], i, slides.length, pointNo]);
      const name = `card-${i + 1}.jpg`;
      await page.screenshot({ path: path.join(outDir, name), type: "jpeg", quality: 92 });
      files.push(name);
    }
    return files;
  } finally {
    await browser.close();
  }
}

const BASE_DUR = { cover: 3.2, point: 4.0, cta: 3.8 };
// 모션 릴스(3D) 장면별 기본 길이. motion.html의 DUR와 같게 둔다
const MOTION_DUR = { hook: 3.4, chaos: 3.6, order: 4.0, flow: 4.6, device: 4.6, steps: 4.6, outro: 4.2 };

// 3D 템플릿은 ES 모듈(three.js)을 불러오므로 file:// 대신 가짜 주소로 띄우고 요청을 파일로 돌려준다
const ORIGIN = "http://olkiv.local";
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" };
async function openMotionPage(browser) {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  page.on("pageerror", (e) => console.error(JSON.stringify({ event: "motion.pageerror", message: e.message })));
  await page.route(`${ORIGIN}/**`, async (route) => {
    const u = new URL(route.request().url());
    let file;
    if (u.pathname.startsWith("/vendor/jsm/")) file = path.join(ROOT, "node_modules/three/examples/jsm", u.pathname.slice(12));
    else if (u.pathname.startsWith("/vendor/")) file = path.join(ROOT, "node_modules/three/build", u.pathname.slice(8));
    else file = path.join(ROOT, "src/templates", path.basename(u.pathname));
    try {
      route.fulfill({ status: 200, contentType: MIME[path.extname(file)] || "application/octet-stream", body: await readFile(file) });
    } catch {
      route.fulfill({ status: 404, body: "not found" });
    }
  });
  await page.goto(`${ORIGIN}/motion.html`);
  await page.waitForFunction(() => window.ready === true, null, { timeout: 30000 });
  return page;
}

// GPU가 없는 CI에서도 WebGL이 돌도록 소프트웨어 렌더러(SwiftShader)를 쓴다. MOTION_GPU=1이면 기기 GPU 사용
const GL_ARGS = process.env.MOTION_GPU === "1" ? [] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const NARR_LEAD = 0.35; // 장면이 시작하고 나레이션이 나오기까지 (초)
const NARR_TAIL = 0.6; // 나레이션이 끝나고 다음 장면까지 여유 (초)

function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args], { stdio: ["pipe", "inherit", "pipe"] });
    let err = "";
    ff.stderr.on("data", (d) => (err += d));
    ff.on("error", (e) => reject(e.code === "ENOENT" ? new Error("ffmpeg가 없습니다") : e));
    ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg 실패 (${code}): ${err.slice(0, 600)}`))));
    ff.stdin.end();
  });
}

/**
 * 릴스: 1080×1920, 30fps MP4(H.264 + AAC)와 커버 이미지를 만든다.
 * audio: { music: "calm"|"warm"|"upbeat"|"tech"|"none", narration: boolean }
 * 나레이션이 있으면 장면 길이를 말하는 시간에 맞추고, 말하는 동안 음악을 줄인다(사이드체인 덕킹).
 */
export async function renderReel(slides, outDir, { audio = { music: "none", narration: false }, seed = 1, fps = 30, motion = false } = {}) {
  const video = "reel.mp4", cover = "reel-cover.jpg";
  const silent = path.join(outDir, "_video.mp4");
  const temp = [silent];

  // 1) 나레이션: 장면마다 음성 파일을 만들고 길이를 잰다
  const voices = [];
  let narrationInfo = null, narrationNote = null;
  if (audio.narration) {
    const { synthesize, ttsEngine } = await import("./tts.js");
    if (!ttsEngine()) {
      narrationNote = "TTS 설정이 없어 나레이션을 넣지 않았습니다 (GOOGLE_TTS_API_KEY)";
    } else {
      for (let i = 0; i < slides.length; i++) {
        const v = await synthesize(slides[i].narration || "", path.join(outDir, `_voice-${i + 1}`));
        voices[i] = v;
        if (v) {
          temp.push(v.file);
          narrationInfo = { engine: v.engine, voice: v.engine === "google" ? process.env.TTS_VOICE || "ko-KR-Neural2-A" : process.env.SAY_VOICE || "Yuna" };
        }
      }
    }
  }
  const durations = slides.map((s, i) =>
    Math.max((motion ? MOTION_DUR[s.type] : BASE_DUR[s.kind]) || 3.5, voices[i] ? NARR_LEAD + voices[i].duration + NARR_TAIL : 0),
  );

  // 2) 화면: 프레임을 ffmpeg로 바로 흘려보내 무음 영상을 만든다
  const browser = await chromium.launch(motion ? { args: GL_ARGS } : {});
  let duration, starts;
  try {
    let page;
    if (motion) {
      page = await openMotionPage(browser);
    } else {
      page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
      await page.goto(tpl("reel.html"));
    }
    await page.evaluate(() => document.fonts.ready);
    duration = await page.evaluate(([s, d]) => window.setup(s, d), [slides, durations]);
    starts = await page.evaluate(() => window.sceneStarts());

    await page.evaluate((t) => window.seek(t), motion ? 1.6 : 1.2); // 커버: 첫 장면이 다 나타난 순간
    await page.screenshot({ path: path.join(outDir, cover), type: "jpeg", quality: 92 });

    const ff = spawn("ffmpeg", [
      "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
      "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(fps), silent,
    ], { stdio: ["pipe", "inherit", "pipe"] });
    let ffErr = "";
    ff.stderr.on("data", (d) => (ffErr += d));
    const done = new Promise((resolve, reject) => {
      ff.on("error", (e) => reject(e.code === "ENOENT" ? new Error("ffmpeg가 없습니다") : e));
      ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg 실패 (${code}): ${ffErr.slice(0, 400)}`))));
    });
    const frames = Math.round(duration * fps);
    for (let f = 0; f < frames; f++) {
      await page.evaluate((t) => window.seek(t), f / fps);
      const buf = await page.screenshot({ type: "jpeg", quality: 90 });
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
    }
    ff.stdin.end();
    await done;
  } finally {
    await browser.close();
  }

  // 3) 배경음악
  let musicInfo = null;
  if (audio.music && audio.music !== "none") {
    const { pickMusic } = await import("./music.js");
    musicInfo = await pickMusic(audio.music, duration + 1, outDir, seed);
    if (musicInfo.source === "generated") temp.push(musicInfo.file);
  }

  // 4) 소리 섞기: 나레이션(장면 시작 + 0.35초) + 음악(나레이션 중 덕킹) → 라우드니스 맞추기
  const inputs = ["-i", silent];
  const filters = [];
  let idx = 1, musicLabel = null;
  if (musicInfo) {
    inputs.push("-stream_loop", "-1", "-i", musicInfo.file);
    const vol = narrationInfo ? 0.55 : 0.9;
    filters.push(`[${idx}:a]aresample=44100,atrim=0:${duration.toFixed(2)},afade=t=in:d=0.8,afade=t=out:st=${Math.max(duration - 2, 0).toFixed(2)}:d=2,volume=${vol}[m]`);
    musicLabel = "[m]";
    idx++;
  }
  const narrLabels = [];
  voices.forEach((v, i) => {
    if (!v) return;
    inputs.push("-i", v.file);
    const ms = Math.round((starts[i] + NARR_LEAD) * 1000);
    filters.push(`[${idx}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[v${i}]`);
    narrLabels.push(`[v${i}]`);
    idx++;
  });
  let mixLabel;
  if (narrLabels.length) {
    filters.push(`${narrLabels.join("")}amix=inputs=${narrLabels.length}:normalize=0,apad[narr]`);
    if (musicLabel) {
      filters.push(`[narr]asplit=2[n1][n2]`, `${musicLabel}[n1]sidechaincompress=threshold=0.02:ratio=6:attack=30:release=500[md]`, `[md][n2]amix=inputs=2:normalize=0:duration=first[mix]`);
    } else {
      filters.push(`[narr]anull[mix]`);
    }
    mixLabel = "[mix]";
  } else if (musicLabel) {
    mixLabel = musicLabel;
  }
  const outArgs = ["-map", "0:v", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-t", duration.toFixed(2), "-movflags", "+faststart", path.join(outDir, video)];
  if (mixLabel) {
    filters.push(`${mixLabel}loudnorm=I=-14:TP=-1.5:LRA=11,aresample=44100[aout]`);
    await ffmpeg([...inputs, "-filter_complex", filters.join(";"), "-map", "[aout]", ...outArgs]);
  } else {
    await ffmpeg([...inputs, "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100", "-map", "1:a", ...outArgs]);
  }

  const { rm } = await import("node:fs/promises");
  await Promise.all(temp.map((f) => rm(f, { force: true })));

  return {
    video, cover, duration,
    audio: {
      music: musicInfo ? { mood: musicInfo.mood, source: musicInfo.source, ...(musicInfo.name ? { file: musicInfo.name } : {}) } : null,
      narration: narrationInfo,
      ...(narrationNote ? { note: narrationNote } : {}),
    },
  };
}
