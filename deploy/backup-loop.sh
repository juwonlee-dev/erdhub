#!/bin/sh
# backup 컨테이너 안에서 돈다. INTERVAL초마다
#   1) pg_dump  2) 임시 DB에 복원해 확인  3) 다른 장소(COPY_DIR)로 암호화해 복사
# 결과는 DB(app_settings의 backup)에 남기고, 서버가 읽어 문제가 있으면 관리자에게 알린다.
# `backup-loop.sh once`는 한 번만 하고 끝낸다(실패하면 종료 코드 1)

CHECK_DB=erdhub_backup_check
bytes=0

report() { # $1: 실패한 단계(빈 값이면 성공)
  copied=false
  [ -n "${COPY_DIR:-}" ] && [ -z "$1" ] && copied=true
  psql -q -c "insert into app_settings (key, value) values ('backup', jsonb_build_object(
      'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
      'failed', '$1', 'bytes', $bytes, 'copied', $copied, 'every', $INTERVAL))
    on conflict (key) do update set value = excluded.value, updated_at = now()" ||
    echo "백업 결과를 기록하지 못했습니다" >&2
}

count() { psql -d "$1" -Atc 'select count(*) from users'; }

# 백업 파일을 빈 DB에 끝까지 복원할 수 있고 회원이 들어 있는지
verify() {
  dropdb --if-exists --force "$CHECK_DB" 2>/dev/null
  createdb "$CHECK_DB" &&
    pg_restore -d "$CHECK_DB" --no-owner --exit-on-error "$1" &&
    restored=$(count "$CHECK_DB") && live=$(count "$PGDATABASE") &&
    { [ "$restored" -gt 0 ] || [ "$live" -eq 0 ]; }
  ok=$?
  dropdb --if-exists --force "$CHECK_DB" 2>/dev/null
  return $ok
}

# 암호화해서 복사하고, 복사한 파일을 다시 풀어 원본과 같은지 확인한다
copy() {
  [ "${#BACKUP_SECRET}" -ge 32 ] || { echo "BACKUP_SECRET이 32자보다 짧습니다" >&2; return 1; }
  to="$COPY_DIR/$(basename "$1").enc"
  openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_SECRET -in "$1" -out "$to.part" &&
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_SECRET -in "$to.part" | cmp -s - "$1" &&
    mv "$to.part" "$to"
}

# 성공했을 때만 오래된 것을 지운다(계속 실패하는 동안 마지막 정상 백업까지 사라지지 않게)
clean() { find "$1" -maxdepth 1 -name "$2" -mtime "+$KEEP_DAYS" -delete; }

run() {
  f="/backups/erdhub-$(date +%Y%m%d-%H%M%S).dump"
  bytes=0
  # 끝까지 쓴 파일만 이름을 바꿔 남긴다
  if ! pg_dump -Fc -f "$f.part" || ! mv "$f.part" "$f"; then
    echo "백업 실패" >&2
    report dump
    return 1
  fi
  bytes=$(wc -c <"$f")
  if ! verify "$f"; then
    echo "백업 확인 실패: $f 를 복원할 수 없습니다" >&2
    report verify
    return 1
  fi
  clean /backups 'erdhub-*.dump*'
  if [ -n "${COPY_DIR:-}" ]; then
    if ! copy "$f"; then
      echo "백업 복사 실패: $f" >&2
      report copy
      return 1
    fi
    clean "$COPY_DIR" 'erdhub-*.dump.enc*'
  fi
  report ''
  echo "백업 완료 $f (복원 확인함)"
}

if [ "${1:-}" = once ]; then
  run
  exit
fi
while true; do
  run
  sleep "$INTERVAL"
done
