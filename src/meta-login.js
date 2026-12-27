// Meta 토큰을 받아 GitHub Secrets에 바로 저장하는 도우미. 토큰은 화면에 출력하지 않는다.
// 반드시 내 터미널에서 직접 실행 (입력을 받아야 하므로):
//   node src/meta-login.js threads     Threads: 로그인 승인 → 코드 → 60일 토큰 → THREADS_ACCESS_TOKEN
//   node src/meta-login.js instagram   Instagram: 대시보드에서 만든 토큰 확인 → INSTAGRAM_ACCESS_TOKEN, INSTAGRAM_USER_ID
// 필요한 것: gh CLI 로그인, 저장소 이름(기본 maehwa-jay/olkiv-autopost, REPO 환경 변수로 변경)
import { createInterface } from "node:readline";
import { execFileSync } from "node:child_process";

const REPO = process.env.REPO || "maehwa-jay/olkiv-autopost";
const THREADS = "https://graph.threads.com";

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => rl.output.write(s.includes(question) ? s : s.replace(/[^\r\n]/g, "•"));
    }
    rl.question(question, (a) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(a.trim());
    });
  });
}

async function getJSON(url, init) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error || data.error_message) {
    throw new Error(`${new URL(url).pathname} 실패 (${res.status}): ${data.error?.message || data.error_message || JSON.stringify(data)}`);
  }
  return data;
}

function saveSecret(name, value) {
  execFileSync("gh", ["secret", "set", name, "--repo", REPO], { input: value, stdio: ["pipe", "ignore", "inherit"] });
  console.log(`✅ ${name} 저장 완료 (${REPO})`);
}

function openBrowser(url) {
  try {
    execFileSync(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore" });
  } catch {}
}

async function threads() {
  console.log(`\n[Threads 연결]
Meta 앱 대시보드 → 앱 설정 → 기본 설정에서 "Threads 앱 ID"와 "Threads 앱 시크릿"을 확인하세요.
Threads 사용 사례 설정의 "유효한 OAuth 리디렉션 URI"에 아래 주소를 먼저 등록해야 합니다.\n`);
  const appId = await ask("Threads 앱 ID: ");
  const secret = await ask("Threads 앱 시크릿 (입력이 보이지 않습니다): ", { hidden: true });
  const redirect = (await ask("리디렉션 URI [https://olkivlabs.io/]: ")) || "https://olkivlabs.io/";

  const auth = new URL("https://threads.com/oauth/authorize");
  auth.search = new URLSearchParams({
    client_id: appId, redirect_uri: redirect, scope: "threads_basic,threads_content_publish,threads_manage_insights", response_type: "code",
  });
  console.log(`\n브라우저에서 승인 화면을 엽니다. 열리지 않으면 이 주소를 직접 여세요:\n${auth}\n`);
  openBrowser(auth.href);
  console.log("승인하면 리디렉션 URI로 이동합니다. 페이지가 비어 있거나 오류가 나도 괜찮습니다.");
  const back = await ask("주소창의 전체 주소를 붙여넣으세요 (code=... 포함): ", { hidden: true });
  let code = back;
  try {
    code = new URL(back).searchParams.get("code") || back;
  } catch {}
  code = code.replace(/#_$/, "");

  const short = await getJSON(`${THREADS}/oauth/access_token`, {
    method: "POST",
    body: new URLSearchParams({ client_id: appId, client_secret: secret, code, grant_type: "authorization_code", redirect_uri: redirect }),
  });
  const long = await getJSON(
    `${THREADS}/access_token?${new URLSearchParams({ grant_type: "th_exchange_token", client_secret: secret, access_token: short.access_token })}`,
  );
  const me = await getJSON(`${THREADS}/v1.0/me?${new URLSearchParams({ fields: "id,username", access_token: long.access_token })}`);
  console.log(`\nThreads 계정 @${me.username} 확인. 토큰 유효기간 약 ${Math.round(long.expires_in / 86400)}일`);
  saveSecret("THREADS_ACCESS_TOKEN", long.access_token);
}

async function instagram() {
  const { resolveAccount, IG_MODE, base } = await import("./platforms/instagram.js");
  console.log(`\n[Instagram 연결 · ${IG_MODE === "unified" ? "통합 로그인" : "Instagram 로그인"}]
방법 A: 대시보드 "액세스 토큰 생성"으로 받은 토큰이 있으면 붙여넣으세요.
방법 B: 토큰이 없으면 그냥 Enter. 대시보드의 "로그인 URL"로 로그인해서 토큰을 받습니다.\n`);
  let token = await ask("Instagram 액세스 토큰 (없으면 Enter, 입력이 보이지 않습니다): ", { hidden: true });

  if (!token) {
    if (IG_MODE !== "unified") throw new Error("방법 B는 통합 로그인 앱에서만 지원합니다");
    console.log(`\n대시보드 → API setup with Unified login → "로그인 URL" 칸의 주소를 복사하세요.
(https://www.facebook.com/dialog/oauth?client_id=...&config_id=...&redirect_uri=... 형태)\n`);
    const loginUrl = new URL(await ask("로그인 URL: "));
    const appId = loginUrl.searchParams.get("client_id");
    const redirect = loginUrl.searchParams.get("redirect_uri");
    if (!appId || !loginUrl.searchParams.get("config_id") || !redirect) {
      throw new Error("로그인 URL에 client_id, config_id, redirect_uri가 모두 있어야 합니다. 리디렉션 URL을 먼저 저장했는지 확인하세요.");
    }
    if (!loginUrl.searchParams.get("response_type")) loginUrl.searchParams.set("response_type", "code");
    console.log(`\n앱 ID ${appId}, 리디렉션 ${redirect}`);
    const secret = await ask("앱 시크릿 (앱 설정 → 기본 설정의 '앱 시크릿', 입력이 보이지 않습니다): ", { hidden: true });
    console.log(`\n브라우저에서 로그인 화면을 엽니다. Instagram 계정을 고르고 승인하세요.`);
    openBrowser(loginUrl.href);
    const back = await ask("승인 후 이동한 페이지의 주소창 전체 주소 (code=... 포함, 입력이 보이지 않습니다): ", { hidden: true });
    let code = back;
    try {
      code = new URL(back).searchParams.get("code") || back;
    } catch {}
    code = code.replace(/#_$/, "");
    const tok = await getJSON(`${base()}/oauth/access_token?${new URLSearchParams({ client_id: appId, client_secret: secret, redirect_uri: redirect, code })}`);
    token = tok.access_token;
    if (tok.expires_in) console.log(`토큰 유효기간 약 ${Math.round(tok.expires_in / 86400)}일`);
    else console.log("만료 기간이 없는 토큰입니다");
  }

  let acct;
  try {
    acct = await resolveAccount(token);
  } catch (e) {
    throw new Error(`토큰 확인 실패: ${e.message}`);
  }
  console.log(`\nInstagram 계정 @${acct.username} 확인, 계정 ID ${acct.id}`);
  saveSecret("INSTAGRAM_ACCESS_TOKEN", token);
  saveSecret("INSTAGRAM_USER_ID", String(acct.id));
}

const which = process.argv[2];
const run = { threads, instagram }[which];
if (!run) {
  console.log("사용법: node src/meta-login.js threads | instagram");
  process.exit(1);
}
run().catch((e) => {
  console.error(`\n❌ ${e.message}`);
  process.exit(1);
});
