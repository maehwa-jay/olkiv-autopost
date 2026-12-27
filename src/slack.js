// Slack 알림 (GitHub Actions에서 실행). SLACK_BOT_TOKEN, SLACK_CHANNEL_ID가 없으면 아무것도 하지 않는다.
//   node src/slack.js draft  <date> <issueNumber> <issueUrl>   초안 미리보기 + [승인] 버튼, 메시지 ts를 .slack-ts에 저장
//   node src/slack.js reply  <ts> <file>                        스레드에 답글 (게시 결과 등)
//   node src/slack.js notify <text>                             채널에 한 줄 알림 (실패 알림 등)
import { readFile, writeFile } from "node:fs/promises";
import { draftDir, readJSON, publicUrl, log } from "./common.js";

const FORMAT_LABEL = { single: "카드 1장", carousel: "카드뉴스", reel: "릴스" };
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

/** 초안 → Slack Block Kit 메시지 */
export function draftBlocks({ date, post, media, issueNumber, issueUrl, url }) {
  const p = post.post || post; // 예전 post.json 호환
  const m = post.media || media || { type: "single", images: ["card.jpg"] };
  const count = m.type === "carousel" ? ` ${m.images.length}장` : "";
  const blocks = [
    { type: "header", text: { type: "plain_text", text: `📝 ${date} 게시물 초안 · ${FORMAT_LABEL[m.type]}${count}` } },
  ];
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
          text: { type: "plain_text", text: "✅ 승인하고 게시" },
          value: String(issueNumber),
          confirm: {
            title: { type: "plain_text", text: "게시할까요?" },
            text: { type: "mrkdwn", text: "Threads와 Instagram에 바로 올라갑니다." },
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

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!slackEnabled()) {
    log("slack.skip", { reason: "SLACK_BOT_TOKEN/SLACK_CHANNEL_ID 없음", cmd });
    return;
  }
  const channel = process.env.SLACK_CHANNEL_ID;
  if (cmd === "draft") {
    const [date, issueNumber, issueUrl] = args;
    const post = await readJSON(`${draftDir(date)}/post.json`);
    const ref = process.env.GITHUB_SHA;
    const url = (f) => publicUrl(date, f, { ref });
    const res = await api("chat.postMessage", {
      channel,
      text: `📝 ${date} 게시물 초안이 준비됐어요`,
      blocks: draftBlocks({ date, post, issueNumber, issueUrl, url }),
      unfurl_links: false,
    });
    log("slack.draft", { date, issueNumber, ts: res.ts });
    await writeFile(".slack-ts", res.ts); // 워크플로가 읽어 Issue에 기록한다 (결과를 같은 스레드에 달기 위해)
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

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    // Slack 알림 실패가 초안·게시 자체를 망치지 않게, 로그만 남기고 0으로 끝낸다
    log("slack.error", { error: e.message });
    console.error(`⚠️ ${e.message}`);
  });
}
