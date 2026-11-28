# かぶくんパーティー

かぶくんを操作して遊ぶ、ブラウザのパーティーゲーム集です。インストールなしで、PC でもスマホでも遊べます。

## 第1弾：鬼ごっこ

鬼の **ハヤト** から逃げ回ります。最後まで生き残った人の勝ちです（ひとりで遊ぶときは、生き残った時間を競います）。

- **ハヤト**：町を飛び回り、見つけた人にためてからレーザーを撃ちます。30 秒ごとに数が倍になります。
- **青鬼ハヤト**（60 秒から）：大通りを追いかけてきて、触れると一発アウト。狭い路地には入れません。
- **隕石ハヤト**（40 秒から）：じっとしている人の真上に来て隕石を落とします。
- **ミサイル**（60 秒から）：町の外側から壁が狭まり、外にいるとダメージを受けます。
- HP は 3。当たるとふっとび、しばらく無敵になります。
- **ロケット**を拾うとハヤトを撃ち落とせます。倒したハヤトはハートを落とし、拾うと HP が回復します。
- 素手のときは**パンチ**で、となりのライバルをふっとばせます。

### そうさ

| | キーボード・マウス | スマホ |
|---|---|---|
| いどう | WASD / 矢印キー | 画面の左側をなぞる |
| 見回す | マウス（画面をクリック）/ Q・E | 画面の右側をなぞる |
| ダッシュ | Shift | ダッシュボタン |
| ジャンプ | Space | ジャンプボタン |
| パンチ・ロケット | F / J / クリック | 画面の右側をタップ |
| ポーズ | Esc / P | 右上のボタン |

CPU は 0〜5 人まで加えられます。

### ステージ

- **おもちゃタウン**：空に浮かぶ島の町。遊ぶたびに町の形が変わります。
- **JR岐阜駅**：OpenStreetMap のデータから作った、ボクセルの岐阜駅前（駅舎・ペデストリアンデッキ・金の信長像・まわりのビル）。1 ブロック 1.5 m で、約 336 m 四方。

### オンライン

準備画面の「オンラインで遊ぶ」から、友だちと**同じ合言葉**を入れると同じ部屋に入れます（6 人まで。空いた席には CPU を入れられます）。
最初に入った人がホストになり、ステージと CPU の人数を決めて始めます。ハヤトや当たり判定はホストの画面で計算し、ほかの人へ送ります。

## 開発

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # ルールのテスト（vitest）
npm run build      # dist/ に出力
```

`main` に push すると GitHub Actions がテストとビルドを行い、GitHub Pages に公開します。

### オンラインの中継サーバー（Cloudflare Workers）

`server/` は部屋ごとにメッセージを中継するサーバーです（Workers + Durable Objects。部屋のルールは `server/src/room.ts`、通信の形は `src/net/protocol.ts`）。

```bash
cd server
npm install
npm run dev        # ws://localhost:8787（npm run dev のゲームはここにつなぐ）
npx wrangler login # 初回だけ
npm run deploy     # wss://kabu-party-server.<アカウント>.workers.dev に公開
```

公開したら、GitHub のリポジトリの Settings → Secrets and variables → Actions → Variables に
`TAG_SERVER` = `wss://kabu-party-server.<アカウント>.workers.dev` を追加します（ビルドのときに `VITE_TAG_SERVER` として埋め込まれます）。
設定がないビルドでは「オンラインで遊ぶ」ボタンは出ません。接続を許すページは `server/wrangler.toml` の `ALLOWED_ORIGINS` で決めています。

## つかっている技術

- [Babylon.js](https://www.babylonjs.com/)：3D 描画
- [Rapier](https://rapier.rs/)：当たり判定・キャラクターの移動・視線の判定
- [Howler.js](https://howlerjs.com/)：音の再生
- [jsfxr](https://github.com/chr15m/jsfxr)：効果音の生成（音声ファイルなし）
- Vite + TypeScript
- フォント：Mochiy Pop One、M PLUS Rounded 1c（Fontsource）

- [Cloudflare Workers / Durable Objects](https://developers.cloudflare.com/durable-objects/)：オンラインの部屋

BGM は WebAudio で鳴らす自作のシーケンサーです。町は毎回シード値から自動で作られます。岐阜駅の地図データは © OpenStreetMap contributors（ODbL）です。
