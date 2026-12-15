# 운영 배포

Docker가 있는 서버 한 대에 nginx(HTTPS) · certbot(인증서) · web(Caddy) · server(API·실시간 협업) · postgres · 자동 백업 컨테이너로 올린다.

```
브라우저·AI 도구 ──80/443──▶ edge 프록시(../edge-proxy, 도메인별 분기)
   └─▶ nginx (PC 8004 → 80: 인증서 확인 파일·https 이동 / PC 8014 → 443: HTTPS, PROXY protocol로 접속자 IP)
        └─▶ web (Caddy: 정적 파일, /api·웹소켓·/mcp·/.well-known/oauth-* 프록시)
             └─▶ server :3000 ──▶ postgres (볼륨 pgdata)
   certbot ── 발급·12시간마다 갱신 확인(ZeroSSL 또는 Let's Encrypt) ──▶ 볼륨 certs (nginx가 1분 안에 다시 읽음)
   backup ── 하루마다 pg_dump → 복원 확인 ──▶ deploy/backups/ (정해 두면 다른 장소에도 암호화해 복사)
```

이 PC의 80·443은 여러 서비스가 함께 쓰므로 앞단 edge 프록시(`../edge-proxy`)가 받는다. edge는 이 도메인의 HTTP를 PC 8004, HTTPS를 PC 8014으로 넘긴다(포트는 deploy/.env의 HTTP_PORT·HTTPS_PORT). HTTPS는 edge가 풀지 않고 SNI만 보고 넘기므로 인증서는 이 구성의 certbot이 관리하고, 접속자 IP를 PROXY protocol로 받으므로 PC 8014은 edge를 거친 연결만 받는다.

## 처음 올리기

1. 도메인의 A 레코드를 서버 IP로 맞추고, 공유기에서 외부 80 → PC 80, 외부 443 → PC 443으로 포트포워딩한다(인증서 발급·갱신 확인이 외부 80으로 온다). `../edge-proxy`의 `nginx.conf`에 도메인과 포트를 넣고 띄운다.
2. Google Cloud 콘솔 OAuth 클라이언트의 **승인된 리디렉션 URI**에 `https://도메인/api/auth/callback`을 추가한다.
3. 설정 파일을 만든다.
   ```sh
   cp deploy/.env.example deploy/.env
   # DOMAIN·PUBLIC_URL·GOOGLE_*·ADMIN_EMAILS(·ZEROSSL_EAB_*)를 채우고 비밀값은 새로 만든다
   openssl rand -hex 32   # POSTGRES_PASSWORD, SESSION_SECRET에 각각
   ```
4. 빌드하고 띄운다. 서버는 시작할 때 DB 마이그레이션을 적용한다.
   ```sh
   cd deploy
   docker compose up -d --build
   docker compose ps        # server가 healthy인지
   curl https://도메인/api/health   # {"status":"ok","db":"ok"}
   ```

인증서: 처음에는 HTTP로만 열리고, certbot이 발급하면(실패하면 1시간마다 다시 시도) nginx가 1분 안에 HTTPS를 켠다. 바로 다시 시도하려면 `docker compose restart certbot`. 상태는 `docker compose logs certbot`, `docker compose logs nginx | grep ssl`. `ZEROSSL_EAB_*`를 비우면 Let's Encrypt에서 받는다(`kro.kr`처럼 나눠 쓰는 도메인은 주간 한도에 걸리기 쉬워 ZeroSSL 권장).

## 업데이트

```sh
git pull
cd deploy && docker compose up -d --build
```

접속 중인 사용자는 잠시 끊겼다가 자동으로 다시 연결된다(오프라인 중 고친 내용은 연결되면 합쳐진다).

## 백업과 복원

- 자동: `backup` 컨테이너가 `BACKUP_INTERVAL_SECONDS`(기본 하루)마다 `deploy/backups/erdhub-날짜.dump`(컨테이너 시간대라 UTC 기준)를 만든다. 만들 때마다 임시 DB에 복원해 정말 되돌릴 수 있는지 확인하고, 성공했을 때만 `BACKUP_KEEP_DAYS`(기본 14)일 지난 것을 지운다. 결과는 관리자 화면의 개요에 나온다.
- 다른 장소로 복사: `deploy/.env`의 `BACKUP_COPY_DIR`에 폴더(외장 디스크, 다른 PC의 공유 폴더, 클라우드 동기화 폴더)를, `BACKUP_SECRET`에 `openssl rand -hex 32` 값을 넣고 `docker compose up -d --build backup`. 암호화한 `.dump.enc`로 복사하고 다시 풀어 원본과 같은지 확인한다.
- **`BACKUP_SECRET`과 `BILLING_SECRET`은 이 PC 밖(비밀번호 관리자 등)에도 적어 둔다.** PC가 고장 나면 `deploy/.env`도 함께 사라져 복사해 둔 백업을 풀 수 없다.
- 수동 백업: `sh deploy/backup.sh`
- 지금 바로 전체 과정(복원 확인·복사 포함): `docker compose exec backup sh /backup-loop.sh once`
- 복원: `sh deploy/restore.sh backups/erdhub-20260101-030000.dump`(암호화한 `.dump.enc`도 된다) — 현재 DB를 지우고 백업 시점으로 되돌린다(서버를 잠시 멈춤). 로그인 세션도 그 시점으로 돌아간다.

## 로그·상태

- `docker compose logs -f server` (JSON 한 줄씩), `docker compose logs -f web` (접속 기록)
- 로그는 컨테이너마다 10MB × 5개까지만 남는다.
- 헬스체크: `GET /api/health` → DB 연결까지 확인. server 컨테이너가 이 값으로 healthy를 판단하고, 죽으면 자동으로 다시 시작한다.
- 장애 알림: 서버가 5분마다 백업(늦음·실패·복원 안 됨·복사 실패), 서버 오류, 확인되지 않는 결제와 거절된 환불을 살펴 관리자 화면의 개요에 보여 주고, `SMTP_*`·`MAIL_FROM`을 넣었으면 `ADMIN_EMAILS`로 메일을 보낸다(계속되면 하루마다, 풀리면 한 번).
- **PC나 인터넷이 통째로 꺼진 것은 서버가 스스로 알릴 수 없다.** 외부 감시 서비스에 `https://도메인/api/health`를 5분 간격으로 등록해 둔다(200이 아니면 알림. 인증서 만료 알림도 함께 켠다).
- 점검이 필요하면 관리자 화면의 `점검 모드`를 켠다(관리자만 접속).

## 직접 확인한 것(리허설)

빈 볼륨에서 `docker compose up -d --build` → 로그인 → ERD 생성 → 두 계정 실시간 편집(상대 화면 반영 약 0.14초) → 관리자 화면 → 컨테이너 전체 재시작 후 데이터 유지 → 수동 백업 → 백업 뒤 편집 → 복원하면 백업 시점으로 돌아감 → (당시 Caddy 자동 HTTPS 구성) 로컬 인증서로 HTTPS·HTTP→HTTPS 이동 확인. 지금은 nginx + certbot 구성으로 바뀌었다.
