/**
 * 鬼ごっこ（かぶくん vs ハヤト）の数値。
 * ルール（sim）・町の生成（town）・CPU・描画・HUD のすべてがここを読む。調整はここだけで行う。
 * 1 単位 = 1 m。y が上、x が東、z が南。
 */

// ---- 町（空に浮かぶ おもちゃタウン） ----
/** 島の一辺（m）。町は x, z ともに 0〜TOWN_SIZE */
export const TOWN_SIZE = 128;
/** 大通りの幅 */
export const STREET_WIDTH = 7;
/** 街区（大通りに囲まれた四角）の数（一辺あたり） */
export const BLOCKS_PER_SIDE = 4;
/** 建物どうしの間の路地の幅。青鬼（半径 1.3）は通れない */
export const ALLEY_WIDTH = 2.2;
/** 建物の高さの範囲 */
export const BUILDING_MIN_H = 4;
export const BUILDING_MAX_H = 17;

// ---- かぶくん（プレイヤー） ----
export const PLAYER_RADIUS = 0.45;
/** カプセルの円柱部分の半分の長さ。体の高さ = 2 × (半径 + これ) = 1.4 m */
export const PLAYER_HALF_HEIGHT = 0.25;
export const PLAYER_HEIGHT = 2 * (PLAYER_RADIUS + PLAYER_HALF_HEIGHT);
export const WALK_SPEED = 5.4;
export const SPRINT_SPEED = 8.6;
/** 地上での加速（m/s²）。止まる・向きを変えるのも同じ */
export const GROUND_ACCEL = 60;
/** 空中での加速 */
export const AIR_ACCEL = 18;
/** ダッシュできる長さ（秒） */
export const STAMINA_MAX = 3.5;
export const STAMINA_REGEN = 0.8;
/** 息切れのあと、ここまで戻るまで走れない */
export const STAMINA_RECOVER = 1.2;
export const JUMP_SPEED = 9.2;
export const GRAVITY = 24;
/** 自動で乗り越える段差の高さ */
export const STEP_HEIGHT = 0.55;
export const MAX_HP = 3;
/** 当たったあと無敵になる時間（着地してから数える） */
export const INVULN_TIME = 2;

// ---- ふっとび（被弾・パンチ・ミサイル） ----
export const KNOCKBACK = 18;
export const KNOCKBACK_UP = 12;
export const FLING_GRAVITY_MUL = 0.6;
/** 1 秒あたりに横の速さが減る割合 */
export const FLING_DRAG = 0.12;
/** 壁・天井に当たったときに跳ね返る割合 */
export const FLING_BOUNCE = 0.6;
/** 着地で弾む割合（この速さより速く落ちたときだけ） */
export const FLING_LAND_BOUNCE = 0.45;
export const FLING_BOUNCE_MIN = 3.5;
/** 地面を転がるときの摩擦（m/s²） */
export const FLING_FRICTION = 14;
/** これより遅くなって着地したら操作が戻る */
export const FLING_END_SPEED = 2.5;
export const FLING_MAX_TIME = 5;
/** 1 回の移動でこれより長く進まない（すり抜け防止） */
export const FLING_SUBSTEP = 0.4;

// ---- ハヤト（空飛ぶ顔の鬼） ----
export const HAYATO_START = 4;
/** この秒数ごとに倍に増える */
export const HAYATO_DOUBLE_INTERVAL = 30;
export const HAYATO_MAX = 24;
/** 新しく出るハヤトは、生きている人全員からこれ以上離れた所 */
export const HAYATO_SPAWN_MIN_DIST = 36;
export const HAYATO_WANDER_SPEED = 3.4;
export const HAYATO_CHASE_SPEED = 5.4;
/** 1 分あたりに速さの倍率が上がる量と上限 */
export const HAYATO_SPEEDUP_PER_MIN = 0.07;
export const HAYATO_SPEEDUP_MAX = 1.45;
/** 地面（屋根）から顔の中心までの高さ */
export const HAYATO_HOVER = 2.4;
/** 高さを合わせる速さ（m/s） */
export const HAYATO_CLIMB_SPEED = 7;
export const HAYATO_SIZE = 1.7;
export const SIGHT_RANGE = 32;
/** 見える角度（前方からの cos。0.3 ≒ 左右 72°） */
export const SIGHT_COS = 0.3;
/** この距離より近いと後ろにいても気づく */
export const SENSE_RANGE = 5;
/** 見失ってから最後に見た場所を探す時間 */
export const SEARCH_TIME = 6;
/** 追うときに保とうとする距離 */
export const CHASE_KEEP = 9;
/** 向きを変える速さ（rad/s） */
export const HAYATO_TURN_SPEED = 3.2;

// ---- レーザー ----
/** ため（秒）。この間、口が開いて照準の線が見える */
export const LASER_CHARGE = 0.85;
export const LASER_COOLDOWN = 1.9;
export const LASER_SPEED = 36;
export const LASER_RANGE = 48;
export const LASER_RADIUS = 0.35;
/** 相手の動きの先読み（0 = しない, 1 = 完全に） */
export const LASER_LEAD = 0.45;

// ---- 青鬼ハヤト（でかくて青い。どこまでも追い、触れたら食べる） ----
export const BLUE_FIRST = 60;
export const BLUE_INTERVAL = 90;
export const BLUE_MAX = 2;
export const BLUE_SIZE = 3.4;
/** 幅 2.6 m なので、幅 2.2 m の路地には入れない */
export const BLUE_RADIUS = 1.3;
export const BLUE_SPEED = SPRINT_SPEED;
export const BLUE_WANDER_SPEED = 3;
export const BLUE_SIGHT_RANGE = 36;
export const BLUE_TOUCH = 0.25;
export const BLUE_EAT_TIME = 2.4;
/** いまの相手よりこれだけ近い人がいたら狙いを移す */
export const BLUE_SWITCH = 4;
/** 近づけないままこの秒数がたつとあきらめる */
export const BLUE_GIVEUP = 5;
/** あきらめた相手をまた狙うまで */
export const BLUE_IGNORE = 12;
/** 壁につかえたとき横へ回り込む時間 */
export const BLUE_DETOUR = 1.2;

// ---- 隕石ハヤト（空に浮かび、じっとしている人に隕石を落とす） ----
export const METEOR_FIRST = 40;
export const METEOR_INTERVAL = 70;
export const METEOR_MAX = 2;
export const METEOR_SIZE = 5;
/** 浮いている高さ（いちばん高い建物より上） */
export const METEOR_ALT = 30;
export const METEOR_DRIFT = 2;
export const METEOR_SPEED = SPRINT_SPEED;
export const METEOR_OVERHEAD = 1.5;
/** この距離より動かずにいる時間が METEOR_STILL_TIME を超えた人を狙う */
export const METEOR_STILL_RADIUS = 3;
export const METEOR_STILL_TIME = 4;
/** 真上に着いてから隕石が落ちるまで（地面に赤い印が出る） */
export const METEOR_WARN = 1.6;
export const METEOR_FALL_SPEED = 42;
export const METEOR_COOLDOWN = 2.5;
export const METEOR_HIT_RADIUS = 3.6;

// ---- ミサイル（外側から狭まる） ----
export const ZONE_START = 60;
/** 四方の壁が内側へ進む速さ（m/s） */
export const ZONE_SPEED = 0.5;
/** 狭まりきったときの一辺 */
export const ZONE_MIN = 30;
/** 壁からこれより近い（外側を含む）人はミサイルに当たって内側へふっとぶ */
export const ZONE_HIT_DIST = 0.6;

// ---- パンチ・ロケット ----
export const PUNCH_RANGE = 2.2;
export const PUNCH_HEIGHT = 1.6;
export const PUNCH_COOLDOWN = 2.5;
/** こん棒を振る見た目の速さ（1 秒あたり。2.2 で約 0.45 秒） */
export const SWING_ANIM_RATE = 2.2;
/** パンチで相手が動けない時間（着地してから） */
export const PUNCH_STUN = 3;
export const PUNCH_KNOCK = KNOCKBACK;
export const PUNCH_KNOCK_UP = KNOCKBACK_UP;
/** 動けない人をさらに殴ると、この倍率でふっとぶ（ハメ技防止） */
export const PUNCH_COMBO_MUL = 3.2;
export const PUNCH_COMBO_UP = 20;
export const ROCKET_PICKUPS = 12;
export const ROCKET_RESPAWN = 25;
export const ROCKET_MAX = 3;
export const PICK_RADIUS = 1.4;
export const ROCKET_SPEED = 30;
export const ROCKET_RANGE = 70;
export const ROCKET_COOLDOWN = 0.7;
export const ROCKET_HIT_RADIUS = 0.9;
/** ロケットのねらいを助ける角度（ラジアン。左右・上下。この中に見えるハヤトがいれば、そちらへ飛ぶ） */
export const ROCKET_ASSIST_YAW = 0.3;
export const ROCKET_ASSIST_PITCH = 0.9;
export const ROCKET_STUN_RADIUS = 4;
export const ROCKET_STUN = 1.5;
export const ROCKET_HAYATO_STUN = 2.5;
export const ROCKET_KNOCK = 9;

// ---- ハート（ロケットで倒したハヤトが落とす） ----
export const HEART_LIFETIME = 30;

// ---- 試合 ----
/** 始まりのカウントダウン（秒） */
export const COUNTDOWN = 3;
/** シミュレーションの 1 歩（秒） */
export const SIM_DT = 1 / 60;
/** ハヤトに見失われてから怖い曲を戻すまで */
export const SCARY_HOLD = 4;
/** CPU の最大数 */
export const CPU_MAX = 5;

/** 席の色（かぶくんの体を染める）と名前 */
export const PLAYER_COLORS: readonly { hex: string; name: string }[] = [
  { hex: '#ffffff', name: 'しろ' },
  { hex: '#ff6b6b', name: 'あか' },
  { hex: '#4dabf7', name: 'あお' },
  { hex: '#ffd43b', name: 'きいろ' },
  { hex: '#69db7c', name: 'みどり' },
  { hex: '#c084fc', name: 'むらさき' },
];

/** ベスト記録の保存キー（CPU の人数ごと） */
export const BEST_KEY = 'kabu-party.tag.best';

// ---- 足かせと鎖（部屋で「あり」にしたとき。生きている人どうしを順につなぐ） ----
/** 鎖の長さ（つながった 2 人は、横にこれ以上離れられない） */
export const CHAIN_LENGTH = 10;
/** 鎖が引く強さ（1 秒あたり）。離れすぎた長さ × この値の速さで、相手の方へ引き寄せられる */
export const CHAIN_STIFFNESS = 7;
/** 鎖に引っぱられて動く速さの上限（m/s。張った鎖で瞬間移動しないように） */
export const CHAIN_PULL_MAX = 30;
/** ふっとんでいる人を鎖が引き戻す強さ（離れすぎた 1 m あたりの加速度 m/s²） */
export const CHAIN_FLING_PULL = 3;
