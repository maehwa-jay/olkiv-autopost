// 장면 목록(slides)을 카드 JPEG 여러 장 또는 릴스 MP4로 만든다.
// Instagram 게시 API는 이미지로 JPEG만 받으므로 JPEG로 만든다.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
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

/** 릴스: 1080×1920, 30fps MP4(H.264 + 무음 AAC)와 커버 이미지를 만든다 */
export async function renderReel(slides, outDir, { fps = 30 } = {}) {
  const browser = await chromium.launch();
  const video = "reel.mp4", cover = "reel-cover.jpg";
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    await page.goto(tpl("reel.html"));
    await page.evaluate(() => document.fonts.ready);
    const duration = await page.evaluate((s) => window.setup(s), slides);

    // 커버: 첫 장면이 다 나타난 순간
    await page.evaluate(() => window.seek(1.2));
    await page.screenshot({ path: path.join(outDir, cover), type: "jpeg", quality: 92 });

    // 프레임을 ffmpeg로 바로 흘려보낸다 (디스크에 프레임을 남기지 않음)
    const ff = spawn("ffmpeg", [
      "-y", "-loglevel", "error",
      "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
      "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
      "-shortest", "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
      "-r", String(fps), "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
      path.join(outDir, video),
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
    return { video, cover, duration };
  } finally {
    await browser.close();
  }
}
