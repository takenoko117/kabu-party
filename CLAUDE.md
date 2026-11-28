# かぶくんパーティー：開発メモ

ブラウザのパーティーゲーム集。Vite + TypeScript + Babylon.js + Rapier + Howler + jsfxr。GitHub Pages で公開（`base: './'`）。

## コマンド

- `npm run dev`：開発サーバー
- `npm test`：vitest（node 上で Rapier を動かしてシミュレーションを確かめる）
- `npm run typecheck` / `npm run build`
- `cd server && npm run dev`：オンラインの中継サーバー（ws://localhost:8787）。公開は `npm run deploy`（要 `wrangler login`）

変更したら `npm test` と `npm run typecheck` を通すこと。

実装が終わったら、毎回 GitHub の main にコミットしてプッシュする（確認は不要）。`server/` や `src/net/` などサーバーに関わる変更があれば、Claude が `cd server && npm.cmd run deploy` でデプロイまでしておく（wrangler はログイン済み）。

## 構成

- `src/app/`：画面の切り替え、設定、アイコン（絵文字は使わず SVG）
- `src/engine/`：描画まわり。`Stage3D` はゲームごとに新しい Scene を作り、終わったら丸ごと捨てる。Engine は共有。
- `src/audio/`：効果音（jsfxr）と BGM（自作シーケンサー）
- `src/input/`：キーボード・マウス・タッチ
- `src/net/`：オンライン。`protocol.ts`（サーバーと共有する通信の形）、`room.ts`（部屋のルール。サーバーとオフラインの部屋で共有）、`RoomClient.ts`（WebSocket の `RoomClient` と、サーバーにつながらないときの `LocalRoomClient`。どちらも `RoomLink`）
- `server/`：Cloudflare Workers + Durable Objects の中継サーバー。部屋ごとの `RoomObject` と、部屋の一覧係 `DirectoryObject`（ルールは `directory.ts`、tests/directory.test.ts）
- 鬼ごっこにひとり用のモードはない。タイトル → 部屋の一覧 → 部屋 → 試合 → 結果 → 部屋。ひとりで遊ぶときも部屋をつくって CPU とはじめる
- `src/games/<ゲーム名>/`：ゲームごとのフォルダ。
  - `config.ts` に数値を集める
  - `sim.ts` は描画に依存しない固定ステップ（1/60 秒）のシミュレーション。結果はイベント（`TagEvent`）で外へ伝える
  - `view.ts` / `hud.ts` がイベントと状態を見て描画する
  - 鬼ごっこのオンラインはホストが計算する方式。sim の role が `host` / `guest` / `solo`。ほかの画面で動かす人は `remote`（届いた位置で動かす）。`net.ts` が位置（20 Hz）・様子（15 Hz）・パンチを送り合う
  - 足かせと鎖：部屋の設定 `chain`。sim の `chained` / `chainLinks()` / `pullByChain()`（各画面は自分で動かしている人だけを引く）。見た目は `chainView.ts`
  - `station/`：岐阜駅のボクセル（元のゲームから移植）。`stationLayout.ts` が当たり判定の箱と TownLayout に変える。描画は `engine/VoxelMesh.ts`

## 約束ごと

- コメントや画面の文言は日本語（子どもにも読めるやさしい言葉）
- 座標は x が東、z が南、y が上。`yaw = atan2(dx, dz)`
- ゲームの仕様を変えたら `tests/` も直す
- 開発中は `window.__app` からゲームを触れる（本番ビルドには出ない）
