# 운영 이미지. deploy/docker-compose.yml이 server·web 두 대상을 빌드한다
FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /app
# 의존성 먼저(소스만 바뀌면 이 층은 캐시)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/domain/package.json packages/domain/
COPY packages/sql/package.json packages/sql/
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY apps apps
COPY packages packages
# 정책 페이지에 보이는 문의 이메일(비우면 깃허브 프로필)
ARG CONTACT_EMAIL=
ENV VITE_CONTACT_EMAIL=$CONTACT_EMAIL
# 푸터에 보이는 사업자 정보(항목 사이는 |)
ARG BUSINESS_INFO=
ENV VITE_BUSINESS_INFO=$BUSINESS_INFO
RUN pnpm --filter @erdhub/web build && pnpm --filter @erdhub/server build
# 서버 실행에 필요한 운영 의존성만 따로 모은다
RUN pnpm --filter @erdhub/server deploy --prod --legacy /out

# API·실시간 협업 서버
FROM node:24-alpine AS server
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/node_modules node_modules
COPY --from=build /out/package.json ./
COPY --from=build /app/apps/server/dist dist
COPY --from=build /app/apps/server/drizzle drizzle
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/index.js"]

# 웹(정적 파일) + HTTPS + /api 프록시
FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
