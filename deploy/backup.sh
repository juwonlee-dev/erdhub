#!/usr/bin/env sh
# 지금 바로 백업: deploy/backups/erdhub-날짜.dump
set -eu
cd "$(dirname "$0")"
mkdir -p backups
f="backups/erdhub-$(date +%Y%m%d-%H%M%S).dump"
docker compose exec -T postgres pg_dump -U erdhub -Fc erdhub > "$f.part"
mv "$f.part" "$f"
echo "백업 완료: deploy/$f ($(wc -c < "$f") bytes)"
