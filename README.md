# かぶくんパーティー

かぶくんを操作して遊ぶ、ブラウザのパーティーゲーム集です。インストールなしで、PC でもスマホでも遊べます。

## 第1弾：鬼ごっこ

鬼の **ハヤト** から逃げ回ります。最後まで生き残った人の勝ちです。

- **ハヤト**：町を飛び回り、見つけた人にためてからレーザーを撃ちます。30 秒ごとに数が倍になります。
- **青鬼ハヤト**（60 秒から）：大通りを追いかけてきて、触れると一発アウト。狭い路地には入れません。
- **隕石ハヤト**（40 秒から）：じっとしている人の真上に来て隕石を落とします。
- **ミサイル**（60 秒から）：町の外側から壁が狭まり、外にいるとダメージを受けます。
- HP は 3。当たるとふっとび、しばらく無敵になります。
- **ロケット**を拾うとハヤトを撃ち落とせます（だいたいハヤトの方を向いて撃てば、ハヤトへ飛んでいきます）。倒したハヤトはハートを落とし、拾うと HP が全回復します。
- 素手のときは**こん棒**をふって、となりのライバルをふっとばせます。
- **足かせと鎖**（部屋をつくるときに「あり」にできます。ホストは部屋の中でも切り替えられます）：生きている人（CPU も）が順に鎖でつながり、となりの人とは **10 m** までしか離れられません。ひとりで走ると相手を引きずって半分ほどの速さになり、息を合わせて同じ向きへ走れば速く逃げられます。ふっとばされると、つながった相手も引きずられて一緒に飛びます。協力して逃げるか、相手をハヤトの前へ引きずっていく裏切りも自由。アウトになった人は鎖から外れ、その両どなりがつなぎ直されます。

### そうさ

| | キーボード・マウス | スマホ |
|---|---|---|
| いどう | WASD / 矢印キー | 画面の左側をなぞる |
| 見回す | マウス（画面をクリック。固定できないときはドラッグ）/ Q・E | 画面の右側をなぞる |
| ダッシュ | Shift | ダッシュボタン |
| ジャンプ | Space | ジャンプボタン |
| パンチ・ロケット | F / J / クリック | 画面の右側をタップ |
| ポーズ | Esc / P | 右上のボタン |

### ステージ

- **おもちゃタウン**：空に浮かぶ島の町。遊ぶたびに町の形が変わります。
- **JR岐阜駅**：OpenStreetMap のデータから作った、ボクセルの岐阜駅前（駅舎・ペデストリアンデッキ・金の信長像・まわりのビル）。1 ブロック 1.5 m で、約 336 m 四方。

### 部屋で遊ぶ

鬼ごっこはオンラインの部屋で遊びます。タイトルで「鬼ごっこ」を押すと、いま入れる部屋の一覧が出ます。

- 一覧の部屋に「入る」か、名前をつけて「部屋をつくる」（パスワードはありません）。1 部屋 6 人まで
- 最初に入った人がホスト。ステージと CPU の人数（人と合わせて 6 人まで）を決めて「はじめる」
- ひとりで遊びたいときは、部屋をつくって CPU だけでスタート。ほかの人がいない試合は、止めたり早送りしたりできます
- 中継サーバーにつながらないときは「ひとりで遊ぶ」から、この端末だけの部屋で CPU と遊べます

ハヤトや当たり判定はホストの画面で計算し、ほかの人へ送ります。

## 開発

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # ルールのテスト（vitest）
npm run build      # dist/ に出力
```

`main` に push すると GitHub Actions がテストとビルドを行い、GitHub Pages に公開します。

### オンラインの中継サーバー（Cloudflare Workers）

`server/` は部屋ごとにメッセージを中継するサーバーです（Workers + Durable Objects）。部屋のルールは `src/net/room.ts`、部屋の一覧は `server/src/directory.ts`（`GET /rooms`）、通信の形は `src/net/protocol.ts`。

```bash
cd server
npm install
npm run dev        # ws://localhost:8787（npm run dev のゲームはここにつなぐ）
npx wrangler login # 初回だけ
npm run deploy     # wss://kabu-party-server.<アカウント>.workers.dev に公開
```

公開したら、GitHub のリポジトリの Settings → Secrets and variables → Actions → Variables に
`TAG_SERVER` = `wss://kabu-party-server.<アカウント>.workers.dev` を追加します（ビルドのときに `VITE_TAG_SERVER` として埋め込まれます）。
設定がないビルドでは部屋の一覧は出ず、この端末だけの部屋（CPU と遊ぶ）になります。接続を許すページは `server/wrangler.toml` の `ALLOWED_ORIGINS` で決めています。

## つかっている技術

- [Babylon.js](https://www.babylonjs.com/)：3D 描画
- [Rapier](https://rapier.rs/)：当たり判定・キャラクターの移動・視線の判定
- [Howler.js](https://howlerjs.com/)：音の再生
- [jsfxr](https://github.com/chr15m/jsfxr)：効果音の生成（音声ファイルなし）
- Vite + TypeScript
- フォント：Mochiy Pop One、M PLUS Rounded 1c（Fontsource）

- [Cloudflare Workers / Durable Objects](https://developers.cloudflare.com/durable-objects/)：オンラインの部屋

BGM は WebAudio で鳴らす自作のシーケンサーです。町は毎回シード値から自動で作られます。岐阜駅の地図データは © OpenStreetMap contributors（ODbL）です。
