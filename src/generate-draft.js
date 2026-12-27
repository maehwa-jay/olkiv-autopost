// 오늘의 초안을 만든다: 주제 선택 → Claude 문구 작성 → 카드 이미지 → drafts/YYYY-MM-DD/
//   node src/generate-draft.js          실제 생성 (로그인된 Claude Code 또는 CLAUDE_CODE_OAUTH_TOKEN 필요)
//   node src/generate-draft.js --mock   Claude 없이 예시 문구로 카드만 확인
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { ROOT, todayKST, readJSON, writeJSON, loadHistory, draftDir, publicImageUrl, log } from "./common.js";
import { writePost } from "./write-post.js";
import { renderCard } from "./render-card.js";
import { buildIssueBody } from "./issue-body.js";

const MOCK = process.argv.includes("--mock");
const date = process.env.DRAFT_DATE || todayKST();

const MOCK_POST = {
  card_tag: "업무 자동화",
  card_headline: "엑셀로 버티던 예약,\\n이제 앱이 챙깁니다",
  card_subline: "우리 가게에 꼭 맞는 도구를 작게, 빠르게 만들어 드립니다.",
  threads_text:
    "예약은 카톡으로 받고, 정리는 엑셀에, 확인 문자는 손으로.\n하루 30분씩 새는 시간, 한 달이면 15시간입니다.\n\nOlkiv Labs는 이런 반복 업무를 가게에 꼭 맞는 작은 도구로 바꿔 드립니다.\n가장 귀찮은 한 가지만 알려 주세요. 거기서부터 시작합니다 🙌",
  instagram_caption:
    "📅 예약은 카톡, 정리는 엑셀, 확인 문자는 손으로.\n\n예를 들어 하루 30분씩이면 한 달에 15시간이 반복 업무에 들어갑니다.\nOlkiv Labs는 이런 일을 우리 가게에 꼭 맞는 작은 도구로 바꿔 드립니다.\n\n✔ 쓰던 방식 그대로, 필요한 기능만\n✔ 가장 아픈 한 가지부터 작게 시작\n\n👉 프로필 링크에서 편하게 문의하세요.",
  hashtags: ["#소상공인", "#업무자동화", "#맞춤개발", "#자영업", "#예약관리", "#OlkivLabs"],
};

async function pickTopic(history) {
  const { topics } = await readJSON(path.join(ROOT, "brand/topics.json"), { topics: [] });
  if (!topics.length) throw new Error("brand/topics.json에 주제가 없습니다");
  const recent = Object.entries(history.posts)
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 7)
    .map(([, p]) => p.topicId);
  const dayIndex = Math.floor(Date.parse(date) / 86400000);
  for (let i = 0; i < topics.length; i++) {
    const t = topics[(dayIndex + i) % topics.length];
    if (!recent.includes(t.id)) return t;
  }
  return topics[dayIndex % topics.length];
}

async function main() {
  const history = await loadHistory();
  if (history.posts[date]?.threads || history.posts[date]?.instagram) {
    log("draft.skip", { date, reason: "이미 게시된 날짜" });
    return;
  }
  const topic = await pickTopic(history);
  const brand = await readFile(path.join(ROOT, "brand/brand.md"), "utf8");
  const recentHeadlines = Object.values(history.posts).slice(-14).map((p) => p.headline).filter(Boolean);
  log("draft.start", { date, topic: topic.id, mock: MOCK });

  let post, meta = {};
  if (MOCK) {
    post = MOCK_POST;
  } else {
    const r = await writePost({ brand, topic, recentHeadlines });
    post = r.post;
    meta = { model: r.model, input_tokens: r.usage.input_tokens, output_tokens: r.usage.output_tokens };
  }

  const dir = draftDir(date);
  await mkdir(dir, { recursive: true });
  await renderCard({ tag: post.card_tag, headline: post.card_headline, subline: post.card_subline }, path.join(dir, "card.jpg"));
  await writeJSON(path.join(dir, "post.json"), { date, topic, post, meta });

  const imageUrl = publicImageUrl(date) || "card.jpg";
  await writeFile(path.join(dir, "issue.md"), buildIssueBody({ date, topic, post, imageUrl }));
  log("draft.done", { date, dir: path.relative(ROOT, dir), ...meta });
}

main().catch((e) => {
  log("draft.error", { message: e.message });
  process.exit(1);
});
