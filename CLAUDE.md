# かぶくんパーティー：開発メモ

ブラウザのパーティーゲーム集。Vite + TypeScript + Babylon.js + Rapier + Howler + jsfxr。GitHub Pages で公開（`base: './'`）。

## コマンド

- `npm run dev`：開発サーバー
- `npm test`：vitest（node 上で Rapier を動かしてシミュレーションを確かめる）
- `npm run typecheck` / `npm run build`

変更したら `npm test` と `npm run typecheck` を通すこと。

## 構成

- `src/app/`：画面の切り替え、設定、アイコン（絵文字は使わず SVG）
- `src/engine/`：描画まわり。`Stage3D` はゲームごとに新しい Scene を作り、終わったら丸ごと捨てる。Engine は共有。
- `src/audio/`：効果音（jsfxr）と BGM（自作シーケンサー）
- `src/input/`：キーボード・マウス・タッチ
- `src/games/<ゲーム名>/`：ゲームごとのフォルダ。
  - `config.ts` に数値を集める
  - `sim.ts` は描画に依存しない固定ステップ（1/60 秒）のシミュレーション。結果はイベント（`TagEvent`）で外へ伝える
  - `view.ts` / `hud.ts` がイベントと状態を見て描画する

## 約束ごと

- コメントや画面の文言は日本語（子どもにも読めるやさしい言葉）
- 座標は x が東、z が南、y が上。`yaw = atan2(dx, dz)`
- ゲームの仕様を変えたら `tests/` も直す
- 開発中は `window.__app` からゲームを触れる（本番ビルドには出ない）
