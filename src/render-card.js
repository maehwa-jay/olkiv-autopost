// HTML 템플릿에 문구를 넣어 1080×1350 JPEG 카드로 저장한다.
// Instagram 게시 API는 JPEG만 받으므로 JPEG로 만든다.
import { chromium } from "playwright";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./common.js";

const TEMPLATE = path.join(ROOT, "src/templates/card.html");

export async function renderCard({ tag, headline, subline }, outFile) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
    await page.goto(pathToFileURL(TEMPLATE).href);
    await page.evaluate(
      ({ tag, headline, subline }) => {
        document.getElementById("tag").textContent = tag;
        document.getElementById("headline").textContent = headline.replace(/\\n/g, "\n");
        document.getElementById("subline").textContent = subline;
        // 제목이 길면 글자 크기를 줄여 카드 안에 맞춘다
        const h = document.getElementById("headline");
        let size = 104;
        while (h.scrollWidth > h.clientWidth + 1 || h.offsetHeight > 400) {
          size -= 4;
          h.style.fontSize = size + "px";
          if (size <= 64) break;
        }
      },
      { tag, headline, subline },
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: outFile, type: "jpeg", quality: 92 });
  } finally {
    await browser.close();
  }
}
