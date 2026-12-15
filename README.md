<div align="center">

<img src="apps/web/public/favicon.svg" width="72" height="72" alt="ERDHub 로고" />

# ERDHub

**브라우저에서 함께 그리는 실시간 협업 ERD 편집기**

여러 사람이 동시에 설계하고, 오프라인에서도 이어 쓰고, AI 도구와 MCP로 바로 연결합니다.

[![CI](https://github.com/juwonlee-dev/erdhub/actions/workflows/ci.yml/badge.svg)](https://github.com/juwonlee-dev/erdhub/actions/workflows/ci.yml)
[![License: PolyForm Noncommercial](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE)
![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Node](https://img.shields.io/badge/Node-%E2%89%A524-339933?logo=nodedotjs&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-10-F69220?logo=pnpm&logoColor=white)

[서비스 바로가기](https://erd-hub.kro.kr) · [기능](#-주요-기능) · [빠른 시작](#-빠른-시작) · [운영 배포](#-운영-배포) · [라이선스](#-라이선스)

</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/web/src/assets/landing-dark.webp" />
    <img src="apps/web/src/assets/landing-light.webp" alt="ERDHub 에디터 화면" width="900" />
  </picture>
</p>

## ✨ 주요 기능

| 영역             | 내용                                                                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **ERD 모델링**   | 논리·물리 표기 전환, 도메인, 관계(식별·비식별), 자동 정렬, 엔티티 목록, 실행 취소·히스토리                                                |
| **실시간 협업**  | 접속자·커서 표시, 동시 입력 병합(Yjs CRDT), 다른 사람 화면 따라가기, 객체별 댓글(`@멘션`·해결)과 채팅, 사람별 보기/댓글/편집 권한, 팀     |
| **오프라인**     | PWA + IndexedDB로 브라우저를 닫아도 편집 내용 유지, 다시 연결되면 자동 병합                                                               |
| **버전 관리**    | 5분 간격 자동 버전, 이름 붙이기, 이전 버전과의 변경 비교(추가·수정·삭제 강조), 복원, 스냅샷                                               |
| **다이어그램**   | ERD 외에 도형, 시퀀스 다이어그램, 플로우차트, UML 클래스 다이어그램과 연결선                                                              |
| **내보내기**     | SQL DDL(5개 DB), TypeScript, PNG, SVG, PDF, Excel, JSON                                                                                   |
| **가져오기**     | SQL DDL, JSON, yEd(`.graphml`), draw.io(`.drawio`), Graphviz(`.dot`), Mermaid, PlantUML, IntelliJ IDEA(`.uml`), erwin Data Modeler XML    |
| **AI 연결(MCP)** | Streamable HTTP MCP 서버(도구 39개). OAuth 2.1(PKCE·클라이언트 자동 등록) 또는 개인 토큰으로 Claude Code·Codex·Cursor·VS Code 등에서 편집 |
| **공유**         | 링크 공유·공개 라이브러리(태그·인기순), 읽기 전용 임베드(`/p/:id`), 로그인 없이 쓰는 체험 에디터(`/editor`)                               |
| **운영**         | 관리자 화면(통계·사용자·신고·요금제·점검 모드), 앱 내·이메일 알림, 구독 결제 모듈(선택), 자동 DB 백업                                     |

## 🧱 기술 스택

- **Frontend** — React 19, Vite, React Flow(`@xyflow/react`), Zustand, Yjs, ELK(자동 정렬)
- **Backend** — Fastify 5, Drizzle ORM, PostgreSQL 17, Hocuspocus(Yjs 동기화), OpenID Connect
- **품질** — TypeScript, Vitest, Playwright E2E, ESLint, Prettier, GitHub Actions
- **배포** — Docker Compose, nginx + certbot(ZeroSSL/Let's Encrypt), Caddy

```
apps/web          React + Vite 웹 앱 (개발 중 /api·/mcp·/.well-known/oauth-* 는 서버로 프록시)
apps/server       Fastify 서버: Google 로그인(OIDC)·세션·REST API·실시간 협업·MCP·OAuth
packages/domain   ERD 문서 모델(Yjs)과 편집 규칙
packages/sql      DDL 내보내기(5개 DB)·TypeScript 내보내기·DDL 가져오기
deploy            운영용 Docker 구성과 백업·복원 스크립트
```

## 🚀 빠른 시작

**필요 환경:** Node.js 24+, pnpm 10, Docker

```bash
git clone https://github.com/juwonlee-dev/erdhub.git
cd erdhub
cp .env.example .env      # 값 채우기 (Google OAuth 클라이언트 등)
pnpm install
pnpm db:up                # PostgreSQL (localhost:5433)
pnpm dev                  # 웹 http://localhost:5173 · API http://localhost:3000
```

서버는 시작할 때 DB 마이그레이션을 적용합니다.

<details>
<summary><b>개발 팁</b></summary>

- **Google 없이 로그인:** `pnpm --filter @erdhub/server mock-oidc`로 모의 로그인 서버를 띄우고, 서버를 `OIDC_ISSUER=http://127.0.0.1:4010`으로 실행합니다.
- **관리자:** `ADMIN_EMAILS`에 적은 계정은 사용자 메뉴의 `관리자` 화면을 씁니다. 요금제 한도는 처음엔 기록만 하며, 관리자 화면에서 적용을 켜기 전에는 아무도 막지 않습니다.
- **결제:** `TOSS_CLIENT_KEY`·`TOSS_SECRET_KEY`·`BILLING_SECRET`을 모두 넣어야 켜지고, 그전에는 메뉴도 보이지 않습니다. 결제사는 모듈로 분리되어 있습니다(`apps/server/src/billing/providers`).
- **MCP:** 서버 주소는 `<주소>/mcp`입니다. 연결 명령은 앱의 `AI 연결(MCP)`(`/settings/ai`)에서 복사합니다. OAuth 로그인 연결은 HTTPS(또는 localhost)에서만 받는 클라이언트가 많으니 http 주소에서는 개인 토큰을 씁니다.
- **서버 통합 테스트**는 실행 중인 PostgreSQL에 임시 DB(`erdhub_test_*`)를 만들고 끝나면 지웁니다. 다른 서버를 쓰려면 `TEST_DATABASE_URL`을 지정합니다.
- **DB 스키마 변경 후** `pnpm --filter @erdhub/server db:generate`로 마이그레이션 파일을 만듭니다.
- 오프라인용 서비스 워커는 프로덕션 빌드에서만 등록됩니다.

</details>

### 명령어

| 명령                                                        | 내용                                                                                    |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm build` | CI와 같은 검사                                                                          |
| `pnpm format`                                               | Prettier 적용                                                                           |
| `pnpm --filter @erdhub/web e2e`                             | Playwright E2E (에디터·도형·실시간 협업·팀·댓글·버전 기록·AI 연결·성능 등)              |
| `pnpm --filter @erdhub/server load-test`                    | 동시 접속 부하 테스트(방 50개 × 2명, 전파 지연 백분위 출력). 임시 DB·서버를 직접 띄운다 |
| `pnpm db:down`                                              | DB 컨테이너 중지 (데이터는 볼륨에 유지)                                                 |

## 🐳 운영 배포

`deploy/`의 Docker 구성으로 서버 한 대에 올립니다. nginx + certbot이 인증서를 발급·갱신하고, 매일 DB를 자동 백업·복원 검증합니다.
절차·업데이트·백업 복원은 [deploy/README.md](deploy/README.md)를 참고하세요.

```bash
cp deploy/.env.example deploy/.env   # 도메인·OAuth·비밀값 채우기
cd deploy && docker compose up -d --build
```

## 🤝 기여

버그 제보와 PR을 환영합니다. 기여 전에 [CONTRIBUTING.md](CONTRIBUTING.md)의 **기여물 라이선스 조건**을 꼭 확인해 주세요.

## 📄 라이선스

이 프로젝트는 **[PolyForm Noncommercial License 1.0.0](LICENSE)** 으로 공개되는 **소스 공개(source-available)** 소프트웨어입니다.

- ✅ 개인 학습·연구·취미 프로젝트, 비영리 단체·교육 기관·공공 기관에서의 사용, 수정, 비상업적 재배포
- ❌ **상업적 이용** — 유료 서비스·SaaS 운영, 판매, 영리 목적의 사내 업무 사용 등
- 재배포할 때는 [LICENSE](LICENSE) 전문(또는 URL)과 `Required Notice:` 줄을 함께 전달해야 합니다.

상업적 이용이 필요하다면 [이슈](https://github.com/juwonlee-dev/erdhub/issues)로 별도 라이선스를 문의해 주세요.

> 비상업 조건이 있으므로 OSI가 정의하는 "오픈소스 라이선스"에는 해당하지 않습니다.

### 서드파티 라이선스

ERDHub가 사용하는 라이브러리는 각자의 라이선스(MIT, Apache-2.0, BSD, ISC, EPL-2.0, OFL-1.1 등)를 따르며, 이 저장소의 라이선스는 해당 라이브러리에 적용되지 않습니다.
빌드된 웹 앱의 **오픈소스 라이선스** 화면(`/licenses`)에서 포함된 모든 패키지의 저작권 표시와 라이선스 전문을 확인할 수 있습니다.

---

<div align="center">
<sub>Made with ☕ by <a href="https://github.com/juwonlee-dev">juwonlee-dev</a></sub>
</div>
