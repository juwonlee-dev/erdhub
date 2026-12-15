#!/usr/bin/env sh
# 백업 파일로 DB를 되돌린다: deploy/restore.sh backups/erdhub-20260101-030000.dump
# 다른 장소에 복사해 둔 암호화 파일(.dump.enc)도 그대로 쓸 수 있다(deploy/.env의 BACKUP_SECRET으로 푼다)
# 현재 DB 내용은 모두 지워진다. 복원하는 동안 서버를 멈춘다. 확인 없이 하려면 끝에 --yes
set -eu
cd "$(dirname "$0")"
file="${1:?사용법: restore.sh <백업 파일> [--yes]}"
[ -f "$file" ] || { echo "파일이 없습니다: $file" >&2; exit 1; }
if [ "${2:-}" != "--yes" ]; then
  printf '현재 DB를 %s 로 덮어씁니다. 계속할까요? [y/N] ' "$file"
  read -r ok
  [ "$ok" = y ] || { echo "취소했습니다."; exit 1; }
fi
case "$file" in
  *.enc)
    # 풀리는지 먼저 확인한 뒤에 DB를 지운다
    plain="backups/restore-$$.tmp"
    trap 'rm -f "$plain"' EXIT
    docker compose run --rm -T --no-deps --entrypoint openssl backup \
      enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_SECRET < "$file" > "$plain" ||
      { echo "암호를 풀지 못했습니다. BACKUP_SECRET을 확인하세요." >&2; exit 1; }
    file="$plain"
    ;;
esac
docker compose stop web server
docker compose exec -T postgres dropdb -U erdhub --if-exists --force erdhub
docker compose exec -T postgres createdb -U erdhub erdhub
docker compose exec -T postgres pg_restore -U erdhub -d erdhub --no-owner < "$file"
docker compose start server web
echo "복원 완료: $1"
