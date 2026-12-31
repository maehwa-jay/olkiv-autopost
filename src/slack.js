// Slack 알림 (GitHub Actions에서 실행). SLACK_BOT_TOKEN, SLACK_CHANNEL_ID가 없으면 아무것도 하지 않는다.
//   node src/slack.js draft  <date> <issueNumber> <issueUrl>   초안 미리보기 + [승인] 버튼, 메시지 ts를 .slack-ts에 저장
//   node src/slack.js reply  <ts> <file>                        스레드에 답글 (게시 결과 등)
//   node src/slack.js notify <text>                             채널에 한 줄 알림 (실패 알림 등)
import { pathToFileURL } from "node:url";
import { readFile, writeFile } from "node:fs/promises";
import { draftDir, readJSON, publicUrl, log } from "./common.js";

const FORMAT_LABEL = { single: "카드 1장", carousel: "카드뉴스", reel: "릴스" };
const ROLE_LABEL = { brand: "Olkiv 홍보", ai: "AI 주목" };
const MUSIC_LABEL = { calm: "차분", warm: "따뜻", upbeat: "경쾌", tech: "테크" };

export function slackEnabled() {
  return Boolean(process.env.SLACK_BOT_TOKEN && process.env.SLACK_CHANNEL_ID);
}

async function api(method, body) {
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`, "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`Slack ${method} 실패: ${data.error}`);
  return data;
}

const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
// Slack mrkdwn에서 깨지는 문자만 바꾼다
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** 스레드 답글 (ts가 없으면 채널에). Slack 설정이 없으면 아무것도 하지 않는다. 실패해도 예외를 던지지 않는다 */
export async function slackReply(ts, markdown) {
  if (!slackEnabled()) return;
  try {
    await api("chat.postMessage", { channel: process.env.SLACK_CHANNEL_ID, thread_ts: ts || undefined, text: toMrkdwn(markdown), unfurl_links: false });
  } catch (e) {
    log("slack.error", { error: e.message });
  }
}

/** 초안 → Slack Block Kit 메시지 */
export function draftBlocks({ date, post, media, issueNumber, issueUrl, url }) {
  const p = post.post || post; // 예전 post.json 호환
  const m = post.media || media || { type: "single", images: ["card.jpg"] };
  const count = m.type === "carousel" ? ` ${m.images.length}장` : "";
  const when = post.slot?.title ? `${post.slot.title} 게시` : `${date} 게시물`;
  const blocks = [
    { type: "header", text: { type: "plain_text", text: `📝 ${when} · ${m.style === "motion" ? "3D 모션 릴스" : FORMAT_LABEL[m.type]}${count}` } },
  ];
  if (post.topic?.pillar) {
    const angle = post.topic.angle ? ` · ${post.topic.angle}` : "";
    const req = post.topic.queueIssue ? " (요청 주제)" : "";
    const role = post.slot?.role ? `*${ROLE_LABEL[post.slot.role]}* · ` : "";
    const t = post.topic;
    const src = t.kind === "ai" && t.sources?.length ? `\n출처: ${t.sources.map((x) => `<${x.url}|${esc(x.name)}>`).join(", ")}` : t.kind === "ai" ? "\n(웹 소식을 못 찾아 기본 설명 주제로 씀)" : "";
    const head = t.kind === "ai" && t.research ? `${t.research.scrap_ts ? "📎 스크랩 · " : ""}소식: ${esc(t.research.title)}` : `주제: ${t.pillar}${req}${angle}`;
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `${role}${head}${src}` }] });
  }
  const img = m.type === "reel" ? m.cover : m.images[0];
  blocks.push({ type: "image", image_url: url(img), alt_text: "미리보기" });
  if (m.type === "reel") {
    const a = m.audio || {};
    const music = a.music ? MUSIC_LABEL[a.music.mood] || a.music.mood : "없음";
    const narr = a.narration ? "있음" : a.note ? "생략" : "없음";
    blocks.push({
      type: "context",
      elements: [{ type: "mrkdwn", text: `▶️ <${url(m.video)}|영상 보기 (${m.duration}초)> · 음악 ${music} · 나레이션 ${narr}` }],
    });
  } else if (m.images.length > 1) {
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `첫 장만 표시 · 전체 ${m.images.length}장은 <${issueUrl}|GitHub>에서 볼 수 있어요` }] });
  }
  blocks.push(
    { type: "section", text: { type: "mrkdwn", text: `*Threads*\n${cut(esc(p.threads_text), 2800)}` } },
    { type: "section", text: { type: "mrkdwn", text: `*Instagram 캡션*\n${cut(esc(p.instagram_caption), 1200)}\n${esc((p.hashtags || []).join(" "))}` } },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          action_id: "approve",
          style: "primary",
          text: { type: "plain_text", text: post.slot?.time ? `✅ 승인 (${post.slot.time} 게시)` : "✅ 승인하고 게시" },
          value: String(issueNumber),
          confirm: {
            title: { type: "plain_text", text: "게시할까요?" },
            text: { type: "mrkdwn", text: post.slot?.time ? `${post.slot.time}에 Threads와 Instagram에 올라갑니다. 이미 지났으면 바로 올라갑니다.` : "Threads와 Instagram에 바로 올라갑니다." },
            confirm: { type: "plain_text", text: "게시" },
            deny: { type: "plain_text", text: "취소" },
          },
        },
        { type: "button", action_id: "open_issue", text: { type: "plain_text", text: "✏️ GitHub에서 수정" }, url: issueUrl },
      ],
    },
    { type: "context", elements: [{ type: "mrkdwn", text: `문구를 고치려면 GitHub Issue #${issueNumber} 본문을 수정한 뒤 승인하세요. 승인하면 수정본이 올라갑니다.` }] },
  );
  return blocks;
}

/** 초안 하나를 Slack에 보내고 메시지 ts를 돌려준다. 이미지 주소는 GITHUB_SHA(커밋) 기준 */
export async function postDraft({ id, issueNumber, issueUrl }) {
  const post = await readJSON(`${draftDir(id)}/post.json`);
  const url = (f) => publicUrl(id, f, { ref: process.env.GITHUB_SHA });
  const when = post.slot?.title || id;
  const res = await api("chat.postMessage", {
    channel: process.env.SLACK_CHANNEL_ID,
    text: `📝 ${when} 게시물 초안이 준비됐어요`,
    blocks: draftBlocks({ date: id, post, issueNumber, issueUrl, url }),
    unfurl_links: false,
  });
  log("slack.draft", { id, issueNumber, ts: res.ts });
  return res.ts;
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!slackEnabled()) {
    log("slack.skip", { reason: "SLACK_BOT_TOKEN/SLACK_CHANNEL_ID 없음", cmd });
    return;
  }
  const channel = process.env.SLACK_CHANNEL_ID;
  if (cmd === "draft") {
    const [id, issueNumber, issueUrl] = args;
    const ts = await postDraft({ id, issueNumber, issueUrl });
    await writeFile(".slack-ts", ts); // 워크플로가 읽어 Issue에 기록한다 (결과를 같은 스레드에 달기 위해)
  } else if (cmd === "reply") {
    const [ts, file] = args;
    const text = await readFile(file, "utf8");
    await api("chat.postMessage", { channel, thread_ts: ts || undefined, text: toMrkdwn(text), unfurl_links: false });
    log("slack.reply", { ts });
  } else if (cmd === "notify") {
    await api("chat.postMessage", { channel, text: args.join(" "), unfurl_links: false });
    log("slack.notify", {});
  } else {
    throw new Error(`알 수 없는 명령: ${cmd}`);
  }
}

/** GitHub 마크다운 일부를 Slack mrkdwn으로 */
function toMrkdwn(md) {
  return md
    .replace(/^#{1,6}\s*(.+)$/gm, "*$1*")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "<$2|$1>");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    // Slack 알림 실패가 초안·게시 자체를 망치지 않게, 로그만 남기고 0으로 끝낸다
    log("slack.error", { error: e.message });
    console.error(`⚠️ ${e.message}`);
  });
}
