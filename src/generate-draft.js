// 하루치(오전·오후·저녁) 초안을 만든다: 주제 선택 → Claude 문구 → 카드/릴스 렌더링 → drafts/<YYYY-MM-DD_HHMM>/
//   node src/generate-draft.js                 내일(한국 시간) 세 칸 생성. DRAFT_DATE=YYYY-MM-DD 로 날짜 지정
//   node src/generate-draft.js --mock          Claude 없이 예시 문구로 확인
//   SLOTS=afternoon node src/generate-draft.js 특정 칸만
// 이미 초안이 있는 칸은 건너뛴다. 한 칸이 실패해도 나머지는 만든다.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { ROOT, todayKST, writeJSON, loadHistory, draftDir, publicUrl, log, loadSchedule, slotsFor, slotTitle, recentDrafts } from "./common.js";
import { writePost, normalize } from "./write-post.js";
import { renderCards, renderReel } from "./render-media.js";
import { buildIssueBody } from "./issue-body.js";
import { pickTopics, loadTopics } from "./topics.js";

const MOCK = process.argv.includes("--mock");

function tomorrowKST() {
  return new Date(Date.parse(todayKST()) + 86400000).toISOString().slice(0, 10);
}
const date = process.env.DRAFT_DATE || tomorrowKST();

const MOCK_SLIDES = [
  { kind: "cover", tag: "가상 사례", title: "카페 자동화,\\n뭐부터\\n시작할까요?", body: "단골 관리·원두 재고·마감 정산, 순서를 정해 봤습니다", narration: "마감하고 계산기 앞에 다시 앉는 밤, 있으시죠?" },
  { kind: "point", tag: "", title: "마감 정산", body: "매일 하는 일이라 가장 먼저 봅니다.\n카드·현금·배달 매출을 한 화면에 모읍니다.", narration: "매일 하는 일부터 줄이는 게 효과가 큽니다." },
  { kind: "point", tag: "", title: "원두 재고", body: "기준 아래로 내려가면 알림이 옵니다.\n주말 아침에 원두가 모자라는 일을 줄입니다.", narration: "떨어지기 전에 알려 주면 장사가 멈추지 않죠." },
  { kind: "point", tag: "", title: "단골 관리", body: "자주 드시는 메뉴와 마지막 방문일을 기록합니다.", narration: "여유가 생기면 단골을 챙길 차례입니다." },
  { kind: "cta", tag: "", title: "우리 가게는\\n뭐부터 할까요?", body: "DM으로 \"카페\"라고 보내 주세요. 무료로 상담해 드립니다.", narration: "우리 가게는 뭐부터 할지, 편하게 물어보세요." },
];

function mockPost(format) {
  return normalize({
    format,
    slides: MOCK_SLIDES,
    threads_text: "마감하고 계산기 앞에 다시 앉는 밤, 있으시죠.\n\n예를 들어 동네 카페라면 마감 정산 → 원두 재고 → 단골 관리 순서로 자동화를 봅니다.\n사장님 가게는 뭐가 제일 번거로우세요?",
    instagram_caption: "☕ 문 닫고 영수증과 엑셀 앞에 다시 앉는 밤.\n\n예를 들어 동네 카페라고 가정하고 자동화 순서를 정해 봤습니다. (가상의 예시입니다)\n\n👉 DM으로 \"카페\"라고 보내 주세요.",
    hashtags: ["#카페운영", "#소상공인", "#업무자동화", "#맞춤개발", "#OlkivLabs"],
    audio: { music: process.env.MOCK_MUSIC || "warm", narration: true, reason: "예시: 가상 사례라 따뜻한 음악, 순서를 설명하므로 나레이션" },
  });
}


/** Slack /topic 으로 들어온 요청 주제 (GitHub Issue, topic 라벨). gh가 없거나 실패하면 빈 목록 */
function loadQueue() {
  try {
    const out = execFileSync("gh", ["issue", "list", "--label", "topic", "--state", "open", "--json", "number,title,body", "--limit", "20"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return JSON.parse(out)
      .sort((a, b) => a.number - b.number)
      .map((i) => ({ number: i.number, text: (i.body || "").split("\n---")[0].trim() || i.title.replace(/^💡\s*주제:\s*/, "") }));
  } catch {
    return [];
  }
}

function seedOf(id) {
  return [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
}

async function makeDraft({ slot, topic, brand, recentHeadlines }) {
  const id = slot.id;
  log("draft.start", { id, topic: topic.id, angle: topic.angle, reel: slot.reel, mock: MOCK });
  let post, meta = {};
  if (MOCK) {
    post = mockPost(slot.reel ? "reel" : "carousel");
  } else {
    const r = await writePost({ brand, topic, recentHeadlines, reelDay: slot.reel, slot });
    post = r.post;
    meta = { model: r.model, input_tokens: r.usage.input_tokens, output_tokens: r.usage.output_tokens };
  }
  const dir = draftDir(id);
  await mkdir(dir, { recursive: true });
  let media;
  if (post.format === "reel") {
    const r = await renderReel(post.slides, dir, { audio: post.audio, seed: seedOf(id) });
    media = { type: "reel", video: r.video, cover: r.cover, duration: Math.round(r.duration * 10) / 10, audio: r.audio };
    if (r.audio.note) log("draft.warn", { id, message: r.audio.note });
  } else {
    media = { type: post.format, images: await renderCards(post.slides, dir) };
  }
  const slotInfo = { key: slot.key, label: slot.label, time: slot.time, publishAt: slot.publishAt, title: slotTitle(slot), reel: slot.reel };
  await writeJSON(path.join(dir, "post.json"), { id, date: slot.date, slot: slotInfo, topic, post, media, meta });
  // 이슈 미리보기는 브랜치 기준 주소를 쓴다 (게시할 때는 커밋 SHA 기준 주소를 다시 만든다)
  const ref = process.env.GITHUB_REF_NAME || "main";
  const url = (f) => publicUrl(id, f, { ref }) || f;
  await writeFile(path.join(dir, "issue.md"), buildIssueBody({ id, slot: slotInfo, topic, post, media, url }));
  log("draft.done", { id, format: post.format, slides: post.slides.length, ...meta });
  return post;
}

async function main() {
  const schedule = await loadSchedule();
  const only = (process.env.SLOTS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const history = await loadHistory();
  const slots = slotsFor(schedule, date).filter(
    (s) => (!only.length || only.includes(s.key)) && !existsSync(path.join(draftDir(s.id), "post.json")) && !history.posts[s.id],
  );
  if (!slots.length) {
    log("draft.skip", { date, reason: "만들 칸 없음 (이미 초안이 있음)" });
    return;
  }
  const recent = await recentDrafts(40);
  const catalog = await loadTopics();
  const queue = MOCK ? [] : loadQueue();
  const picks = pickTopics({ slots, recent, queue, catalog, seed: seedOf(date) });
  const brand = await readFile(path.join(ROOT, "brand/brand.md"), "utf8");
  const recentHeadlines = recent.slice(0, 21).map((r) => r.headline).filter(Boolean);

  let failed = 0;
  for (const slot of slots) {
    try {
      const post = await makeDraft({ slot, topic: picks.get(slot.id), brand, recentHeadlines });
      recentHeadlines.unshift(post.slides[0].title);
    } catch (e) {
      failed++;
      log("draft.error", { id: slot.id, message: e.message });
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  log("draft.error", { message: e.message });
  process.exit(1);
});
