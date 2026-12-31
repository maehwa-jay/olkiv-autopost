# Olkiv Labs SNS 자동 게시

매일 밤 Claude가 다음 날 오전·오후·저녁 세 칸의 Olkiv Labs 홍보 글과 카드·카드뉴스·릴스를 만들고, 승인한 것만 각 시각에 Threads와 Instagram에 올립니다.

```
21:00 KST  GitHub Actions ─ 칸마다 주제·각도 선택 → Claude 문구 → 카드 JPEG / 릴스 MP4
           → 칸마다 승인용 Issue + Slack 메시지 ([승인] 버튼)
   ↓       (문구를 고치려면 Issue 본문 편집)
승인       Slack [승인] / approved 라벨 / /approve 댓글  → 게시 시각까지 대기 (지났으면 바로)
   ↓
08:00 · 12:30 · 19:30   Threads + Instagram 게시 → 결과 링크를 Issue와 Slack 스레드에
6시간마다   게시물 인사이트 수집 → 일요일 21:30 Slack 주간 비교 리포트
매달 1일    Threads 토큰 자동 갱신
```

## 하루 시간표와 형식
매일 세 칸 중 **한 칸은 Olkiv Labs 홍보**, **나머지 두 칸은 AI 주목 소식**입니다. 릴스는 하루 1회입니다.

| 칸 | 시각 | 보통 날 | 목요일 |
|---|---|---|---|
| 오전 | 08:00 | AI 주목 · 카드 1장 또는 카드뉴스 | AI 주목 · 카드 |
| 오후 | 12:30 | AI 주목 · **릴스** (1주차 실험: 오후 릴스 반응 보기) | **Olkiv 3D 모션 릴스** (그날의 홍보) |
| 저녁 | 19:30 | Olkiv 홍보 · 카드 1장 또는 카드뉴스 | AI 주목 · 카드 |

- 시각, 릴스 칸, 홍보 칸, 모션 릴스 요일은 `brand/schedule.json`에서 바꿉니다.
  - `reel_plan`에 `{ "from": "날짜", "slot": "morning" }`을 추가하면 그날부터 릴스 칸이 바뀝니다 (칸별 반응 비교 실험용).
  - `roles.brand_slot_order`: 홍보 칸 우선순위 (릴스 칸이 아닌 첫 칸). `roles.brand_reel.weekday`: 모션 릴스 요일 (0=일 … 6=토).
- 게시는 15분마다 확인하므로 정해진 시각보다 최대 15~20분 늦을 수 있습니다.

## 주제는 이렇게 정합니다
**AI 주목 칸**: 매일 21:00 초안을 만들 때 Claude가 웹(WebSearch·WebFetch)에서 최근 14일 안의 AI 소식을 찾아, 원문을 열어 확인한 사실과 출처만 정리합니다 (`src/research-ai.js`, 약 1~2분).
- 독자(소상공인·중소기업·일반인)가 써먹거나 알아 두면 좋은 것: 새 기능·도구, 정부 지원사업, 개인정보·저작권 주의점, 큰 흐름. 루머·투자 소식은 뺍니다.
- 가장 좋은 소식이 릴스 칸에 들어갑니다. 최근에 다룬 소식·출처는 다시 고르지 않습니다.

**스크랩 채널**: 운영자가 Slack 스크랩 채널에 올린 글(링크·친구 링크·붙여넣은 본문·캡처 이미지)을 웹 검색보다 먼저 검토합니다.
- 최근 21일 안에 올라온 것 중 처리하지 않은 것(최대 10개)을 매일 다시 봅니다. 전부 쓰지 않고, 독자에게 의미 있는 것만 씁니다.
- 결과는 봇의 반응으로 남습니다: ✅ 초안으로 씀(스레드에 어느 칸인지) · 👀 검토했고 다음 후보로 남김 · 💤 쓰지 않음(스레드에 이유)
- 원문 문장은 옮기거나 번역하지 않고, 개인 글의 주장·수치는 공식 자료로 확인한 것만 씁니다. 게시물 출처에는 친구 링크 키(`sk`)를 뗀 주소를 적습니다.
- 캡처 이미지는 실행 중에만 내려받아 Claude가 읽고 바로 지웁니다. 붙여넣은 본문과 이미지는 저장소·로그에 남지 않습니다.
- 스크랩이 없거나 쓸 만한 것이 없으면 지금처럼 웹 검색으로 채웁니다.
- 글 끝에 **출처가 자동으로 붙습니다** (Threads는 첫 출처 링크까지). Issue에서 Claude가 확인한 사실과 출처 링크를 펼쳐 볼 수 있으니, 승인 전에 한 번 확인하세요.
- 웹 검색이 실패하면 `brand/topics.json`의 "AI 기본기" 주제(질문법, 개인정보 주의 등)로 대신 씁니다.

**Olkiv 홍보 칸**:
1. **Slack `/topic <주제>`로 넣은 요청 주제가 먼저** 들어갑니다. 반영되면 그 요청 Issue는 자동으로 닫힙니다. `/topic`만 치면 대기 목록을 보여줍니다.
2. 나머지는 `brand/topics.json`의 주제 풀(7개 묶음, 26개 주제, 78개 각도)에서 가장 오래 안 쓴 묶음 → 주제 → 각도 순으로 고릅니다.
3. Claude는 게시 시간대(출근길·점심·퇴근 후)에 맞는 말투로 쓰고, 최근 제목과 겹치는 표현을 피합니다.

**3D 모션 릴스 (주 1회)**: 카드뉴스 대신 three.js 3D 그래픽 영상입니다 (`src/templates/motion.html`). Claude가 장면 종류를 골라 이야기를 짭니다.
`hook`(떠다니는 블록) · `chaos`(어지러운 업무 카드) → `order`(한 줄 정리 + 체크) · `flow`(입력 → 맞춤 도구 → 결과) · `device`(3D 휴대폰 할 일 체크) · `steps`(블록 쌓기) · `outro`(브랜드 마크).
GPU 없는 Actions에서도 소프트웨어 WebGL로 렌더링합니다 (28초 영상, Actions에서 약 3분 반).

![3D 모션 릴스 샘플](docs/sample-motion.jpg)

영상 샘플: [docs/sample-motion.mp4](docs/sample-motion.mp4)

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

## 수용 기준
- [ ] 매일 21:00(KST)에 다음 날 세 칸의 초안 Issue와 Slack 메시지가 온다 (칸마다 하나, 중복 없음)
- [ ] 게시 시각 전에 승인하면 그 시각에, 지난 뒤 승인하면 바로 올라간다
- [ ] 승인 전에 Issue 본문을 고치면 고친 글이 올라간다
- [ ] 게시 후 Issue와 Slack 스레드에 두 플랫폼의 링크가 달리고 Issue가 닫힌다
- [ ] 한 플랫폼만 실패하면 다시 승인할 때 성공한 쪽은 다시 올리지 않는다
- [ ] 실패하면 Actions가 실패로 표시되고 Slack·메일로 알 수 있다
- [ ] 릴스는 하루 1회, `reel_plan`의 칸에 만들어진다
- [ ] `/topic`으로 넣은 주제가 다음 초안에 반영되고 요청 Issue가 닫힌다
- [ ] 같은 날에는 주제 묶음이 겹치지 않는다
- [ ] 일요일 21:30에 칸·형식별 24시간 지표 비교가 Slack에 온다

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
5. **`/topic` 명령**: Slack 앱 → Slash Commands(슬래시 명령) → Create New Command → 명령 `/topic`, Request URL `https://olkiv-autopost-slack.ceo-0b1.workers.dev/slack/command`, 설명 "다음 초안에 넣을 주제" → 저장 후 앱을 다시 설치.
6. `meta-check` 워크플로로 연결을 확인합니다.

Slack 설정이 없으면 Slack 단계만 건너뛰고, GitHub `/approve`는 언제나 그대로 됩니다.

### 3-3. (선택) Slack 스크랩 채널
괜찮은 글을 별도 채널에 올려 두면 AI 주목 칸 후보로 먼저 검토합니다 (`src/scraps.js`).
1. 채널을 만들고 채널에서 `/invite @autopost`
2. Slack 앱 → OAuth & Permissions → 봇 토큰 범위에 `channels:history`(공개 채널) 또는 `groups:history`(비공개 채널), `reactions:write`, `files:read` 추가 → 앱 다시 설치
3. 채널 ID를 저장소 Variables에: `gh variable set SLACK_SCRAP_CHANNEL_ID -b C0123...`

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
1. 밤 9시쯤 Slack에 다음 날 초안 3개가 옵니다 (오전·오후·저녁).
2. 문구를 고치고 싶으면 [GitHub에서 수정]으로 Issue 본문을 편집합니다 (`<!-- ... -->` 줄은 지우지 마세요).
3. 올릴 것만 **[✅ 승인]** → 각 시각에 올라가고, 결과 링크가 Slack 스레드에 달립니다.
4. 올리기 싫은 칸은 그냥 두거나 Issue를 닫습니다. 승인을 취소하려면 `approved` 라벨을 뗍니다.
5. 넣고 싶은 소식이 있으면 언제든 Slack에 `/topic 내용`.

## 인사이트 권한 (조회·반응 수집)
- **Threads**: 앱 대시보드 → 이용 사례 → 권한에 `threads_manage_insights` 추가 → 내 터미널에서 `npm run meta:threads` 다시 실행 (새 토큰이 저장됨)
- **Instagram**: API setup with Unified login → 새 구성을 만들 때 `instagram_manage_insights` 포함 → 그 구성의 로그인 URL로 `npm run meta:instagram` 다시 실행
- 확인: `meta-check` 워크플로의 "인사이트" 줄이 ✅이면 됩니다.
- 지표는 `insights.json`에 쌓입니다 (공개 저장소라 누구나 볼 수 있습니다).

## 바꾸고 싶을 때
| 바꿀 것 | 파일 |
|---|---|
| 회사 소개, 사례, 말투 규칙 | `brand/brand.md` (`TODO` 칸을 먼저 채우세요) |
| 주제 풀·각도·칸별 묶음 | `brand/topics.json` |
| 카드 디자인 | `src/templates/card.html` |
| 릴스 디자인·장면 길이 | `src/templates/reel.html` |
| 게시 시각, 릴스 칸 | `brand/schedule.json` |
| 릴스 배경음악 | `brand/music/` (직접 고른 음원), `src/music.js` (합성 음악) |
| 나레이션 목소리 | 저장소 Variables의 `TTS_VOICE` (예: `ko-KR-Neural2-C`) |
| 초안 만드는 시각 | `.github/workflows/draft.yml`의 `cron` (UTC 기준, 지금 21:00 KST) |

## 로컬에서 확인
```bash
npm install
npx playwright install chromium   # 릴스에는 ffmpeg도 필요 (brew install ffmpeg)
DRAFT_DATE=2099-01-01 npm run draft:mock   # Claude 없이 예시 문구로 하루치 세 칸 생성 (확인 후 drafts/2099-* 삭제)
npm run draft          # 실제 생성 (내일 세 칸): 이 컴퓨터에 로그인된 Claude Code 사용. SLOTS=afternoon 처럼 칸 지정 가능
node src/publish.js --issue-file drafts/<YYYY-MM-DD_HHMM>/issue.md --dry-run   # 올릴 내용만 출력
```

## 기록과 문제 해결
- `history.json`: 날짜별 주제, 게시 ID, 링크. 같은 날짜의 중복 게시를 막는 데도 씁니다.
- 모든 스크립트는 한 줄 JSON 로그(`draft.done`, `publish.ok`, `publish.error` 등)를 남깁니다.
- 되돌리기: 게시물 삭제는 각 앱에서 직접 합니다. 이 도구는 삭제 API를 호출하지 않습니다.
- 잠시 멈추기: Actions 탭에서 `daily-draft` 워크플로를 Disable 합니다.
