// 승인과 예약 게시를 처리한다 (publish-approved 워크플로에서 실행, gh CLI 필요).
//   node src/run-publish.js approve <이슈번호> [comment]   승인 이벤트: 게시 시각 전이면 예약, 지났으면 바로 게시
//   node src/run-publish.js due                          게시 시각이 된 승인 초안을 모두 게시 (15분마다)
// 게시 결과는 이슈 댓글과 Slack 스레드에 남기고, 성공하면 published 라벨을 붙여 닫는다.
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, log } from "./common.js";
import { parseIssueBody } from "./issue-body.js";
import { publishIssue } from "./publish.js";
import { slackReply } from "./slack.js";

const EARLY_MS = 3 * 60 * 1000; // 게시 시각 3분 전부터는 올린다 (확인 주기 때문에 늦지 않게)

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
const ghJSON = (args) => JSON.parse(gh(args));
const labelsOf = (i) => (i.labels || []).map((l) => l.name);

function view(n) {
  return ghJSON(["issue", "view", String(n), "--json", "number,title,body,labels,state,comments"]);
}

function slackTs(issue) {
  const all = (issue.comments || []).map((c) => c.body).join("\n");
  return [...all.matchAll(/slack-ts:([0-9.]+)/g)].at(-1)?.[1] || null;
}

function publishTime(body) {
  try {
    return parseIssueBody(body).publishAt;
  } catch {
    return null; // 본문이 깨졌으면 publishIssue에서 오류로 알린다
  }
}

function hhmm(iso) {
  return new Date(Date.parse(iso) + 9 * 3600e3).toISOString().slice(11, 16);
}

/** 게시 대상인지 (초안, 미게시, 열림) */
function publishable(issue) {
  const l = labelsOf(issue);
  return l.includes("draft") && !l.includes("published") && issue.state === "OPEN";
}

async function publishOne(n) {
  const issue = view(n); // 다른 실행이 방금 올렸을 수 있으니 다시 읽는다
  if (!publishable(issue)) {
    log("run.skip", { issue: n, reason: "이미 게시됐거나 닫힘" });
    return true;
  }
  let r;
  try {
    r = await publishIssue(issue.body, { dry: process.env.PUBLISH_DRY === "1" });
  } catch (e) {
    r = { summary: `### 게시 실패\n- ❌ ${e.message}`, failed: true };
  }
  gh(["issue", "comment", String(n), "--body", r.summary]);
  await slackReply(slackTs(issue), r.summary);
  if (!r.failed) {
    gh(["issue", "edit", String(n), "--add-label", "published"]);
    gh(["issue", "close", String(n)]);
  }
  log("run.published", { issue: n, failed: r.failed });
  return !r.failed;
}

async function onApprove(n, via) {
  const issue = view(n);
  if (!publishable(issue)) return log("run.skip", { issue: n, reason: "초안이 아니거나 이미 게시됨" }), true;
  // /approve 댓글로 승인했으면 approved 라벨도 붙여 둔다 (예약 게시가 찾을 수 있게).
  // GITHUB_TOKEN으로 붙인 라벨은 워크플로를 다시 실행하지 않는다.
  if (!labelsOf(issue).includes("approved")) gh(["issue", "edit", String(n), "--add-label", "approved"]);
  const at = publishTime(issue.body);
  if (at && Date.parse(at) - Date.now() > EARLY_MS) {
    const msg = `⏰ 승인됐습니다. **${hhmm(at)}**에 올라갑니다. (취소하려면 \`approved\` 라벨을 떼거나 이슈를 닫으세요)`;
    gh(["issue", "comment", String(n), "--body", msg]);
    if (via === "comment") await slackReply(slackTs(issue), msg);
    log("run.scheduled", { issue: n, at });
    return true;
  }
  return publishOne(n);
}

async function due() {
  const list = ghJSON(["issue", "list", "--label", "approved", "--state", "open", "--json", "number,body,labels,state", "--limit", "50"]);
  const now = Date.now();
  const ready = list
    .filter((i) => labelsOf(i).includes("draft") && !labelsOf(i).includes("published"))
    .map((i) => ({ n: i.number, at: publishTime(i.body) }))
    .filter((x) => !x.at || Date.parse(x.at) - now <= EARLY_MS)
    .sort((a, b) => (a.at || "").localeCompare(b.at || ""));
  log("run.due", { ready: ready.map((x) => x.n) });
  let ok = true;
  for (const x of ready) ok = (await publishOne(x.n)) && ok;
  return ok;
}

const [mode, arg, via] = process.argv.slice(2);
let ok;
if (mode === "approve") ok = await onApprove(Number(arg), via);
else if (mode === "due") ok = await due();
else {
  console.error("사용법: run-publish.js approve <번호> [comment] | due");
  process.exit(2);
}
await writeFile(path.join(ROOT, ".publish-ran"), "1");
if (!ok) process.exitCode = 1; // 실패를 Actions에 표시해 알림 메일이 가게 한다
