# Vercel から Google Cloud Run へ移す手順

2026-12-02 作成。Vercel Pro（月 20 ドル）をやめ、今のシステム（ポートフォリオ・依頼フォーム・管理画面・Resend のメール・定期処理・Supabase・Stripe）をそのまま無料枠のホスティングで動かすための準備と手順。

## 結論

- 移す先は **Google Cloud Run（東京リージョン）** にする。商用利用してよく、月 200 万リクエスト・CPU 18 万秒まで無料。今の使用量（2026-11 の Vercel 実績で関数の CPU が月 1 時間弱）なら無料枠の 1 割にも届かない。
- 完全な 0 円ではない。東京から外への転送（約 0.12 ドル/GB）と、イメージ置き場の 0.5GB 超えの分だけかかる。見込みは **月 0〜100 円程度**。予算アラートを 300 円で掛けておく。
- 支払い用のカード登録（Google Cloud の請求先アカウント）が要る。
- コードの変更はほぼ無い。`next start` と同じ Node.js で動くので、sharp（画像の縮小）・proxy.ts・ファイル読み込みもそのまま動く。

### ほかの候補を選ばなかった理由

| 候補 | 料金 | 落とした理由 |
|---|---|---|
| Cloudflare Workers 無料 | 0 円 | 1 リクエストあたり CPU 10 ミリ秒まで。Next.js の画面表示はこれを超える。sharp（4 か所）が動かない。Next 16 の proxy.ts（Node.js で動く）にまだ対応していない。直すには画像処理の作り直しが要る |
| Netlify 無料 | 0 円 | 月 300 クレジット。本番デプロイ 1 回で 15 クレジット使い、2026-11 は本番デプロイが 44 回（=660）。超えるとその月の残りはサイトが止まる。週 1 回にまとめれば収まるが、受付サイトが止まる危険が大きい |
| Vercel Hobby | 0 円 | 規約で商用利用不可 |
| Oracle Cloud 無料 VM | 0 円 | 動くが、サーバーの更新・監視を自分でやる必要がある |

## 変わらないもの

- **ドメイン（www.me-ish.art）はそのまま**。DNS の向き先だけ変える。
- **Resend のメールはそのまま使える**。サイトから Resend の API を呼んでいるだけなので、ホストが変わっても関係ない。送信元ドメインの DNS 設定（DKIM など）も触らない。
- **Stripe / Resend の Webhook の URL は変えなくてよい**（ドメインが同じため）。署名の秘密鍵も同じ。
- **Supabase・Google ログインのリダイレクト先も同じ**（ドメインが同じため）。
- 依頼フォーム・管理画面・納品ページ・定期処理の中身は同じコード。

## 変わるもの

| 項目 | Vercel | 移行後 |
|---|---|---|
| 自動デプロイ | main にマージすると自動 | GitHub Actions の「Deploy to Cloud Run」を押す（自動にもできる） |
| PR ごとのプレビュー URL | あり | なし（必要ならあとで足す） |
| 定期処理（cron） | vercel.json | GitHub Actions（`.github/workflows/scheduled-cron.yml`）が同じ時刻に URL を呼ぶ。数分〜数十分遅れることがある |
| 最初の表示 | 速い | しばらく誰も来ていないと、最初の 1 回だけ 2〜5 秒待つことがある（コールドスタート） |
| Vercel Analytics | あり | 止まる（Google アナリティクスは続く） |
| 古いデプロイの URL を塞ぐルール | Vercel の CDN ルール（Audit 162-166） | 切り替え後に Cloud Run の既定 URL（*.run.app）を無効にし、www.me-ish.art だけで受ける |

## keisuke さんの手作業

### 1. Google Cloud の準備（30 分ほど）

1. https://console.cloud.google.com で新しいプロジェクトを作る（名前の例: `me-ish-site`）。
2. 請求先アカウントを作ってカードを登録し、プロジェクトに紐づける。
3. 「お支払い → 予算とアラート」で予算 300 円、50%・100% でメール通知。
4. 次の API を有効にする: Cloud Run Admin API、Artifact Registry API、IAM Credentials API。
5. Artifact Registry で東京（asia-northeast1）に Docker リポジトリ `site` を作る。クリーンアップポリシーで「最新 1 個だけ残す」を設定（イメージ 1 個が約 340MB。無料の 0.5GB に収めるため）。
6. GitHub Actions から出せるように、Workload Identity 連携とサービスアカウントを作る。ここは Claude がコマンドを用意するので、Cloud Shell に貼るだけでよい。

### 2. 環境変数を写す（いちばん大事）

- Vercel の Settings → Environment Variables で **Production** に入っている項目（約 45 個）を、Cloud Run のサービスの「変数とシークレット」に同じ名前・同じ値で入れる。
- Vercel で「Sensitive」になっている値（`NATORI_DASHBOARD_KEY`、`NATORI_DELIVERY_NOTIFICATION_KEY`、`NATORI_STAFF_EMAILS` など）は Vercel の画面からは読み出せない。元の場所（Supabase・Resend・Stripe の管理画面、手元のメモ）から取ってくるか、作り直す。`RESEND_API_KEY` と本番の `SUPABASE_SERVICE_ROLE_KEY` も同じ扱いになっている可能性が高い（Claude からは一覧に出てこなかった）。
- 次の 2 つは **Vercel が自動で入れていた値なので、手で足す**（本番のメール・案件処理の安全確認がこの値を見ている）:
  - `VERCEL_ENV` = `production`
  - `VERCEL_PROJECT_ID` = 今の Vercel プロジェクトの ID（Vercel の Settings → General の Project ID。`NATORI_CASE_RELEASE_TARGET` の中の `project` と同じ値）
- `NEXT_PUBLIC_SITE_URL` = `https://www.me-ish.art` も必ず入れる。
- 値は Claude には見せないでよい。Claude は名前の一覧だけ使う。

### 3. GitHub の設定

リポジトリの Settings → Secrets and variables → Actions に入れる。

- 変数: `GCP_PROJECT_ID`、`GCP_REGION`（`asia-northeast1`）、`GCP_SERVICE`（`me-ish-homepage`）、`GCP_WORKLOAD_IDENTITY_PROVIDER`、`GCP_SERVICE_ACCOUNT`、`NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SITE_URL`
- 秘密: `NEXT_PUBLIC_SUPABASE_ANON_KEY`、`CRON_SECRET`（Vercel の CRON_SECRET と同じ値）
- `CRON_BASE_URL` は **切り替え当日まで入れない**（入れると Vercel の cron と二重に動く）。

### 4. 試しに出す（本番はまだ Vercel のまま）

1. Actions の「Deploy to Cloud Run」を押す。
2. できた *.run.app の URL でポートフォリオ・依頼フォームの表示を確かめる。ログインや決済は www.me-ish.art 前提なので、ここでは表示の確認だけ。

### 5. 切り替え当日（30 分ほど、DNS の反映に最大数時間）

1. Cloud Run の「カスタムドメインを管理」で `www.me-ish.art` と `me-ish.art` を追加し、表示された DNS レコードを控える。
2. DNS（me-ish.art は Google のネームサーバー `ns-cloud-b*.googledomains.com`）で、www と apex の向き先を Vercel から Cloud Run の値に書き換える。Resend 用の TXT / MX / CNAME は触らない。
3. 証明書が発行されたら（15 分〜数時間）、www.me-ish.art でログイン・依頼フォームの送信（テスト）・管理画面を確認。
4. GitHub の変数 `CRON_BASE_URL` = `https://www.me-ish.art` を入れ、Actions の「Scheduled cron」を手動で 1 回動かして 200 が返るのを見る。
5. Vercel の cron を止める（`vercel.json` の `crons` を外す PR をマージ）。
6. Cloud Run の既定 URL を無効にする（`gcloud run services update me-ish-homepage --region asia-northeast1 --no-default-url`）。
7. 数日問題がなければ Vercel Pro を解約する。Vercel のプロジェクトは消さずに残し、戻すときに使う。

### 戻し方

DNS の向き先を Vercel に戻すだけで元に戻る（Vercel のプロジェクトと環境変数を消していなければ）。`CRON_BASE_URL` を空にし、vercel.json の crons を戻す。

## このリポジトリで足したもの

- `Dockerfile` / `.dockerignore`: コンテナで動かす形。中身は `npm run build` → `next start` で、Vercel 向けの設定（next.config.mjs）は変えていない。`output: 'standalone'` は使わない（`HOSTNAME=0.0.0.0` で起動すると proxy.ts の書き換えが別ホスト扱いになり、ページが 307 でループした）。
- `.github/workflows/cloud-run-deploy.yml`: 手動で押したときだけ Cloud Run へ出す。
- `.github/workflows/scheduled-cron.yml`: `CRON_BASE_URL` を入れたときだけ、vercel.json と同じ時刻に定期処理の URL を呼ぶ。
