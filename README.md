# Olkiv Labs SNS 자동 게시

매일 아침 Claude가 Olkiv Labs 홍보 글과 카드·카드뉴스·릴스를 만들고, 승인하면 Threads와 Instagram에 올립니다.

```
08:00 KST  GitHub Actions ─ 주제·형식 선택 → Claude 문구 → 카드 JPEG / 릴스 MP4 → 승인용 Issue
   ↓       (휴대폰 GitHub 앱으로 확인, 필요하면 본문 편집)
승인       approved 라벨 또는 /approve 댓글
   ↓
게시       Threads + Instagram (1장 / 캐러셀 / 영상) → 결과 링크를 Issue에 댓글
매달 1일    Threads·Instagram 토큰 자동 갱신
```

## 게시 형식
| 요일 | 형식 | 정하는 방법 |
|---|---|---|
| 화·목·토 | **릴스** (1080×1920, 15~25초, 무음) | `brand/schedule.json`의 `reel_weekdays` |
| 그 외 | **카드 1장** 또는 **카드뉴스 5~7장** | Claude가 주제를 보고 고름 (단계·목록·사례는 카드뉴스, 질문·짧은 메시지는 1장) |

카드뉴스 예시 (실제 Claude가 쓴 글):
![카드뉴스 샘플](docs/sample-carousel.jpg)

릴스 예시(음악만): [docs/sample-reel.mp4](docs/sample-reel.mp4) · 카드 1장: [docs/sample-card.jpg](docs/sample-card.jpg)

### 릴스 소리
릴스마다 Claude가 내용을 보고 **배경음악 분위기**와 **나레이션 여부**를 정하고, 이유를 Issue에 남깁니다.

| | 방식 |
|---|---|
| 배경음악 | 차분·따뜻·경쾌·테크·없음 중 선택. 기본은 코드로 직접 합성한 음악이라 저작권 문제가 없음. `brand/music/<분위기>/`에 직접 고른 음원을 넣으면 그것을 먼저 씀 ([안내](brand/music/README.md)) |
| 나레이션 | 단계·방법을 설명하는 릴스면 넣음. Google Cloud TTS(`GOOGLE_TTS_API_KEY`)로 장면마다 읽고, 장면 길이를 말하는 시간에 맞춤. 말하는 동안 음악을 자동으로 줄임 |
| 음량 | -14 LUFS로 맞춤 (Instagram 권장 수준) |

TTS 키가 없으면 나레이션 없이 음악만 넣고, Issue에 "나레이션 생략"이라고 표시합니다.

## 수용 기준 (1단계)
- [ ] 매일 08:00(KST)에 초안 Issue가 1개 열린다 (같은 날 중복 없음)
- [ ] Issue에 카드 미리보기, Threads 글, Instagram 캡션이 보인다
- [ ] `approved` 라벨이나 저장소 소유자의 `/approve` 댓글로만 게시된다
- [ ] 승인 전에 Issue 본문을 고치면 고친 글이 올라간다
- [ ] 게시 후 Issue에 두 플랫폼의 링크가 댓글로 달리고 Issue가 닫힌다
- [ ] 한 플랫폼만 실패하면 `/approve`로 다시 시도할 때 성공한 쪽은 다시 올리지 않는다
- [ ] 실패하면 Actions가 실패로 표시되어 GitHub 알림 메일이 온다
- [ ] 최근 7일 안에 쓴 주제는 반복하지 않는다
- [ ] 릴스 요일에는 릴스, 그 외에는 카드 1장 또는 카드뉴스가 만들어진다
- [ ] 카드뉴스와 릴스가 두 플랫폼에 같은 형식으로 올라간다

- [ ] 릴스마다 음악 분위기·나레이션 여부와 그 이유가 Issue에 보인다

다음 단계(예정): `/regen` 댓글로 다시 만들기.

## 처음 설정 (한 번만)

### 1. GitHub 저장소
이 폴더를 **공개(public) 저장소**로 올립니다. Instagram과 Threads는 공개 URL로만 이미지를 가져가기 때문에, 카드 이미지를 저장소 raw 주소로 넘깁니다.
비밀 값은 모두 Secrets에 들어가므로 코드에는 남지 않습니다. 비공개 저장소를 쓰려면 `PUBLIC_BASE_URL`에 따로 이미지를 올릴 곳(예: Cloudflare R2)이 필요합니다.

### 2. Meta 연결 (Threads · Instagram)
Meta 개발자 화면은 자주 바뀝니다. 아래는 2026년 12월 공식 문서 기준이고, 메뉴 이름이 조금 다를 수 있습니다.
**토큰은 이 도구의 도우미 스크립트가 받아서 GitHub Secrets에 바로 저장합니다. 토큰을 복사해 어디에 붙여넣을 필요가 없습니다.**

**Threads**
1. [Meta 앱 대시보드](https://developers.facebook.com/apps/)에서 앱 만들기 → 사용 사례 **Threads API 액세스** 선택.
2. 사용 사례 → Threads → 권한에서 `threads_basic`(기본 포함), `threads_content_publish` **추가**.
3. 같은 화면의 설정에서 **유효한 OAuth 리디렉션 URI**에 `https://olkivlabs.io/` 등록 (내 사이트 주소면 무엇이든 됨).
4. 앱 역할 → 역할 → 사람 추가 → **Threads 테스터**로 내 Threads 계정 초대.
   Threads 웹([threads.com](https://www.threads.com/settings/account)) → 계정 설정 → **웹사이트 권한** → 초대 수락.
5. 내 터미널에서 실행하고 안내를 따릅니다. 앱 설정 → 기본 설정의 **Threads 앱 ID·시크릿**이 필요합니다.
   ```bash
   npm run meta:threads
   ```
   브라우저에서 승인하면 리디렉션 주소로 이동합니다(페이지가 비어 있어도 됨). 주소창의 주소를 붙여넣으면 60일 토큰으로 바꿔 `THREADS_ACCESS_TOKEN`에 저장합니다.

**Instagram** (Instagram 계정이 **공개 프로페셔널 계정**이어야 합니다)
2026년 이후 새 앱은 **통합 로그인(Unified login)**만 쓸 수 있습니다. API 주소는 `graph.facebook.com`이고, 토큰은 비즈니스 포트폴리오에 속한 시스템 사용자 토큰입니다. Facebook 페이지는 필요 없습니다.
1. 앱 만들기 → 이용 사례 **Instagram에서 메시지 및 콘텐츠 관리** → 비즈니스 포트폴리오는 나중에.
2. 이용 사례 → 맞춤 설정 → **API setup with Unified login** → 비즈니스 포트폴리오 연결(없으면 새로 만들기, 인증 불필요).
3. **새로운 구성 만들기** → 만료 "만료되지 않음" 확인 → 이 구성 사용. 리디렉션 URL에 `https://olkivlabs.io/` 저장.
4. 앱 역할 → 역할 → 사람 추가 → **Instagram 테스터**로 내 계정 초대 → Instagram 앱/웹의 설정 → 앱 및 웹사이트 → 테스터 초대에서 수락.
5. 같은 화면의 **액세스 토큰 생성**에서 내 계정 토큰을 만들어 복사합니다 (한 번만 보입니다).
6. 내 터미널에서 실행하고 토큰을 붙여넣습니다. 계정 ID를 찾아 `INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_USER_ID`를 저장합니다.
   ```bash
   npm run meta:instagram
   ```
예전 Instagram 로그인 앱을 쓰는 경우에는 저장소 Variables에 `INSTAGRAM_API=instagram-login`을 넣습니다.

**연결 확인 (게시하지 않음)**: Actions → `meta-check` → Run workflow. 계정 이름과 오늘 게시 가능 횟수가 표시됩니다.
Threads 토큰은 매달 1일 `refresh-tokens` 워크플로가 자동으로 연장합니다(60일 안에 한 번은 연장돼야 함). Instagram 시스템 사용자 토큰은 구성에서 "만료되지 않음"을 골랐다면 연장이 필요 없습니다.

### 3. Claude 구독 토큰
Claude 유료 구독(Pro, Max 등) 계정으로 글을 씁니다. API 키는 필요 없습니다.
터미널에서 `claude setup-token`을 실행해 장기 토큰을 받아 `CLAUDE_CODE_OAUTH_TOKEN` Secret에 넣습니다.
Actions에서 Claude Code CLI(`claude -p`)를 도구 없이 글쓰기 전용으로 실행하며, 구독 사용 한도를 하루 한 번 조금 씁니다.
모델은 `claude-opus-5-6`이고, 바꾸려면 `src/write-post.js`의 `MODEL` 기본값을 고칩니다.
토큰이 만료되면 초안 작업이 실패 메일을 보내니, 그때 `setup-token`을 다시 실행해 Secret을 바꿉니다.

### 3-1. (선택) 나레이션용 Google Cloud TTS 키
1. [Google Cloud 콘솔](https://console.cloud.google.com/)에서 프로젝트를 만들고 **Cloud Text-to-Speech API**를 켭니다 (결제 계정 연결 필요, 매달 무료 사용량 안에서는 비용 없음).
2. API 및 서비스 → 사용자 인증 정보 → **API 키**를 만들고, 키 제한에서 Text-to-Speech API만 허용합니다.
3. `GOOGLE_TTS_API_KEY` Secret에 넣습니다. 넣지 않으면 릴스는 음악만으로 만들어집니다.
4. `meta-check` 워크플로를 실행하면 시험 음성을 하나 만들어 키가 맞는지 확인합니다.

### 3-2. (선택) Slack 알림과 승인 버튼
초안이 오면 Slack에 미리보기와 **[✅ 승인하고 게시]** 버튼이 오고, 게시 결과는 같은 스레드에 달립니다.
버튼 클릭은 `slack-worker/`의 Cloudflare Worker가 받아 서명·승인자를 확인한 뒤 Issue에 `approved` 라벨을 붙입니다.

```
Slack [승인] → Cloudflare Worker (서명 확인, APPROVER_IDS 확인) → Issue에 approved 라벨 → publish-approved 워크플로
```

1. Worker 배포: `cd slack-worker && npx wrangler login && npx wrangler deploy` → 나온 `https://olkiv-autopost-slack.….workers.dev` 주소를 적어 둡니다.
2. Slack 앱: [api.slack.com/apps](https://api.slack.com/apps) → Create New App → **From a manifest** → `slack-worker/slack-app-manifest.yaml`을 붙여넣고 `request_url`을 1의 주소 + `/slack/interactivity`로 바꿉니다 → 워크스페이스에 설치.
3. Worker 비밀값 (내 터미널에서):
   ```bash
   cd slack-worker
   npx wrangler secret put SLACK_SIGNING_SECRET   # Slack 앱 → Basic Information → Signing Secret
   npx wrangler secret put GITHUB_TOKEN           # 이 저장소의 Issues: Read and write 권한만 준 fine-grained PAT
   ```
   `wrangler.jsonc`의 `APPROVER_IDS`에 승인할 사람의 Slack 멤버 ID(프로필 → ⋮ → 멤버 ID 복사)를 넣고 다시 `npx wrangler deploy`.
4. GitHub Secrets: `SLACK_BOT_TOKEN`(Slack 앱 → OAuth & Permissions → `xoxb-…`), `SLACK_CHANNEL_ID`(채널 정보 맨 아래 채널 ID). 비공개 채널이면 채널에 앱을 초대합니다.
5. `meta-check` 워크플로로 연결을 확인합니다.

Slack 설정이 없으면 Slack 단계만 건너뛰고, GitHub `/approve`는 언제나 그대로 됩니다.

### 4. Secrets 등록
저장소 Settings → Secrets and variables → Actions:

| 이름 | 값 |
|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | `claude setup-token`으로 받은 구독 토큰 |
| `THREADS_ACCESS_TOKEN` | Threads 장기 토큰 (`meta:threads`가 자동 저장) |
| `INSTAGRAM_ACCESS_TOKEN` | Instagram 장기 토큰 (`meta:instagram`이 자동 저장) |
| `INSTAGRAM_USER_ID` | Instagram 사용자 ID (`meta:instagram`이 자동 저장, 없으면 토큰으로 조회) |
| `GOOGLE_TTS_API_KEY` | (선택) 릴스 나레이션용 Google Cloud Text-to-Speech API 키 |
| `SLACK_BOT_TOKEN` | (선택) Slack 봇 토큰 `xoxb-…` |
| `SLACK_CHANNEL_ID` | (선택) 초안을 받을 Slack 채널 ID |
| `GH_PAT` | 이 저장소의 **Secrets: Read and write** 권한만 준 fine-grained PAT (토큰 자동 갱신용) |

토큰을 아직 못 받은 플랫폼은 비워 두면 그 플랫폼만 건너뜁니다.

### 5. 첫 실행
Actions 탭 → `daily-draft` → **Run workflow**로 바로 초안을 만들어 봅니다.

## 매일 하는 일
1. 아침에 Slack(설정한 경우)과 `📝 YYYY-MM-DD 게시물 초안` Issue 알림을 받습니다.
2. 글을 고치고 싶으면 Issue 본문을 편집합니다 (`<!-- ... -->` 줄은 지우지 마세요).
3. Slack의 **[✅ 승인하고 게시]** 또는 Issue에 `/approve` 댓글 → 몇십 초 안에 올라가고, 링크가 Issue와 Slack 스레드에 달립니다.
4. 올리기 싫은 날은 Issue를 닫습니다.

## 바꾸고 싶을 때
| 바꿀 것 | 파일 |
|---|---|
| 회사 소개, 사례, 말투 규칙 | `brand/brand.md` (`TODO` 칸을 먼저 채우세요) |
| 주제 목록 | `brand/topics.json` |
| 카드 디자인 | `src/templates/card.html` |
| 릴스 디자인·장면 길이 | `src/templates/reel.html` |
| 릴스 요일 | `brand/schedule.json` |
| 릴스 배경음악 | `brand/music/` (직접 고른 음원), `src/music.js` (합성 음악) |
| 나레이션 목소리 | 저장소 Variables의 `TTS_VOICE` (예: `ko-KR-Neural2-C`) |
| 게시 시간 | `.github/workflows/draft.yml`의 `cron` (UTC 기준) |

## 로컬에서 확인
```bash
npm install
npx playwright install chromium   # 릴스에는 ffmpeg도 필요 (brew install ffmpeg)
npm run draft:mock     # Claude 없이 예시 문구로 카드뉴스 생성 (--mock=single|carousel|reel)
npm run draft          # 실제 생성: 이 컴퓨터에 로그인된 Claude Code 사용
node src/publish.js --issue-file drafts/<날짜>/issue.md --dry-run   # 올릴 내용만 출력
```

## 기록과 문제 해결
- `history.json`: 날짜별 주제, 게시 ID, 링크. 같은 날짜의 중복 게시를 막는 데도 씁니다.
- 모든 스크립트는 한 줄 JSON 로그(`draft.done`, `publish.ok`, `publish.error` 등)를 남깁니다.
- 되돌리기: 게시물 삭제는 각 앱에서 직접 합니다. 이 도구는 삭제 API를 호출하지 않습니다.
- 잠시 멈추기: Actions 탭에서 `daily-draft` 워크플로를 Disable 합니다.
