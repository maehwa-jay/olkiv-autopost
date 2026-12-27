// 초안 커밋 후 실행: 칸마다 승인용 이슈를 열고 Slack에 보내고, 반영한 요청 주제(/topic) 이슈를 닫는다.
//   DRAFT_DATE=YYYY-MM-DD node src/open-issues.js     (gh CLI, GH_TOKEN 필요)
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { draftDir, readJSON, loadSchedule, slotsFor, log } from "./common.js";
import { postDraft, slackEnabled } from "./slack.js";

const FORMAT_LABEL = { single: "카드 1장", carousel: "카드뉴스", reel: "릴스" };
const gh = (args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const date = process.env.DRAFT_DATE;
if (!date) throw new Error("DRAFT_DATE가 필요합니다");
// Slack 이미지 주소가 방금 커밋한 파일을 가리키도록
process.env.GITHUB_SHA = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();

for (const label of [["draft", "72e5be"], ["approved", "0e8a16"], ["published", "5319e7"], ["topic", "fbca04"]]) {
  gh(["label", "create", label[0], "--color", label[1], "--force"]);
}
const existing = JSON.parse(gh(["issue", "list", "--label", "draft", "--state", "all", "--limit", "100", "--json", "number,body"]));

let failed = false;
const schedule = await loadSchedule();
for (const slot of slotsFor(schedule, date)) {
  const file = path.join(draftDir(slot.id), "post.json");
  if (!existsSync(file)) continue;
  if (existing.some((i) => i.body?.includes(`DRAFT_ID:${slot.id} `))) {
    log("issue.exists", { id: slot.id });
    continue;
  }
  try {
    const post = await readJSON(file);
    const title = `📝 ${post.slot.title} · ${FORMAT_LABEL[post.media.type]}`;
    const url = gh(["issue", "create", "--title", title, "--label", "draft", "--body-file", path.join(draftDir(slot.id), "issue.md")]);
    const n = url.split("/").pop();
    log("issue.created", { id: slot.id, issue: n });
    if (slackEnabled()) {
      const ts = await postDraft({ id: slot.id, issueNumber: n, issueUrl: url });
      gh(["issue", "comment", n, "--body", `<!-- slack-ts:${ts} -->Slack에 초안을 보냈습니다. Slack의 [승인] 버튼이나 이 이슈의 \`/approve\` 둘 다 됩니다.`]);
    }
    if (post.topic?.queueIssue) {
      const q = String(post.topic.queueIssue);
      gh(["issue", "comment", q, "--body", `#${n} (${post.slot.title}) 초안으로 만들었습니다.`]);
      gh(["issue", "close", q]);
    }
  } catch (e) {
    failed = true;
    log("issue.error", { id: slot.id, message: e.message });
  }
}
if (failed) process.exitCode = 1;
