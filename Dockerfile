# Vercel 以外（Google Cloud Run など）でサイトを動かすためのコンテナ。
# 手順は docs/hosting/cloud-run-migration.md。
#
# ビルド時に埋め込まれる公開値（NEXT_PUBLIC_*）だけ build-arg で渡す。
# それ以外の環境変数（秘密の鍵を含む）はイメージに入れず、Cloud Run の設定で実行時に渡す。
#
# output: 'standalone'（node server.js）は使わない。HOSTNAME=0.0.0.0 で起動すると、
# proxy.ts（next-intl）の書き換え先が別ホスト扱いになり、ページが 307 でループするため（Next 16.4 で確認）。
# `next start` なら全インターフェースで待ち受けても正しく動く。

FROM node:22-bookworm-slim AS build
WORKDIR /app
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_SITE_URL
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
# ビルド中に API ルートのファイルを読み込むとき、Stripe などの初期化が鍵の有無だけを見る。
# 本物の鍵はイメージに入れず、ビルドの間だけ仮の値を渡す（実行時は Cloud Run の値が使われる）。
RUN STRIPE_SECRET_KEY=sk_test_build_placeholder \
    RESEND_API_KEY=re_build_placeholder \
    SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    SUPABASE_SERVICE_ROLE_KEY=build-placeholder \
    npm run build \
 && npm prune --omit=dev \
 && rm -rf .next/cache

FROM node:22-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8080
COPY --from=build --chown=node:node /app ./
USER node
EXPOSE 8080
CMD ["node_modules/.bin/next", "start"]
