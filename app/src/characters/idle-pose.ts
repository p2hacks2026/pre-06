import type { IdleAct, IdleMotion, Motion } from "../character";
import {
  addRotation,
  FINGER_CHAINS,
  bendLegs,
  liftToe,
  moveFoot,
  plantFeet,
  type Pose,
  type Rig,
  shiftWeight,
  soleOf,
  tiptoe,
} from "./motion";
import { CLASP_OUT, GAZING } from "../idle";

// 人型の待機の動き（何も指示がないあいだ）。どの動きをいつするかはアプリ（idle.ts）が決め、ここは骨の角度だけを決める。
// 骨の決まりは motion.ts（右腕は T ポーズで -x、z をプラスに回すと下がる。x をマイナスに回すと前へ振れる。
// ひじは右腕が y をプラス、左腕がマイナスに回すと前に曲がる。頭は x をプラスでうつむき、y をプラスで画面の右を向く）。

/** 人型が見せられる待機の動き */
export const HUMANOID_IDLE_ACTS: readonly IdleAct[] = [
  "look",
  "shift",
  "yawn",
  "stretch",
  "neck",
  "toeTap",
  "scratch",
  "phone",
  "doze",
  "startle",
  "swing",
  "wander",
  "reachFront",
  "armsCrossed",
  "handsLow",
  "handsBelly",
  "chestOpen",
  "sigh",
  "deepBreath",
  "heelTap",
  "cough",
  "earScratch",
  "eyeRub",
  "holdLaugh",
  "fingerPlay",
  "lieDown",
  "wallLean",
  "wallDoze",
  "chinRest",
  "handsBack",
  "deskNap",
  "tidy",
  "sleeves",
  "hairSweep",
  "wristLoosen",
  "kneeHug",
  "heelFix",
  "compare",
  "pointOut",
  "footTest",
  "scoot",
  "palmWait",
  "findLine",
  "nodOff",
  "sitSwingBack",
  "claspBehind",
  "gazeUp",
  "peekDown",
  "lookUpHigh",
  "crossLookUp",
];

/** 居眠り：こっくりこっくりする時間、しゃがみこむ時間（秒）。そのあとは、しゃがんだまま寝る */
export const DOZE_NOD = 9;
const DOZE_SIT = 1.8;
/** こっくり 1 回の長さ（秒） */
const NOD_TIME = 3;
/** こっくり：傾く側の腕を、上半身の傾きと反対へ戻す角度と、両腕を外へ開く角度（ラジアン）。手が腰のポーチに入らない分だけ */
const DOZE_LEAN_ARM = 0.13;
const DOZE_OPEN_ARM = 0.03;
/** つま先トントン：足を前に出す長さ（脚の長さとの比。NEMU. で約 3 cm）と、つま先を上げる角度（ラジアン） */
const TAP_FORWARD = 0.05;
const TAP_LIFT = 0.32;
/** 手を上げ下げする途中で、ひじを外へ張る角度（ラジアン） */
const ARM_AROUND = 0.2;
/** のび：上げた腕を、真上から外へ開く角度（ラジアン） */
const STRETCH_OPEN = 0.8;
/**
 * 腕の形。並びは arm() と同じ（x・z・elbow・fold・twist、手首の x・y・z。ラジアン）。
 * 手が顔・体・コートにめり込まない角度を、NEMU. のモデルの形から測って決めた。モデルを替えたら、ここを測り直す
 */
export type ArmShape = readonly [number, number, number, number, number, number, number, number];
/** きょろきょろ：手をおでこにかざす */
const SHADE_ARM: ArmShape = [-1.16, -1.46, 1.18, -0.3, 0.6, 0, 0.76, 0.03];
/** あくび：手で口をおさえる */
const YAWN_ARM: ArmShape = [-0.92, -0.17, 1.67, 0.3, 0.65, -0.2, 0.3, 0.18];
/** 頭をかく：手のひらを頭に向けて、指先を頭の横の上のほうに当てる（手首を返して、手の甲が外を向く） */
const SCRATCH_ARM: ArmShape = [0, -2.06, 0.38, 0.93, -0.8, -3.18, 0.68, 0.25];
/** スマホ：両手を胸の前でそろえて、スマホの下半分を左右から持つ */
export const PHONE_ARM: ArmShape = [0.6, -0.69, 1.51, 0.51, 0.84, 0.04, 0.72, -0.07];
/**
 * スマホ：人さし指から小指までの、つけ根・まん中・先の関節を曲げる角度（ラジアン）と、親指を画面の側へ起こす角度（ラジアン）。
 * 4 本の指はスマホの裏（見ている人の側）に添え、親指は画面の上に乗せる。指がスマホに入らない
 * （置く場所と向きは humanoid.ts の PHONE_UP・PHONE_FRONT・PHONE_TILT）
 */
const PHONE_FINGERS = [0.25, 0.3, 0.2] as const;
const PHONE_THUMB = -0.25;
/**
 * つま先トントン：手を腰のうしろで組むまでに通る形。外へ開く → 体のななめ後ろへ引く → 腰のうしろで左右に離して構える → 組む。
 * 手首と指先が体・コートの外を通るように、順に測って決めた
 */
const TAP_PATH: readonly ArmShape[] = [
  [0.28, -0.52, 0, -0.52, -0.08, 0, -0.09, 0.1],
  [0.56, -0.52, 0, -0.79, -0.28, 0, -0.04, 0.26],
  [1.51, -0.63, 0.6, -0.4, 0.76, 0.23, 0.21, -0.08],
  [1.8, -0.84, 0.7, -0.22, 1.08, 0.2, 0.17, -0.13],
];
const ARM_REST: ArmShape = [0, 0, 0, 0, 0, 0, 0, 0];

// ---- 立ったしぐさ（指示書 I）の腕の形 ----
// 下の数は、腕を真下に下ろした形（z を π/2 − armDown だけ足す）から考える：fwd は前へ振り上げる角度（x をマイナス）、
// in はさらに体の内側へ寄せる角度（z。マイナスで外へ開く）、elbow はひじを前へ曲げる角度、twist は上腕を内へひねる角度
// （曲げた前腕が体の前を横切る向きになる）。NEMU. のモデルで測っていない目安なので、モーション検証で見て直す
/** 正面へ腕を伸ばす：最初に胸の前で両手を合わせる形（スマホを持つ形と同じ、両手が胸の前でそろう）と、押し出した形 */
const CLASP_ARM = PHONE_ARM;
const REACH = { fwd: 1.45, in: 0.3, elbow: 0.08 };
/** 腕を組む：先に置く腕（下）と、その上に重ねる腕。上の腕は前・上に少しずらして、前腕どうしが重ならないようにする */
const CROSS = {
  under: { fwd: 0.35, in: 0, elbow: 1.37, twist: 1.2 },
  over: { fwd: 0.45, in: -0.04, elbow: 1.37, twist: 1.28 },
};
// ここから CROSS_LOOK まで：撮った動画（大本.MOV。2026年12月10日の撮影）から測った、その場で眺める動きの数（角度はラジアン、時刻は動きを始めてからの秒）。
// 骨の動きをそのまま流さず、MediaPipe で取った角度の山・谷とその時刻だけを使う。測った値の元は、動画の先頭からの秒で書く
/**
 * 手を腰のうしろで組む：腕を下ろした形から、体の横の外を回して、腰のうしろで両手を重ねるまでに通る形（大本.MOV の立ち姿）。
 * under は先に腰に当てる手（左）、over はその上に重ねる手（右）。
 * NEMU. の体で、手首を置く場所（腰の骨から見て、横 5 cm・上 9 cm・後ろ 15.5 cm。上の手はさらに 2 cm 後ろ）とひじの場所から角度を解き、
 * 途中の形ごとに、後ろから見て手・前腕がコートに埋まらないことを測って決めた。TAP_PATH（つま先トントン）は、両手が 10 cm 離れてコートから 6〜10 cm 浮くので使わない。
 * 形は、手首が進む長さ（全部で 37 cm）が同じになるように並べてある（途中で手が急に速くならない）。
 * in は組むのにかける時間（秒。撮影では 0.7〜1.0 秒。NEMU. はコートの外を回すので少し長い）、lag は上に重ねる手が遅れる時間（秒）、curl は指を軽く曲げる度合い
 */
const BEHIND: { under: readonly ArmShape[]; over: readonly ArmShape[]; in: number; lag: number; curl: number } = {
  under: [
    [0.28, -0.143, 0.403, 0, -0.238, -0.007, 0, 0],
    [0.816, -0.22, 0.463, 0, 0.22, 0.108, -0.004, 0.004],
    [1.226, -0.308, 0.514, 0, 0.654, 0.263, 0.012, -0.007],
    [1.521, -0.48, 0.705, 0, 0.999, 0.505, 0.049, -0.051],
    [1.636, -0.679, 1.021, 0, 1.16, 0.685, -0.094, -0.123],
  ],
  over: [
    [0.252, -0.158, 0.312, 0, -0.182, -0.009, 0, 0],
    [0.615, -0.105, 0.373, 0, -0.03, 0.101, 0.004, 0.007],
    [0.972, -0.076, 0.432, 0, 0.336, 0.275, -0.012, -0.02],
    [1.255, -0.168, 0.582, 0, 0.853, 0.494, -0.05, -0.098],
    [1.448, -0.426, 0.836, 0, 1.189, 0.764, -0.009, -0.211],
  ],
  in: 1.25,
  lag: 0.15,
  curl: 0.5,
};
/**
 * 腕を組む（crossLookUp）：下ろした形から、体の前の外を回して、胸の前で組むまでに通る形。under は先に置く腕（右）、over はその上に重ねる腕（左）。
 * 両ひじをほぼ直角（下の腕 81°・上の腕 95°）に曲げ、前腕を横にして、左の前腕を右の前腕の上に重ねる
 * （タコ山田さんの「肘をもっと直角に曲げていい」「腕組は左右どちらかの腕を上側にするといいかも」、2026年12月11日）。
 * 手首を置く場所（腰の骨から見て、下の腕は体のまん中から 1 cm・上 15 cm・前 11 cm、上の腕は 2.5 cm・上 20 cm・前 13 cm。高さの差 5.5 cm）と
 * ひじの場所から角度を解いた。上の手は反対の前腕に乗せ、下の手は上の腕のそでの下へ入れる。
 * 正面から光線を飛ばして、腕より先に体・コートに当たらないことを確かめた（下の手の指先だけは、上の腕のそでに隠れる）。
 * CROSS（armsCrossed）は、左右の前腕が同じ高さ・同じ奥行きで重なり、手が体の横へ突き出るので使わない。形は、手首が進む長さ（39 cm・40 cm）が同じになるように並べてある
 */
const CROSS_PATH: { under: readonly ArmShape[]; over: readonly ArmShape[] } = {
  under: [
    [0.055, -0.168, 0.553, 0, 0.122, -0.003, 0.001, 0.206],
    [0.016, -0.183, 1.036, 0, 0.229, -0.121, 0.008, 0.384],
    [0.025, -0.185, 1.354, 0, 0.56, -0.262, 0.142, 0.614],
    [0.101, -0.19, 1.41, 0, 1.078, -0.384, 0.393, 0.855],
  ],
  over: [
    [0.052, -0.168, 0.553, 0, 0.122, -0.005, 0.003, 0.21],
    [-0.101, -0.159, 0.872, 0, 0.227, -0.181, 0.12, 0.439],
    [-0.18, -0.137, 1.243, 0, 0.422, -0.333, 0.223, 0.677],
    [-0.065, -0.131, 1.665, 0, 0.743, -0.367, 0.253, 0.87],
  ],
};
/**
 * 手を後ろで組んで立つ（claspBehind。大本.MOV の 4.268〜13.851 秒、120.900〜126.768 秒）：手を腰のうしろで組んで片足に体重を預け、
 * 横をちらっと見て（頭を 20〜27°、0.9 秒かけて向け、2 秒ほど見る）、反対側も短く見て（8〜15°、0.7 秒）、正面へ戻る。
 * 見ているあいだ、頭は 3 秒ほどの周期で数度ゆれ、少し上を向く。look で向き始め、hold で向き終わり、other で反対側へ、back から done で正面へ戻る
 */
const CLASP = { time: 8.2, look: 1.5, hold: 2.4, other: 4.5, back: 5.9, done: 6.7, side: 0.4, far: 0.2, up: 0.1, drift: 0.07, driftTime: 3.1 };
/**
 * ぼんやり見上げる（gazeUp。大本.MOV の 13.851〜25.947 秒）：腕を下ろしたまま、上をゆっくり見上げて眺める。
 * 撮影では、1.3 秒で頭を 17〜19° 上げ、そのまま 9 秒ほど見ている。視線は横（14°）から正面へ 4 秒かけてゆっくり流れ、
 * 終わりに反対側（8〜19°）をちらっと見てから下ろす。NEMU. はフードが大きいので、上向きは 22° にする（上を見上げる と同じ理由）
 */
const GAZE_UP = { time: 10, up: 0.38, side: 0.24, far: 0.26 };
/**
 * かがんでのぞきこむ（peekDown。大本.MOV の 116.930〜120.900 秒、232.092〜239.795 秒）：手を後ろで組んだまま、上体を前へ倒して足もとをのぞきこみ、ゆっくり起きる。
 * 撮影では、倒し始めてから 1.1 秒でいちばん倒れ（上体 31°）、0.4 秒止まって、1.8 秒かけて起きる（入りより抜けが長い）。
 * 頭は胸に対して 25° 下を向き、ひざが 20° ほどゆるむ（上体を倒すと、腰が後ろへ引ける分）。
 * 手を組み終わるころ（start）に倒し始め、起きてから（back）手を下ろす。NEMU. は胸の骨がないので、上体の傾きは背骨 1 本で作る
 */
const PEEK = { time: 5.65, start: 1, peak: 2.1, hold: 2.5, back: 4.3, bend: 0.5, head: 0.4, knee: 0.17, glance: 0.18 };
/**
 * 上を見上げる（lookUpHigh。大本.MOV の 126.768〜138.108 秒、239.795〜248.833 秒）：手を後ろで組んで、上半身を片側へ向け、高いところを見上げる。
 * 体を向けるのに 1.7 秒、頭を大きく上げ（+20°）、しばらく上を見ながら左右に少し視線を動かし（±15°、3 秒ほどで行って戻る）、0.9 秒で下ろす。
 * 撮影では体ごと 130° 回って肩ごしに見上げたが、待機の動きでは体の向きを変えないので、上半身のひねり（out.yaw）と首で向ける。
 * 首の上向きは、測った最大（胸に対して +28°）を少し超える 31° にする。NEMU. はフードが大きく、+25° では横から見て上を向いたと分からなかった（録画で確かめた）。
 * 頭を上げるのは、撮影では 0.3 秒だったが、NEMU. の大きい頭では首が跳ねて見えるので 0.6 秒かける
 */
const LOOK_HIGH = { time: 10.75, turn: 0.42, up: 0.55, arch: 0.1, drift: 0.26, driftTime: 3.1 };
/**
 * 腕を組んで見上げる（crossLookUp。大本.MOV の 43.057〜48.393 秒、75.740〜84.878 秒）：腕を組んでから、上半身を斜めへ向け、
 * 首を少しかしげて上を見たまま考える。撮影では、体を 30〜40° 向け、頭は胸に対して +5〜+14° 上・+20〜+38° 横を向き、
 * 首を 12〜15° かしげたまま 8 秒ほどほぼ止まる（小さく 0.3 秒ずつゆれる）
 */
const CROSS_LOOK = { time: 10, turn: 0.3, up: 0.17, side: 0.4, roll: 0.22 };
/** 腕を下へ伸ばして手を合わせる：ひじはほぼ伸ばし、手が腰のポーチの前を通るよう、少し前へ出してから内へ寄せる */
const LOW = { fwd: 0.35, in: 0.27, elbow: 0.12 };
/** おなかの前で手を合わせる：ひじを曲げて少し外へ張り（体とひじのあいだに空間ができる）、前腕を内へ向けて手を重ねる */
const BELLY = {
  under: { fwd: 0.2, in: -0.1, elbow: 1.45, twist: 0.8 },
  over: { fwd: 0.27, in: -0.08, elbow: 1.4, twist: 0.92 },
};
/** 胸を開く伸び：わきを閉じてひじを曲げ、後ろへ引く（x をプラス）。前腕は外へひらく（twist をマイナス） */
const OPEN = { in: -0.08, back: 0.5, elbow: 1.5, twist: -0.35 };
/**
 * 反対側の手で耳をかく（I5）：手は、あくびで口をおさえる形（YAWN_ARM）で体の前を通ってから、頬の外側を回って反対の耳へ行く。
 * 耳の形は、口の形から、さらに内へ寄せ（z）、高く上げ（x）、ひじを曲げた目安。モーション検証で見て直す
 */
const EAR_ARM: ArmShape = [-1.2, 0.2, 1.95, 0.3, 0.75, -0.2, 0.42, 0.22];
/** 目元をかく（I6）：指先を同じ側の目尻へ。口をおさえる形（YAWN_ARM）とおでこにかざす形（SHADE_ARM）のあいだの目安 */
const EYE_AT = 0.45;
/** かかとトントン：かかとを上げる角度（ラジアン）と、トントンする回数 */
const HEEL = { lift: 0.22, taps: 4 };
/** 咳：出る時刻（秒）と強さ。2 回目は side が 1 のときだけ出る（強さと間隔を変える） */
const COUGHS = [
  { at: 0.95, amp: 1 },
  { at: 1.5, amp: 0.55 },
];
/**
 * 座って居眠りして倒れかけ、はっと起きる（nodOff。要望39・40）の時間割（秒）。
 * まぶたが重くなる（〜heavy）→ 視線が止まる（〜chin の始まり）→ 顎が落ちる（chin）→ 少し遅れて上体が支えから外れかける（slip）→
 * はっと目を開け、ふちについた手で押して戻す（wake）→ 何をしていたか思い出す間（remember）
 */
const NOD_OFF = {
  heavy: 2.4,
  chin: [3.2, 4.6] as const,
  slip: [4.3, 5.8] as const,
  wake: 5.8,
  remember: [
    [6.6, 0],
    [7.4, 1],
    [8.6, 1],
    [9.3, 0],
  ] as [number, number][],
};

/**
 * 笑いをこらえるとき（holdLaugh）に、肩と頬へ漏れる度合い（0〜1 くらい）。k は動きの進み（0〜1）。
 * こらえ始めに 2 回（強さを変えて）、顔をそらして見直したあとに、もう 1 回いちばん大きく
 */
export function holdLaughLeak(k: number): number {
  const bursts = [
    { at: 0.2, amp: 0.7, len: 0.07 },
    { at: 0.29, amp: 0.45, len: 0.05 },
    { at: 0.66, amp: 1, len: 0.1 },
  ];
  let v = 0;
  for (const b of bursts) {
    const u = (k - b.at) / b.len;
    if (u > 0 && u < 1) v = Math.max(v, b.amp * Math.sin(Math.PI * u));
  }
  return v;
}

/** 咳で胸が縮んでいる度合い（0〜1 くらい）。速く縮んで、ゆっくり戻る */
function coughHit(i: IdleMotion): number {
  let v = 0;
  COUGHS.forEach((c, n) => {
    if (n > 0 && i.side < 0) return;
    const x = i.t - c.at;
    if (x > 0) v += c.amp * Math.min(1, x / 0.05) * Math.exp(-Math.max(0, x - 0.05) / 0.16);
  });
  return v;
}

/** 片方の足の、つま先の先を床につけたまま、かかとを angle ラジアン上げる（かかとでトントンするとき。liftToe の逆） */
function liftHeel(pose: Pose, rig: Rig, side: "left" | "right", angle: number) {
  if (angle <= 0) return;
  const { toe, ankle } = soleOf(rig);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  moveFoot(pose, rig, side, toe * (1 - c) + ankle * s, toe * s - ankle * (1 - c), angle);
}

/**
 * 立って待っているあいだの体重の乗せかえ（人は、左右の足に体重を乗せかえながら立っている）。
 * 決まった周期でゆれると機械のように見えるので、乗せかえる時刻・どちらの足に・どれだけ乗るかを、時間から決まる乱数で毎回変える。
 * 左右だけでなく、前後（足首を中心に体ごと）・骨盤のひねり・骨盤の傾き（体重を乗せた足の側の腰が上がり、反対の腰が下がる）も動かし、
 * 上半身・頭・腕は少し遅れて、骨盤と逆へ傾いてつり合いをとる。乗せかえた直後は、少し行きすぎてから落ち着く（ばねのように）。
 * - SWAY_X：腰を横へ動かす長さ（脚の長さとの比。NEMU. で約 4 cm）
 * - SWAY_FWD：体ごと前後へ傾く角度（足首を中心に。ラジアン）
 * - SWAY_ROLL：骨盤を傾ける角度（ラジアン）。上半身は、それより大きく逆へ傾けて、肩の線を骨盤と逆向きにする
 * - SWAY_TWIST：骨盤をひねる角度（ラジアン）。体重が乗っていない足の側の腰が、少し前へ出る
 * - SWAY_HEEL：体重が乗っていない足の、かかとを浮かす高さ（脚の長さとの比）。気持ち、ほんの少しだけ
 * - SWAY_ARM：立って待っているあいだ、両腕を外へ開く角度（ラジアン）。手が腰のポーチに入らない分だけ
 */
const SWAY_X = 0.06;
const SWAY_FWD = 0.022;
const SWAY_ROLL = 0.07;
const SWAY_TWIST = 0.07;
const SWAY_HEEL = 0.016;
const SWAY_ARM = 0.05;

/** 体重の乗せかえ 1 回分：始める時刻（秒）と、そこへ向かう先 */
interface SwayKey {
  t: number;
  /** どちらの足に乗るか（-1〜1。プラスで体の左の足） */
  side: number;
  /** 前後（-1〜1。プラスで前） */
  fwd: number;
  /** 骨盤のひねり（-1〜1。プラスで体の左を向く） */
  twist: number;
  /** 動きの速さ（ばねの固さ。1 秒あたりのラジアン）。左右・前後・ひねりで少しずつ違う */
  w: [number, number, number];
  /** 前後とひねりが、左右より遅れて動き出す時間（秒） */
  lag: [number, number];
}

/** 決まった順に出る乱数（mulberry32）。同じ時刻なら、いつ見ても同じ動きになる */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const swayRand = seeded(0x4e454d55);
const between = (a: number, b: number) => a + (b - a) * swayRand();
const SWAY_KEYS: SwayKey[] = [{ t: -10, side: 0.7, fwd: 0, twist: 0.3, w: [3, 2.4, 2.8], lag: [0, 0] }];

/** time 秒まで、乗せかえの予定を作っておく */
function planSway(time: number) {
  for (let last = SWAY_KEYS[SWAY_KEYS.length - 1]; last.t <= time + 1; last = SWAY_KEYS[SWAY_KEYS.length - 1]) {
    const r = swayRand();
    let side: number;
    let hold: number;
    if (r < 0.58 || Math.abs(last.side) < 0.2) {
      // 反対の足へ乗せかえる
      side = (last.side > 0 ? -1 : last.side < 0 ? 1 : swayRand() < 0.5 ? -1 : 1) * between(0.55, 1);
      hold = between(2.6, 6.5);
    } else if (r < 0.85) {
      // 同じ足のまま、乗り直す（少し深く、または浅く）
      side = Math.sign(last.side) * between(0.4, 1);
      hold = between(1.4, 3.2);
    } else {
      // 両足に、ほぼ均等に乗る
      side = between(-0.25, 0.25);
      hold = between(1.8, 3.5);
    }
    const fwd = swayRand() < 0.7 ? between(-0.9, 0.9) : last.fwd;
    const twist = Math.max(-1, Math.min(1, 0.6 * side + between(-0.45, 0.45)));
    SWAY_KEYS.push({
      t: last.t + (last === SWAY_KEYS[0] ? 10 + between(0.5, 2) : between(0.85, 1.15) * hold),
      side,
      fwd,
      twist,
      w: [between(2.4, 3.6), between(1.8, 2.8), between(2.2, 3.2)],
      lag: [between(0, 0.5), between(0.05, 0.4)],
    });
  }
}

/** 0 から 1 へ、ばねのように動く（少し行きすぎてから戻る）。tau は動き出してからの時間（秒）、w はばねの固さ */
function spring(tau: number, w: number, damp = 0.72): number {
  if (tau <= 0) return 0;
  const wd = w * Math.sqrt(1 - damp * damp);
  return 1 - Math.exp(-damp * w * tau) * (Math.cos(wd * tau) + ((damp * w) / wd) * Math.sin(wd * tau));
}

/** ゆっくりした、ゆらぎ（-1〜1 くらい）。周期がそろわない波を重ねる */
function wander(time: number, seed: number): number {
  return (
    0.5 * Math.sin(time * 0.37 + seed) +
    0.3 * Math.sin(time * 0.83 + seed * 2.1) +
    0.2 * Math.sin(time * 1.71 + seed * 3.7)
  );
}

export interface Sway {
  /** どちらの足に体重が乗っているか（-1〜1。プラスで体の左の足） */
  side: number;
  /** 前後（-1〜1。プラスで前） */
  fwd: number;
  /** 骨盤のひねり（-1〜1。プラスで体の左を向く） */
  twist: number;
}

/** 時刻 time の体重の乗り方。乗せかえの予定を、それぞれのばねでなめらかにつなぐ */
export function restSway(time: number): Sway {
  planSway(time);
  // 時刻 time より前で、いちばん新しい予定
  let lo = 0;
  let hi = SWAY_KEYS.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (SWAY_KEYS[mid].t <= time) lo = mid;
    else hi = mid - 1;
  }
  // 落ち着くまでに 6 秒あれば足りる。それより前の予定は、着いたものとして扱う
  let from = lo;
  while (from > 0 && time - SWAY_KEYS[from].t < 6) from--;
  const out = { side: SWAY_KEYS[from].side, fwd: SWAY_KEYS[from].fwd, twist: SWAY_KEYS[from].twist };
  for (let n = from + 1; n <= Math.min(lo + 1, SWAY_KEYS.length - 1); n++) {
    const k = SWAY_KEYS[n];
    const p = SWAY_KEYS[n - 1];
    const tau = time - k.t;
    out.side += (k.side - p.side) * spring(tau, k.w[0]);
    out.fwd += (k.fwd - p.fwd) * spring(tau - k.lag[0], k.w[1], 0.85);
    out.twist += (k.twist - p.twist) * spring(tau - k.lag[1], k.w[2]);
  }
  // 止まって見えないよう、ごく小さくゆらぐ（前後は、左右より大きく）
  out.side += 0.12 * wander(time, 0.4);
  out.fwd += 0.35 * wander(time, 2.3);
  out.twist += 0.12 * wander(time, 4.1);
  return out;
}

/** 0〜1 を、動き始めと止まる前がゆっくりになるように曲げる */
function smooth(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
}

/** 時間 t のときの値を、[時間, 値] の並びからなめらかにつないで出す */
export function keys(t: number, frames: [number, number][]): number {
  if (t <= frames[0][0]) return frames[0][1];
  for (let i = 1; i < frames.length; i++) {
    const [t1, v1] = frames[i];
    const [t0, v0] = frames[i - 1];
    if (t <= t1) return v0 + (v1 - v0) * smooth((t - t0) / (t1 - t0));
  }
  return frames[frames.length - 1][1];
}

/**
 * 待機の動きの、入りと終わりをなめらかにする重み（0〜1）。ほかの動きが来たら、w で消える。
 * 手を組んだまま前の動きから続くとき（i.clasped）は、入りの分を付けない（前の動きの重みが 1 のまま替わるので、0 から始めると手が 1 コマで飛ぶ）。
 * その場で眺める動き（idle.ts の GAZING）は、w で消えるときも動き出しと止まり際をなめらかにする（上体を倒した形から直線で戻すと、頭が急に動いて急に止まる）
 */
export function idleWeight(m: Motion): number {
  const i = m.idle;
  if (!i) return 0;
  const w = GAZING.includes(i.act) ? smooth(i.w) : i.w;
  return w * smooth(Math.min(i.clasped ? 1 : i.t / 0.45, (i.time - i.t) / 0.45));
}

/** 居眠りでしゃがみこんでいる度合い（0〜1） */
export function dozeSit(t: number): number {
  return smooth((t - DOZE_NOD) / DOZE_SIT);
}

/**
 * 居眠りで、両手をひざの上に置いている度合い（0〜1）。はっと気づくときは、前の居眠りから戻るあいだだけ残す。
 * 手の場所は、体（humanoid.ts の reachDoze）が、ひざの場所から決める
 */
export function dozeHands(m: Motion): number {
  const i = m.idle;
  if (!i) return 0;
  if (i.act === "doze") return dozeSit(i.t) * idleWeight(m);
  if (i.act === "startle" && i.prev?.act === "doze") {
    const fade = 1 - smooth(i.t / i.time / 0.4);
    return dozeSit(i.prev.t) * idleWeight({ ...m, idle: { ...i.prev, w: i.prev.w * fade } });
  }
  return 0;
}

/**
 * 居眠り：こっくりで頭が下がっている度合い（0〜1）。最初の 3 秒でゆっくり下がり、
 * あとは下がったまま、ほんの少しだけ上下にゆれる（はっと戻るのではなく、ゆらゆら）
 */
export function dozeNod(t: number): number {
  const base = smooth(t / 3);
  return base * (0.85 + 0.15 * Math.sin((t / NOD_TIME) * Math.PI * 2 - Math.PI / 2));
}

/** 腕の z（上下）を、右腕なら z、左腕なら -z にして足す */
export function poseArm(
  pose: Pose,
  side: "right" | "left",
  x: number,
  z: number,
  elbow: number,
  fold = 0,
  twist = 0,
  wrist?: [number, number, number],
) {
  const sign = side === "right" ? 1 : -1;
  // wrist は手首を曲げる（x・y・z の順）
  if (wrist) addRotation(pose, `${side}Hand`, wrist[0], sign * wrist[1], sign * wrist[2]);
  // twist は上腕を軸のまわりにひねる
  addRotation(pose, `${side}UpperArm`, x, sign * twist, sign * z);
  // elbow はひじを前へ、fold は上へ（頭のほうへ）曲げる
  addRotation(pose, `${side}LowerArm`, 0, sign * elbow, -sign * fold);
}

/** 腕を、決めた形（shape）へ w（0〜1）だけ近づける */
export function poseArmTo(pose: Pose, side: "right" | "left", shape: ArmShape, w: number) {
  poseArm(pose, side, shape[0] * w, shape[1] * w, shape[2] * w, shape[3] * w, shape[4] * w, [
    shape[5] * w,
    shape[6] * w,
    shape[7] * w,
  ]);
}

/**
 * 手を上げ下げする途中（w が 0 と 1 のあいだ）は、ひじを外へ amount ラジアン張る。手は腰のポーチのすぐ外に下がっているので、
 * まっすぐ前へ出すとポーチを通り抜ける。外を回して、よける。動き始めてすぐに外へ出て、終わりぎわまで外にいる（0.6 乗して、山を前に寄せる）
 */
export function swingOut(pose: Pose, side: "right" | "left", w: number, amount = ARM_AROUND) {
  const u = Math.min(1, Math.max(0, w));
  addRotation(pose, `${side}UpperArm`, 0, 0, (side === "right" ? -1 : 1) * amount * Math.sin(Math.PI * u ** 0.6));
}

export interface IdleResult {
  /** 腰が下がった量・体が浮いた量（メートル） */
  drop: number;
  rise: number;
  /** 体ごと回す向き（ラジアン） */
  yaw: number;
  /** スマホを出している度合い（0〜1） */
  phone: number;
  /** スマホの画面を親指ですべらせている量（0〜0.06。ふえているあいだ、上へすべらせている） */
  swipe: number;
  /** 腰を横へ動かす長さ（メートル。プラスで体の左へ）。足は元の場所に残してある */
  shift: number;
  /** 体の向きを変えても、足を床の元の場所に残す度合い（0〜1）。足を残すのは、体の向きを決める側（plantFeet） */
  plant: number;
  /** 体を前へずらす長さ（メートル。足首を中心に体ごと前後へ傾いた分）。足は元の場所に残してある */
  slide: number;
}

/**
 * 腰の形（メートル）：骨盤の真ん中から脚のつけ根までの横の長さ（half）、足もとの真ん中から骨盤までの前後の長さ（front）、
 * 腰の骨から脚のつけ根までの高さ（down）
 */
export interface Hip {
  half: number;
  front: number;
  down: number;
}

/** 「ちょっと待って」の手（palmWait）を出している度合い（0〜1） */
export function palmAmount(m: Motion): number {
  const i = m.idle;
  if (!i || i.act !== "palmWait") return 0;
  return keys(i.t / i.time, [[0.02, 0], [0.22, 1], [0.8, 1], [0.98, 0]]) * i.w;
}

/**
 * 寝っ転がる（lieDown）の進み（どれも 0〜1）：crouch しゃがむ、sit 床に腰を下ろす、hand 床に手をつく、
 * hips 腰が横に倒れる、body 上体が横に倒れる
 */
export function lieState(m: Motion) {
  const i = m.idle;
  if (!i || i.act !== "lieDown") return { crouch: 0, sit: 0, hand: 0, hips: 0, body: 0 };
  const k = i.t / i.time;
  const at = (frames: [number, number][]) => keys(k, frames) * i.w;
  return {
    crouch: at([[0, 0], [0.12, 1], [0.88, 1], [1, 0]]),
    sit: at([[0.08, 0], [0.18, 1], [0.83, 1], [0.92, 0]]),
    hand: at([[0.12, 0], [0.2, 1], [0.8, 1], [0.87, 0]]),
    hips: at([[0.2, 0], [0.34, 1], [0.75, 1], [0.85, 0]]),
    body: at([[0.25, 0], [0.4, 1], [0.69, 1], [0.8, 0]]),
  };
}

/**
 * 体重を預ける姿勢（指示書 J）の進み（どれも 0〜1）。手や肩が面に着いてから体を預け、戻るときは体を起こしてから離す。
 * right・left：片手ずつ面に着く、body：体を預ける、settle：落ち着く（頬・頭を預ける、腕を組む）、late：少し遅れて落ち着く
 */
export function restState(m: Motion) {
  const i = m.idle;
  const none = { right: 0, left: 0, body: 0, settle: 0, late: 0 };
  if (!i || !["wallLean", "wallDoze", "chinRest", "handsBack", "deskNap"].includes(i.act)) return none;
  const at = (inFrom: number, inTo: number, outFrom: number, outTo: number) =>
    keys(i.t, [[inFrom, 0], [inTo, 1]]) * keys(i.time - i.t, [[outTo, 0], [outFrom, 1]]) * i.w;
  return {
    right: at(0.1, 0.9, 0.9, 0.2),
    left: at(0.5, 1.3, 0.7, 0),
    body: at(1.1, 2.1, 1.7, 0.7),
    settle: at(1.9, 2.9, 2.4, 1.5),
    late: at(2.3, 3.2, 2, 1.2),
  };
}

/**
 * 壁にもたれた居眠り（wallDoze。要望40）：heavy はまぶた、chin は落ちた顎、slip は肩が壁からずり落ちた度合い（起きるときに少し行き過ぎて戻る）、
 * brace は足と肩で支え直している度合い
 */
export function wallDoze(m: Motion) {
  const i = m.idle;
  if (i?.act !== "wallDoze") return { heavy: 0, chin: 0, slip: 0, brace: 0, recall: 0 };
  const at = (...f: [number, number][]) => keys(i.t, f) * i.w;
  return {
    heavy: at([2.6, 0], [4.6, 1], [7.5, 1], [7.56, 0]),
    chin: at([4.2, 0], [5.6, 1], [7.4, 1.15], [7.65, -0.2], [8.2, 0]),
    slip: at([6.1, 0], [6.9, 0.35], [7.5, 1], [7.75, -0.25], [8.3, 0]),
    brace: at([7.5, 0], [7.7, 1], [8.4, 1], [9.4, 0]),
    recall: at([8.5, 0], [8.9, 1], [10, 1], [10.6, 0]),
  };
}

/**
 * 用事の前後に出るしぐさの進み。main は主に動く手（side が 1 なら右）、other は反対の手の度合い。
 * pull は引っぱる・払う・押し込む進み（0〜1）、turn・nod・tilt は頭、lean は上体、step・touch は足
 */
export function gestureState(m: Motion) {
  const i = m.idle;
  if (!i) return null;
  const at = (...f: [number, number][]) => keys(i.t, f) * i.w;
  const end = i.time;
  const s = i.side;
  const g = { main: 0, other: 0, pull: 0, turn: 0, nod: 0, tilt: 0, lean: 0, step: 0, touch: 0, second: 0 };
  const [A, B] = (m.sights ?? [-0.5, 0.5]).map((v) => Math.sign(v) * Math.max(0.35, Math.min(0.65, Math.abs(v))));
  switch (i.act) {
    case "tidy":
      // 目が先に袖口を見つけ、一度だけ引いて直し、手を離してから顔を上げる
      g.other = at([0.35, 0], [0.95, 1], [2.8, 1], [end, 0]);
      g.main = at([0.6, 0], [1.2, 1], [2.1, 1], [2.8, 0]);
      g.pull = at([1.3, 0], [1.65, 1], [1.95, 1], [2.1, 0.8]);
      g.nod = at([0, 0], [0.4, 0.32], [2.6, 0.32], [3.2, 0]);
      g.turn = -s * at([0, 0], [0.4, 0.25], [2.6, 0.25], [3.2, 0]);
      break;
    case "sleeves":
      // 片方ずつ袖を整え、最後に手を作業の位置へ運ぶ
      g.second = i.t > 2.3 ? 1 : 0;
      g.other = at([0.1, 0], [0.5, 1], [end - 0.6, 1], [end, 0]);
      g.main = at([0.3, 0], [0.8, 1], [1.6, 1], [2.0, 0.3], [2.3, 0.6], [2.7, 1], [end - 0.6, 1], [end, 0]);
      g.pull = keys(i.t, [[0.9, 0], [1.4, 1], [2, 0], [2.6, 0], [3.1, 1], [3.5, 0]]);
      g.nod = at([0, 0], [0.3, 0.28], [3.4, 0.28], [4.0, 0.08], [end, 0]);
      break;
    case "hairSweep":
      g.main = at([0.1, 0], [0.75, 1], [1.7, 1], [2.5, 0]);
      g.pull = keys(i.t, [[0.75, 0], [1.4, 1]]);
      g.nod = at([0, 0.14], [0.4, 0.1], [1.4, -0.08], [2.2, 0]);
      g.tilt = -s * at([0.5, 0], [1, 0.07], [1.5, -0.05], [2.2, 0]);
      break;
    case "wristLoosen":
      g.main = at([0.1, 0], [0.7, 1], [3.2, 1], [end, 0]);
      g.other = at([0.3, 0], [1, 0.8], [3, 0.8], [end - 0.2, 0]);
      g.pull = keys(i.t, [[2.2, 0], [2.6, 1], [3, 1], [3.3, 0]]);
      g.touch = keys(i.t, [[0.8, 0], [1, 1], [1.5, 0.8], [2.1, 0]]);
      g.nod = at([0.2, 0], [0.8, 0.22], [2.6, 0.22], [3.4, 0]);
      g.turn = -s * at([0.2, 0], [0.8, 0.2], [2.6, 0.2], [3.4, 0]);
      break;
    case "kneeHug":
      g.step = 0;
      g.second = at([0.3, 0], [1.3, 1], [end - 1.4, 1], [end - 0.4, 0]);
      g.main = at([0.6, 0], [1.5, 1], [end - 2, 1], [end - 1.3, 0]);
      g.other = at([0.9, 0], [1.8, 1], [end - 2.2, 1], [end - 1.5, 0]);
      g.lean = at([0.8, 0], [1.8, 0.22], [end - 2, 0.22], [end - 1.2, 0]);
      g.nod = at([1.6, 0], [2.6, 0.02], [end - 2, 0.02], [end - 1.4, 0]);
      g.tilt = s * at([2, 0], [3, 0.12], [end - 2.4, 0.12], [end - 1.6, 0]);
      break;
    case "heelFix":
      g.second = at([0.5, 0], [1.3, 1], [4.1, 1], [4.9, 0]);
      g.main = at([0.9, 0], [1.6, 1], [3.4, 1], [4, 0]);
      g.other = at([0.7, 0], [1.4, 1], [3.8, 1], [4.4, 0]);
      g.pull = keys(i.t, [[1.8, 0], [2.1, 1], [2.4, 0], [2.6, 1], [2.9, 0]]);
      g.lean = at([0.6, 0], [1.4, 0.42], [3.5, 0.42], [4.4, 0]);
      g.nod = at([0, 0], [0.5, 0.25], [3.4, 0.25], [4.2, 0]);
      break;
    case "compare":
      // A の全体 → B の全体 → 最後に A の気になった一点（首をかしげて、狭く見る）
      g.turn = at([0.1, 0], [0.7, A * 1.1], [1.6, A * 0.9], [2.2, B * 1.1], [3, B * 0.95], [3.5, A * 0.85], [4.7, A * 0.85], [end, 0]);
      g.nod = at([3.4, 0], [3.8, 0.06], [4.7, 0.06], [end, 0]);
      g.tilt = -Math.sign(A) * at([3.5, 0], [4, 0.1], [4.7, 0.1], [end, 0]);
      break;
    case "pointOut":
      // 対象を見る → 指さす → 指したまま、こちらへ短く目配せ → 同じ対象へ顔を戻す
      g.main = at([0.5, 0], [1.1, 1], [3.7, 1], [end - 0.1, 0]);
      g.turn = A * at([0, 0], [0.5, 0.7], [1.6, 0.7], [1.95, 0], [2.6, 0], [3, 0.7], [3.8, 0.7], [end, 0]);
      g.nod = at([1.7, 0], [1.95, 0.05], [2.5, 0.05], [2.8, 0]);
      break;
    case "scoot":
      // 空ける側を確かめる → そちらの縁に手をつく → 腰を少し浮かせて横へ運ぶ → 座り直して手を離す（動かすのは actor）
      g.turn = s * at([0, 0], [0.35, 0.5], [1.2, 0.4], [2, 0]);
      g.nod = at([0, 0], [0.35, 0.12], [1.2, 0.1], [1.8, 0]);
      g.main = at([0.3, 0], [0.8, 1], [1.9, 1], [2.6, 0]);
      g.touch = at([0.8, 0], [1.05, 1], [1.5, 1], [1.8, 0]);
      g.lean = at([0.6, 0], [1, 0.18], [1.5, 0.15], [2.2, 0]);
      g.tilt = -s * 0.05 * at([0.7, 0], [1.1, 1], [1.6, 1], [2, 0]);
      break;
    case "footTest":
      g.nod = at([0, 0], [0.5, 0.3], [2.9, 0.3], [3.6, 0]);
      g.step = at([0.7, 0], [1.3, 1], [2.6, 1], [3.3, 0]);
      g.touch = keys(i.t, [[1.2, 0], [1.4, 1], [1.7, 0], [2, 1], [2.5, 1], [2.8, 0]]);
      g.lean = at([0.6, 0], [1.2, 0.06], [2.6, 0.06], [3.3, 0]);
      break;
    default:
      return null;
  }
  return g;
}

/** 待機の動きを、ポーズに足す */
export function poseIdle(pose: Pose, rig: Rig, m: Motion, armDown: number, hip: Hip = { half: 0, front: 0, down: 0 }): IdleResult {
  const out: IdleResult = { drop: 0, rise: 0, yaw: 0, phone: 0, swipe: 0, shift: 0, plant: 0, slide: 0 };
  // 体重の乗せかえ。side はどちらの足に乗るか（-1〜1。プラスで体の左）、on はその度合い、wide は腰を動かす長さの倍率、
  // loose は乗っていない足のかかとを浮かす度合い、free は自由にゆれる度合い（待機の動きが乗せる足を決めると、そのぶん減る）
  const sway = restSway(m.time);
  const weight = { side: sway.side, on: smooth(m.rest), wide: 1, loose: 1, free: 1 };
  // 腕が下がったままの度合い（0〜1）。待機の動きが腕を使っているあいだは、体重の乗せかえで腕を振らない
  const hang = { left: 1, right: 1 };
  const finish = () => {
    const { side, on, free } = weight;
    const leg = rig.thigh + rig.shin;
    // 上半身・頭・腕は、骨盤から少し遅れてついてくる（同時に動くと、1 枚の板のように見える）
    const late = (dt: number) => side + (restSway(m.time - dt).side - sway.side) * free;
    // 腰（脚のつけ根の真ん中）を横へ動かす。両脚を同じだけ横へ傾けて、足は床の元の場所に残す
    const hipX = SWAY_X * leg * side * on * weight.wide;
    out.drop += shiftWeight(pose, rig, hipX, 0);
    // 骨盤を傾ける：体重を乗せた足の側の腰が上がり、反対の腰が下がる（z をプラスに回すと、体の左の腰が上がる）。
    // 脚は傾けた分を戻して下へ向け、上がった腰の分だけ体を下げて、乗せた足を床につけたままにする。
    // 脚のつけ根は腰の骨より下にあるので、骨盤を傾けると横へもずれる。その分は体を戻す
    const roll = SWAY_ROLL * side * on * weight.wide;
    addRotation(pose, "hips", 0, 0, roll);
    addRotation(pose, "leftUpperLeg", 0, 0, -roll);
    addRotation(pose, "rightUpperLeg", 0, 0, -roll);
    out.shift = hipX - hip.down * Math.sin(roll);
    const lift = hip.half * Math.sin(Math.abs(roll));
    out.drop += lift;
    // 体重が乗っていない足：下がった腰の分だけ、ひざをゆるめる。体重がほとんど移ったら、つま先を床につけたまま、かかとを少し浮かす。
    // 脚が短くなった分は、横へ少し多めに傾けて、足を元の場所に残す
    const off = smooth((Math.abs(side) - 0.35) / 0.5);
    const sole = soleOf(rig);
    const toe = Math.asin(Math.min(1, (SWAY_HEEL * leg * weight.loose * on * off) / (sole.toe + sole.heel)));
    const knee = 2 * lift + sole.toe * Math.sin(toe);
    if (knee > 1e-5) {
      const loose = side > 0 ? "right" : "left";
      moveFoot(pose, rig, loose, 0, knee, toe);
      const more = Math.asin(Math.min(1, Math.max(-1, hipX / (leg - knee)))) - Math.asin(Math.min(1, Math.max(-1, hipX / leg)));
      addRotation(pose, `${loose}UpperLeg`, 0, 0, -more);
      addRotation(pose, `${loose}Foot`, 0, 0, more);
    }
    // 体重を乗せかえている途中は、両ひざが少しやわらかく曲がる（止まると伸びる）
    const speed = Math.abs(restSway(m.time + 0.05).side - restSway(m.time - 0.05).side) * 10 * free * on;
    out.drop += bendLegs(pose, rig, Math.min(0.07, 0.035 * speed), true);
    // 前後：足首を中心に、体ごと少し前・後ろへ傾く（足の裏は床と平行のまま）
    const fwd = SWAY_FWD * sway.fwd * on * free;
    for (const leg of ["left", "right"] as const) {
      addRotation(pose, `${leg}UpperLeg`, fwd, 0, 0);
      addRotation(pose, `${leg}Foot`, -fwd, 0, 0);
    }
    out.slide = leg * Math.sin(fwd);
    out.drop += leg * (1 - Math.cos(fwd));
    // 骨盤のひねり：体重が乗っていない足の側の腰が、少し前へ出る。足は床の元の場所・向きのまま残す（脚の動きを全部足してから）
    const twist = SWAY_TWIST * sway.twist * on * free;
    addRotation(pose, "hips", 0, twist, 0);
    out.drop += plantFeet(pose, rig, hip.half, hip.front, 0, twist);
    // 上半身は、骨盤と逆へ大きめに傾いて、肩の線が骨盤と逆向きになる（体重を乗せた側の肩が下がる）。頭は、ほぼまっすぐに戻す。
    // ひねりも、胸と頭で戻して、顔は前を向いたまま
    const upper = SWAY_ROLL * on * weight.wide;
    const spineLate = late(0.2);
    const chestLate = late(0.35);
    const headLate = late(0.55);
    addRotation(pose, "spine", 0.8 * fwd, 0, -1.3 * upper * spineLate);
    addRotation(pose, "chest", -0.3 * fwd, -0.55 * twist, -0.4 * upper * chestLate);
    addRotation(pose, "head", -0.3 * fwd, -0.35 * twist, 0.85 * upper * headLate);
    // 腕は、重さで真下に下がったまま（上半身といっしょに傾くと、手が腰のポーチに入る）。少し遅れて、振り子のようについてくる。
    // 下ろした手は腰のポーチのすぐ外にあり、息を吐いて肩が下がったときや、腰が横へ動いたときにポーチに入るので、両腕をほんの少し外へ開いておく
    const tilt = upper * (late(0.15) - 1.3 * late(0.45) - 0.4 * late(0.6));
    addRotation(pose, "leftUpperArm", 0, 0, (-tilt + SWAY_ARM * on) * hang.left);
    addRotation(pose, "rightUpperArm", 0, 0, (-tilt - SWAY_ARM * on) * hang.right);
    return out;
  };
  /** 体重を乗せる足を、待機の動きが決める（to：-1 で体の右、1 で左。g：その度合い） */
  const stand = (to: number, g: number) => {
    weight.side = weight.side * (1 - g) + to * g;
    weight.on = Math.max(weight.on, g);
    weight.free *= 1 - g;
  };
  const i = m.idle;
  if (!i) return finish();
  const a = idleWeight(m);
  if (a <= 0) return finish();
  const k = i.t / i.time;
  const s = i.side;
  // 左右どちらの腕・脚を使うか。side が 1 なら右
  const R = s > 0 ? "right" : "left";
  const L = s > 0 ? "left" : "right";
  const arm = (side: "right" | "left", x: number, z: number, elbow: number, fold = 0, twist = 0) =>
    poseArm(pose, side, x, z, elbow, fold, twist);
  const armTo = (side: "right" | "left", shape: ArmShape, w: number) => poseArmTo(pose, side, shape, w);
  /**
   * 腕を、形の並び（path）に沿って w（0〜1）だけ進める。0 は下ろした形、1 は最後の形。
   * 並べた形をなめらかな曲線（Catmull-Rom）でつなぐので、途中の形で止まらない
   */
  const armAlong = (side: "right" | "left", path: readonly ArmShape[], w: number) => {
    const at = (n: number) => (n <= 0 ? ARM_REST : path[Math.min(path.length, n) - 1]);
    const u = Math.min(1, Math.max(0, w)) * path.length;
    const n = Math.min(path.length - 1, Math.floor(u));
    const f = u - n;
    const [p0, p1, p2, p3] = [at(n - 1), at(n), at(n + 1), at(n + 2)];
    const shape = p1.map((b, j) => {
      const [a, c, d] = [p0[j], p2[j], p3[j]];
      return 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f * f * f);
    });
    armTo(side, shape as unknown as ArmShape, 1);
  };
  /**
   * 手を上げ下げするときに呼ぶ。w は腕を動かしている度合い（0 で下ろしたまま、1 で動かし終わった形）。
   * 途中はひじを外へ張って回す（swingOut）。腕を使っているあいだは、体重の乗せかえで腕を振らない
   */
  const around = (side: "right" | "left", w: number, amount = ARM_AROUND) => {
    swingOut(pose, side, w, amount);
    hang[side] = Math.min(hang[side], 1 - Math.min(1, Math.max(0, w)));
  };
  /** 腕を下ろした形から、腕を真下に向ける z の量 */
  const plumb = Math.PI / 2 - armDown;
  /** 腕の形を、真下に下ろした形からの角度（上の CROSS などの並び）で作る */
  const shapeOf = (p: { fwd: number; in: number; elbow: number; twist?: number }): ArmShape =>
    [-p.fwd, plumb + p.in, p.elbow, 0, p.twist ?? 0, 0, 0, 0];
  /** 2 つの腕の形のあいだ（u が 0 で p、1 で q） */
  const mixArm = (p: ArmShape, q: ArmShape, u: number): ArmShape =>
    p.map((v, j) => v + (q[j] - v) * u) as unknown as ArmShape;
  /** ふだんの呼吸のゆれ（humanoid.ts の pose が足している分）を、w だけ止める。息を止める・吐ききる間を静かに見せる */
  const holdBreath = (w: number) => {
    if (w <= 0) return;
    const b = Math.sin(m.time * 2);
    addRotation(pose, "spine", -b * 0.02 * w, 0, 0);
    addRotation(pose, "chest", b * 0.025 * w, 0, 0);
    addRotation(pose, "rightShoulder", 0, 0, b * 0.03 * w);
    addRotation(pose, "leftShoulder", 0, 0, -b * 0.03 * w);
  };
  /** 肩を上げる（プラス）・落とす（マイナス）。右肩は z をマイナスに回すと上がる */
  const shrug = (v: number) => {
    addRotation(pose, "rightShoulder", 0, 0, -v);
    addRotation(pose, "leftShoulder", 0, 0, v);
  };
  /** 指を軽くにぎる（力を抜いた手） */
  const relaxFingers = (side: "right" | "left", w: number) => {
    const sign = side === "left" ? 1 : -1;
    FINGER_CHAINS.forEach((chain, finger) => {
      chain.forEach((name, joint) => {
        const bend = finger === 0 ? [0.2, 0.4, 0.3][joint] : [0.45, 0.6, 0.4][joint];
        addRotation(pose, `${side}${name}`, 0, 0, -sign * bend * w);
      });
    });
  };
  /** しぐさの決めの形で、体重の乗せかえの自由なゆれを止める（静止中に絶えず揺らさない） */
  const settle = (g: number) => {
    weight.free *= 1 - Math.min(1, Math.max(0, g));
  };
  /** 胸の骨がないモデル（NEMU.）では、胸に足す回転を背骨に足す（そのままだと、胸の分が消える） */
  const upper = rig.bones.chest ? ("chest" as const) : ("spine" as const);
  /** 近くのカーソルを見ているあいだ（m.look.weight）は、そのぶん首を任せる */
  const headFree = 1 - (m.look ? (m.look.weight ?? 1) : 0);
  /**
   * 両手を腰のうしろで組む（BEHIND）。組むときは下の手（左）が先に着き、ほどくときは上の手（右）が先に離れる。
   * 前の動きから組んだまま始まるとき（i.clasped）は、最初から組んでいる。動きの最後の CLASP_OUT 秒でほどいて下ろす。
   * ほかの動きが来たら、w で下ろす（idle.ts の GAZING_FADE_OUT）
   */
  const clasp = () => {
    const fade = smooth(i.w);
    const end = i.time - CLASP_OUT;
    const into = BEHIND.in - BEHIND.lag;
    const out = CLASP_OUT - BEHIND.lag - 0.05;
    const under = Math.min(i.clasped ? 1 : smooth(i.t / into), 1 - smooth((i.t - end - BEHIND.lag) / out)) * fade;
    const over = Math.min(i.clasped ? 1 : smooth((i.t - BEHIND.lag) / into), 1 - smooth((i.t - end) / out)) * fade;
    armAlong("left", BEHIND.under, under);
    armAlong("right", BEHIND.over, over);
    around("left", under / 0.5, 0);
    around("right", over / 0.5, 0);
    relaxFingers("left", BEHIND.curl * under);
    relaxFingers("right", BEHIND.curl * over);
  };

  switch (i.act) {
    case "look": {
      // 片側を見る → 反対側を見る → 正面に戻る。頭だけでなく、腰・背骨・胸をひねって上半身ごと向け、
      // 見る側へ少し体重を乗せる。最初に見る側では、片手をおでこにかざして遠くを見る。
      // アプリがカーソルを見せているあいだ（m.look）は、その度合い（weight）だけ首を向けない（体は向けたまま）
      const turn = keys(k, [
        [0.05, 0],
        [0.18, 1],
        [0.38, 1],
        [0.52, -0.85],
        [0.78, -0.85],
        [0.92, 0],
      ]) * s * a;
      // 首は、体が反対側へ向き直るときに少しだけ遅れてついていく（前に見ていた側に少し残る）
      const headTurn = keys(k, [
        [0.05, 0],
        [0.18, 1],
        [0.48, 1],
        [0.62, -0.85],
        [0.78, -0.85],
        [0.92, 0],
      ]) * s * a;
      // 近くのカーソルを見ているあいだ（m.look.weight）は、そのぶん首を任せる
      const free = 1 - (m.look ? (m.look.weight ?? 1) : 0);
      if (free > 0) addRotation(pose, "head", -0.08 * Math.abs(headTurn) * free, 0.4 * headTurn * free, 0);
      addRotation(pose, "hips", 0, 0.12 * turn, 0);
      addRotation(pose, "spine", 0, 0.22 * turn, -0.05 * turn);
      addRotation(pose, "chest", 0, 0.15 * turn, 0);
      out.yaw = 0.3 * turn;
      // 上半身をひねっても、足は床につけたまま（床の上で回さない）
      out.plant = a;
      // 体をひねると、肩が前後に動く。腕は重さで遅れてついてくる：前へ出る肩の腕は、後ろへ引かれる。
      // 後ろへ引く肩の腕は、手が腰の横に残る分だけ前へ振れる（それより前へ振ると、手が腰のポーチに入る）
      const swing = (side: "right" | "left", w: number) => {
        const front = (side === "right" ? 1 : -1) * turn; // この腕の肩が前へ出ている度合い
        const x = (front > 0 ? 0.25 : 0.1) * front;
        // 外へも少し開く。向きを変える途中（turn が 0 を通るとき）も、手が腰のポーチに触れない分だけ開いたままにする
        const open = 0.03 * a + 0.06 * Math.abs(turn);
        addRotation(pose, `${side}UpperArm`, x * w, 0, (side === "right" ? -1 : 1) * open * w);
      };
      // 見る側の足に体重を乗せる（プラスの turn で、体の左を見る）
      stand(Math.sign(turn), Math.abs(turn));
      // 最初に見る側：その側の手をおでこにかざす
      const shade = keys(k, [
        [0.1, 0],
        [0.2, 1],
        [0.36, 1],
        [0.48, 0],
      ]) * a;
      swing(L, 1 - shade);
      swing(R, 1);
      // 見る側の腕を使う（反対の腕だと、カメラから見て大きなそでが顔を隠す）。手のひらを、目の上のおでこの少し前で止める
      armTo(L, SHADE_ARM, shade);
      around(L, shade);
      break;
    }
    case "shift": {
      // 片足に、いつもより大きく体重を乗せる。腰が乗せた足のほうへ出て骨盤が傾き、反対のひざがゆるむ。
      // 乗るときは少し行きすぎてから落ち着き、乗っているあいだも小さく乗り直す。前後とひねりの自由なゆれは止めない
      const g =
        Math.max(0, spring(i.t - 0.1, 3.4) - spring(i.t - (i.time - 1.3), 3.6) + 0.12 * Math.sin(i.t * 2.3) * keys(k, [
          [0.3, 0],
          [0.4, 1],
          [0.6, 1],
          [0.7, 0],
        ])) * a;
      weight.side = weight.side * (1 - Math.min(1, g)) + s * g;
      weight.on = Math.max(weight.on, Math.min(1, g));
      weight.wide = 1 + 0.5 * g;
      weight.loose = 1 + 1.2 * g;
      // 骨盤も、乗せた足と反対の腰を前へ出す向きへひねる
      sway.twist = sway.twist * (1 - Math.min(1, g)) + 0.8 * s * g;
      break;
    }
    case "yawn": {
      // 人のあくび（参考：Wikipedia「Yawn」、Frontiers in Evolutionary Neuroscience 2011）：
      // ゆっくり息を吸いながら口が開いていく → いちばん開いたところで少し止まり、肩・胸・首がのびて目を閉じる → 速く息を吐いて力が抜ける。
      // 手で口をおさえるときは、ひじを下に向けて体の近くに置いたまま、前腕だけを立てて手を口へ持っていく
      const inhale = keys(k, [
        [0, 0],
        [0.45, 1],
        [0.66, 1],
        [0.8, 0],
      ]) * a;
      const hand = keys(k, [
        [0.12, 0],
        [0.32, 1],
        [0.72, 1],
        [0.9, 0],
      ]) * a;
      const tremble = Math.sin(i.t * 14) * 0.015 * keys(k, [
        [0.45, 0],
        [0.5, 1],
        [0.62, 1],
        [0.66, 0],
      ]) * a;
      // 口をおさえる手：ひじを肩より下に置いたまま前腕を立て、手首を曲げて、指を口の前にななめにかぶせる
      armTo(R, YAWN_ARM, hand);
      around(R, hand);
      // 息を吸うと、肩が上がり、胸が張って、頭が少し後ろへ倒れる
      addRotation(pose, "rightShoulder", 0, 0, -0.12 * inhale);
      addRotation(pose, "leftShoulder", 0, 0, 0.12 * inhale);
      addRotation(pose, "chest", -0.08 * inhale, 0, 0);
      addRotation(pose, "spine", -0.05 * inhale, 0, 0);
      addRotation(pose, "head", -0.3 * inhale + tremble, 0, 0.06 * s * inhale);
      // 反対の腕は、いちばん開いたところで、こぶしを下へぐっと伸ばす（あくびといっしょに出るのび）
      arm(L, 0.12 * inhale, 0, 0);
      break;
    }
    case "stretch": {
      // 両手を上げて背伸び。いちばん伸びたところで、つま先立ちになって左右に少しゆれる
      const g = keys(k, [
        [0, 0],
        [0.3, 1],
        [0.75, 1],
        [1, 0],
      ]) * a;
      // 腕は前から上へ振り上げる（横から上げると、コートの袖が大きく広がる）。
      // 上げた腕は Y の字に開く（まっすぐ上に上げると、袖がフードの耳と髪に入る）
      for (const side of ["right", "left"] as const) {
        arm(side, -2.8 * g, (Math.PI / 2 - STRETCH_OPEN - armDown) * g, 0.1 * g);
        around(side, g);
      }
      const top = keys(k, [
        [0.3, 0],
        [0.42, 1],
        [0.68, 1],
        [0.78, 0],
      ]) * a;
      addRotation(pose, "spine", -0.12 * g, 0, Math.sin(i.t * 2.6) * 0.08 * top);
      addRotation(pose, "head", -0.18 * g, 0, 0);
      // つま先の先は床につけたまま、かかとを上げた分だけ体が浮く
      out.rise += tiptoe(pose, rig, 0.35 * top);
      // 両足でつま先立ちになるので、体重は真ん中に戻す
      weight.on *= 1 - g;
      break;
    }
    case "neck": {
      // 首をぐるっと回す（目は半分閉じる）
      const phase = keys(k, [
        [0.1, 0],
        [0.9, Math.PI * 2],
      ]) * s;
      addRotation(pose, "head", 0.22 * Math.sin(phase) * a + 0.05 * a, 0, 0.22 * Math.sin(phase + Math.PI / 2) * a * Math.min(1, Math.abs(phase)));
      break;
    }
    case "toeTap": {
      // 手を腰のうしろで組んで、片方のつま先でトントン（待ちくたびれた）
      const tap = Math.abs(Math.sin(i.t * Math.PI * 2.2));
      const g = keys(k, [
        [0, 0],
        [0.24, 1],
        [0.8, 1],
        [1, 0],
      ]) * a;
      // 手は、体の横から外を回って、腰のうしろへ行く（まっすぐ動かすと、手が腰のポーチと体を通り抜ける）
      for (const side of ["right", "left"] as const) {
        armAlong(side, TAP_PATH, g);
        around(side, g / 0.5, 0);
      }
      // トントンする足には体重を乗せない（反対の足で立つ）。その足は少し前に出し、かかとを床につけたまま、つま先だけ上げ下げする。
      // 先にかかとを床に下ろしてから、トントンを始める（かかとを浮かす動きと重なると、足が床から浮く）
      const go = smooth((a - 0.35) / 0.65);
      stand(s, a);
      weight.loose *= 1 - smooth(a / 0.35);
      liftToe(pose, rig, R, TAP_FORWARD * (rig.thigh + rig.shin) * go, TAP_LIFT * tap * go);
      addRotation(pose, "spine", 0, 0, Math.sin(i.t * 1.6) * 0.04 * a);
      addRotation(pose, "head", 0.05 * a, 0, -Math.sin(i.t * 1.6) * 0.05 * a);
      break;
    }
    case "scratch": {
      // 片手を頭へ持っていき、ぽりぽりかく
      const g = keys(k, [
        [0, 0],
        [0.25, 1],
        [0.8, 1],
        [1, 0],
      ]) * a;
      const rub = Math.sin(i.t * 16) * 0.13 * keys(k, [
        [0.25, 0],
        [0.32, 1],
        [0.75, 1],
        [0.8, 0],
      ]) * a;
      // ひじを横に張って、指先を頭の横の上のほうに当てる。
      // かくときは、前腕を前後に小さく振る（指先が頭の表面に沿って動く）
      armTo(R, SCRATCH_ARM, g);
      arm(R, 0, 0, rub * g);
      around(R, g);
      addRotation(pose, "head", 0.06 * g, 0, -0.12 * s * g);
      break;
    }
    case "findLine":
    case "phone": {
      // スマホを両手で持って、のぞきこむ。親指でときどきスクロール
      const g = keys(k, [
        [0, 0],
        [0.08, 1],
        [0.94, 1],
        [1, 0],
      ]) * a;
      const swipe = Math.max(0, Math.sin(i.t * 7)) * (Math.sin(i.t * 0.9) > 0.3 ? 1 : 0) * 0.06 * g * (i.act === "findLine" ? 0 : 1);
      // ひじを曲げて、両手を胸の前でそろえる（スマホの下半分を、左右から持つ）。
      // 腕が短いので、ひじを体の横につけたまま前腕を立てる
      for (const side of ["right", "left"] as const) {
        armTo(side, PHONE_ARM, g);
        around(side, g);
        const sign = side === "left" ? 1 : -1;
        addRotation(pose, `${side}ThumbMetacarpal`, 0, sign * PHONE_THUMB * g, 0);
        for (const chain of FINGER_CHAINS.slice(1)) {
          chain.forEach((name, j) => addRotation(pose, `${side}${name}`, 0, 0, -sign * PHONE_FINGERS[j] * g));
        }
      }
      arm("right", 0, 0, swipe * g);
      addRotation(pose, "head", 0.42 * g, 0, 0.06 * g);
      if (i.act === "findLine") {
        // 読んでいた行の少し上へ目を戻し、左右に一行だけ探してから、続きへ下りる
        const up = keys(k, [[0.16, 0], [0.28, 1], [0.5, 0.7], [0.66, 0]]) * a;
        const along = keys(k, [[0.28, 0], [0.4, -1], [0.54, 1], [0.64, 0]]) * a;
        addRotation(pose, "head", -0.22 * up, 0.15 * along, 0);
      }
      addRotation(pose, "spine", 0.06 * g, 0, 0);
      out.phone = g;
      out.swipe = swipe;
      break;
    }
    case "doze": {
      // こっくりこっくり → しゃがみこんで、ひざに手を置き、背中を丸めて寝る
      // 腰かけているときは、頭がゆっくり一度落ちて、そのまま背中を丸めて寝る（しゃがまない。脚は sit-pose.ts が決める）。
      // 頭を周期的に上下させない。倒れかけてはっと起きるのは、別の動き（nodOff）で一度だけ見せる
      const seated = m.sit?.k ?? 0;
      const sit = dozeSit(i.t) * a;
      const nod = (dozeNod(i.t) * (1 - seated) + smooth(i.t / 4) * seated) * (1 - dozeSit(i.t)) * a;
      // 頭が落ちるのといっしょに、上半身も前と横へ少し傾く
      // 足は床につけたまま（腰は傾けない）。傾く向きは変えず、下がった頭が少しだけ上下にゆれる
      addRotation(pose, "head", 0.4 * nod, 0, 0.06 * s * nod);
      addRotation(pose, "spine", 0.14 * nod, 0, 0.07 * s * nod);
      addRotation(pose, "chest", 0.08 * nod, 0, 0.04 * s * nod);
      // 傾く側の腕は、重さで真下に下がったまま（上半身といっしょに傾くと、手が腰のポーチに入る）。両腕とも、ほんの少し外へ開く
      for (const side of ["right", "left"] as const) {
        const sign = side === "right" ? 1 : -1;
        const plumb = sign * s > 0 ? DOZE_LEAN_ARM : 0;
        addRotation(pose, `${side}UpperArm`, -0.06 * nod, 0, -(plumb * s + DOZE_OPEN_ARM * sign) * nod);
      }
      // ひざを曲げても、足の裏は床につけたまま（つま先が床に沈まない）
      out.drop += bendLegs(pose, rig, 0.08 * a * (1 - sit) + 0.95 * sit, true);
      // ひざを曲げているあいだは、かかとを浮かさない（両足とも、足の裏を床につけておく）。しゃがんだら、体重は真ん中に戻す
      weight.loose *= 1 - a;
      weight.on *= 1 - sit;
      // 両手は、ひざの上に置く（体が、ひざの場所から腕の角度を決める：dozeHands）。体重の乗せかえで腕を振らない
      hang.left *= 1 - sit;
      hang.right *= 1 - sit;
      // 寝息
      const breath = Math.sin(i.t * 1.4) * 0.03 * sit;
      // 背中を丸めて、ひざの上にかぶさる（腕が短いので、こうしないと手がひざに届かない）
      addRotation(pose, "head", 0.05 * sit, 0, 0.1 * s * sit); // 寝顔が見えるよう、頭は背中ほど倒さない
      addRotation(pose, "spine", 0.3 * sit + breath, 0, 0);
      addRotation(pose, "chest", 0.2 * sit, 0, 0);
      break;
    }
    case "swing":
    case "sitSwingBack":
      // 足ぶらぶら・後ろに手をついてぶらぶらは、腰かけた脚と上半身で見せる（sit-pose.ts）
      break;
    case "wander":
      // 全身を、撮った動きに置きかえる（wander-pose.ts。humanoid.ts で、ここで作った形のあとに重ねる）
      break;
    case "reachFront": {
      // 正面へ腕を伸ばす（I1）：頭が先に手もとを見る → 胸の前で両手を合わせる → ひじを前へ送って押し出し、
      // 背中が丸まって肩が前へ出たところで一息止まる（呼吸も止める）→ ひじをゆるめて手をほどき、下ろす
      const look = keys(k, [[0.02, 0], [0.16, 1], [0.34, 1], [0.46, 0]]) * a;
      const clasp = keys(k, [[0.06, 0], [0.3, 1], [0.8, 1], [0.97, 0]]) * a;
      const push = keys(k, [[0.32, 0], [0.5, 1], [0.66, 1], [0.8, 0]]);
      const reach = shapeOf(REACH);
      for (const side of ["right", "left"] as const) {
        armTo(side, mixArm(CLASP_ARM, reach, push), clasp);
        around(side, clasp);
      }
      const p = push * a;
      addRotation(pose, "chest", 0.06 * p, 0, 0);
      addRotation(pose, "spine", 0.02 * p, 0, 0);
      shrug(0.04 * p);
      addRotation(pose, "head", 0.1 * look - 0.03 * p, 0, 0);
      holdBreath(keys(k, [[0.46, 0], [0.52, 1], [0.64, 1], [0.7, 0]]) * a);
      settle(clasp);
      break;
    }
    case "tidy":
    case "sleeves":
    case "hairSweep":
    case "wristLoosen":
    case "kneeHug":
    case "heelFix":
    case "compare":
    case "pointOut":
    case "scoot":
    case "footTest": {
      const g = gestureState(m)!;
      addRotation(pose, "spine", g.lean, 0, 0);
      addRotation(pose, "chest", g.lean * 0.4, 0, 0);
      addRotation(pose, "head", g.nod, g.turn, g.tilt);
      out.yaw += 0;
      if (g.step > 0) {
        // 足場を確かめる：腰は支える足に残し、もう片方の足を前へ出して、つま先で軽く触れる
        moveFoot(pose, rig, R, 0.14 * g.step, 0.05 * g.step * (1 - g.touch), 0.35 * g.step);
        out.drop += 0.012 * g.step;
        stand(s > 0 ? 1 : -1, g.step);
        weight.loose *= 1 - g.step;
      }
      settle(Math.max(g.main, g.other));
      break;
    }
    case "chinRest": {
      // 座って両手で顔を支える（J2）：前へ倒れてひじをひざへ → 最後に頬を手のひらへ下ろす（手は humanoid.ts の reachRest）
      const r = restState(m);
      addRotation(pose, "spine", 0.7 * r.body, 0, 0);
      addRotation(pose, "chest", 0.26 * r.body, 0, 0);
      addRotation(pose, "head", (-0.8 + 0.12 * r.settle) * r.body, 0, 0.1 * s * r.settle);
      break;
    }
    case "handsBack": {
      // 後ろの手で支える（J3）：片手ずつ後ろへつき、手が着いてから胴を倒し、顔を上げてゆっくり見回す
      const r = restState(m);
      addRotation(pose, "hips", 0, 0, 0);
      addRotation(pose, "spine", -0.24 * r.body, 0, 0);
      addRotation(pose, "chest", -0.12 * r.body, 0, 0);
      const look = keys(k, [[0.42, 0], [0.52, 1], [0.6, 1], [0.72, -0.8], [0.78, -0.8], [0.84, 0]]) * a;
      addRotation(pose, "head", -0.02 * r.body, 0.4 * s * look, 0);
      break;
    }
    case "deskNap": {
      // 机にうつぶせになる（J4）：前腕を机へ → ひじを曲げながら頭を腕へ預ける。起きるときは頭・上体・腕の順
      const r = restState(m);
      const breath = Math.sin(i.t * 1.3) * 0.02 * r.settle;
      addRotation(pose, "spine", 0.5 * r.body + 0.16 * r.settle + breath, 0, 0);
      addRotation(pose, "chest", 0.26 * r.body + 0.1 * r.settle, 0, 0);
      addRotation(pose, "head", 0.06 * r.body + 0.25 * r.settle, 0.3 * s * r.settle, 0.16 * s * r.settle);
      break;
    }
    case "wallDoze": {
      const r = restState(m);
      const d = wallDoze(m);
      const wallSide = m.wall?.side ?? 1;
      armTo(R, shapeOf(CROSS.under), r.settle * (1 - d.brace));
      armTo(L, shapeOf(CROSS.over), r.late * (1 - d.brace));
      around(R, r.settle * (1 - d.brace));
      around(L, r.late * (1 - d.brace));
      addRotation(pose, "head", 0.5 * d.chin, 0.25 * -wallSide * d.recall, -0.12 * wallSide * d.chin);
      addRotation(pose, "spine", 0.2 * d.slip, 0, -0.04 * wallSide * d.slip);
      addRotation(pose, "chest", 0.08 * d.chin, 0, 0);
      break;
    }
    case "wallLean": {
      // 壁に寄りかかる（J1）：体を倒すのは humanoid.ts（肩が画面の端に触れる角度）。触れてから腕を軽く組み、部屋のほうを見る
      const r = restState(m);
      const arms = r.settle;
      armTo(R, shapeOf(CROSS.under), arms);
      around(R, arms);
      armTo(L, shapeOf(CROSS.over), r.late);
      around(L, r.late);
      relaxFingers(R, arms);
      relaxFingers(L, r.late);
      const side = m.wall?.side ?? 1;
      const look = keys(k, [[0.4, 0], [0.48, 1], [0.64, 1], [0.72, 0]]) * a;
      addRotation(pose, "head", 0.05 * r.body, -side * (0.12 * r.body + 0.28 * look), side * 0.07 * r.body);
      settle(1);
      break;
    }
    case "claspBehind": {
      // 手を腰のうしろで組んで片足に体重を預け、横をちらっと見て、反対側も短く見て、正面へ戻る（CLASP）
      clasp();
      const t = i.t;
      const far = -CLASP.far / CLASP.side;
      const side = keys(t, [[CLASP.look, 0], [CLASP.hold, 1], [CLASP.other, 1], [CLASP.other + 0.7, far], [CLASP.back, far], [CLASP.done, 0]]) * s * a;
      const up = keys(t, [[CLASP.look + 0.2, 0], [CLASP.hold + 0.1, 1], [CLASP.other, 1], [CLASP.other + 0.6, 0.4], [CLASP.back, 0.4], [CLASP.done, 0]]) * a;
      // 見ているあいだ、視線がゆっくり動く
      const drift = Math.sin((2 * Math.PI * (t - CLASP.hold)) / CLASP.driftTime) * keys(t, [[CLASP.hold, 0], [CLASP.hold + 0.6, 1], [CLASP.other - 0.5, 1], [CLASP.other, 0]]) * s * a;
      // 体は頭より小さく、少し遅れて向く
      const body = keys(t, [[CLASP.look + 0.25, 0], [CLASP.hold + 0.4, 1], [CLASP.other + 0.2, 1], [CLASP.other + 1, 0.5 * far], [CLASP.back + 0.1, 0.5 * far], [CLASP.done + 0.2, 0]]) * s * a;
      // 手を組んでいるあいだは、胸を少し張って、片足に体重を預ける。手を下ろし始める前に戻す（次の動きへ、手を組んだままつなげるように）
      const on = keys(t, [[0.4, 0], [1.5, 1], [CLASP.back, 1], [i.time - CLASP_OUT - 0.1, 0]]) * a;
      addRotation(pose, "spine", -0.03 * on, 0.25 * CLASP.side * body, 0);
      addRotation(pose, "head", -CLASP.up * up * headFree, (CLASP.side * side + CLASP.drift * drift) * headFree, 0.08 * CLASP.side * side * headFree);
      stand(s, 0.55 * on);
      break;
    }
    case "gazeUp": {
      // 腕を下ろしたまま、上をゆっくり見上げて眺める（GAZE_UP）。見上げる → 視線が横から正面へ流れる → 反対側をちらっと見る → 下ろす
      const t = i.t;
      const up = keys(t, [[0.4, 0], [1.5, 1], [7.2, 1], [7.9, 0.7], [8.5, 0.7], [9.5, 0]]) * a;
      const far = -GAZE_UP.far / GAZE_UP.side;
      const side = keys(t, [[0.4, 0], [1.5, 1], [5.4, 0.15], [7, 0.2], [7.9, far], [8.5, far], [9.5, 0]]) * s * a;
      // 見上げているあいだ、頭がゆっくり小さくゆれる（止まった絵にしない）
      const float = 0.03 * Math.sin((2 * Math.PI * t) / 4.3) * up;
      // 見上げる分だけ、背中を少し反らせる。体は頭より小さく向く
      addRotation(pose, "spine", -0.12 * GAZE_UP.up * up, 0.2 * GAZE_UP.side * side, 0);
      addRotation(pose, "head", (-GAZE_UP.up * up + float) * headFree, GAZE_UP.side * side * headFree, 0.2 * GAZE_UP.side * side * headFree);
      stand(s, 0.45 * keys(t, [[0.2, 0], [1.4, 1], [8.2, 1], [9.4, 0]]) * a);
      break;
    }
    case "peekDown": {
      // 手を後ろで組んだまま、上体を前へ倒して足もとをのぞきこむ（PEEK）。手を組み終わるころに倒し始め、起き上がってから手を下ろす
      clasp();
      const t = i.t;
      // 倒すのは入りが速く、起きるのはゆっくり
      const lean = keys(t, [[PEEK.start, 0], [PEEK.peak, 1], [PEEK.hold, 1], [PEEK.back, 0]]) * a;
      addRotation(pose, "spine", PEEK.bend * lean, 0, 0);
      // 頭は上体より少し遅れて下を向き、のぞいているあいだに少しだけ横を見る
      const look = keys(t, [[PEEK.start + 0.15, 0], [PEEK.peak + 0.1, 1], [PEEK.hold + 0.1, 1], [PEEK.back, 0]]) * a;
      const glance = keys(t, [[PEEK.peak - 0.1, 0], [PEEK.peak + 0.4, 1], [PEEK.hold + 0.1, 1], [PEEK.hold + 0.8, 0]]) * a;
      addRotation(pose, "head", PEEK.head * look * headFree, PEEK.glance * s * glance * headFree, 0);
      out.drop += bendLegs(pose, rig, PEEK.knee * lean, true);
      settle(lean);
      break;
    }
    case "lookUpHigh": {
      // 手を後ろで組み、上半身を片側へ向けて、高いところを見上げる（LOOK_HIGH）。向く → 見上げる → 少し見回す → 下ろす → 戻る。
      // 体と頭は、手を下ろし始める前（9.4 秒）に元へ戻る
      clasp();
      const t = i.t;
      const turn = keys(t, [[0.5, 0], [2.2, 1], [7.9, 1], [9.4, 0]]) * s * a;
      // 頭は体が向き終わる少し前から上げはじめる。下ろすのは 0.9 秒
      const up = keys(t, [[1.9, 0], [2.5, 1], [7.5, 1], [8.4, 0]]) * a;
      // 見上げているあいだ、視線を左右へゆっくり動かす
      const drift = Math.sin((2 * Math.PI * (t - 2.5)) / LOOK_HIGH.driftTime) * keys(t, [[2.5, 0], [3.3, 1], [6.6, 1], [7.4, 0]]) * a;
      addRotation(pose, "hips", 0, 0.25 * LOOK_HIGH.turn * turn, 0);
      addRotation(pose, "spine", -0.5 * LOOK_HIGH.arch * up, 0.45 * LOOK_HIGH.turn * turn, 0);
      addRotation(pose, upper, -LOOK_HIGH.arch * up, 0.3 * LOOK_HIGH.turn * turn, 0);
      addRotation(pose, "head", -LOOK_HIGH.up * up * headFree, (0.35 * turn + LOOK_HIGH.drift * drift) * headFree, 0.04 * s * up * headFree);
      out.yaw = 0.3 * LOOK_HIGH.turn * turn;
      out.plant = a;
      stand(s, 0.6 * Math.abs(turn));
      break;
    }
    case "crossLookUp": {
      // 腕を組んで、上半身を斜めへ向け、首をかしげて上を見たまま考える（CROSS_LOOK）。先に右腕を胸の前へ置き、その上へ左腕を重ねる。
      // 解くときは、頭と体を戻してから、上の腕、下の腕の順に下ろす
      const t = i.t;
      const first = keys(t, [[0.2, 0], [1.3, 1], [8.5, 1], [9.6, 0]]) * a;
      const second = keys(t, [[0.7, 0], [1.8, 1], [8, 1], [9.1, 0]]) * a;
      armAlong("right", CROSS_PATH.under, first);
      around("right", first / 0.5, 0);
      armAlong("left", CROSS_PATH.over, second);
      around("left", second / 0.5, 0);
      relaxFingers("right", 0.25 * first);
      relaxFingers("left", 0.5 * second);
      shrug(-0.03 * Math.min(first, second));
      const turn = keys(t, [[1.5, 0], [2.6, 1], [7.2, 1], [8.3, 0]]) * s * a;
      const up = keys(t, [[2, 0], [2.9, 1], [7, 1], [7.9, 0]]) * a;
      // 止まっているあいだも、首が小さくゆれる（撮影では 0.3 秒ずつ、1〜2° 動く）
      const wobble = 0.03 * Math.sin(t * 2.1) * Math.sin(t * 0.7) * up;
      addRotation(pose, "spine", 0, 0.45 * CROSS_LOOK.turn * turn, 0);
      addRotation(pose, upper, 0, 0.35 * CROSS_LOOK.turn * turn, 0);
      addRotation(pose, "head", (-CROSS_LOOK.up * up + wobble) * headFree, CROSS_LOOK.side * turn * headFree, CROSS_LOOK.roll * s * up * headFree);
      out.yaw = 0.2 * CROSS_LOOK.turn * turn;
      out.plant = a;
      stand(-s, 0.5 * first);
      settle(second);
      break;
    }
    case "armsCrossed": {
      // 前で腕を組む（I2）：頭が少しかしげる → 片腕を先に胸の前へ置き、その上へもう片方を重ねる →
      // ひじが落ち着いたところで肩が少し下がって静止 → 解くときは上の腕から離す
      const tilt = keys(k, [[0, 0], [0.14, 1], [0.82, 1], [0.96, 0]]) * a;
      const first = keys(k, [[0.04, 0], [0.22, 1], [0.84, 1], [0.97, 0]]) * a;
      const second = keys(k, [[0.15, 0], [0.33, 1], [0.7, 1], [0.86, 0]]) * a;
      armTo(R, shapeOf(CROSS.under), first);
      around(R, first);
      armTo(L, shapeOf(CROSS.over), second);
      around(L, second);
      relaxFingers(R, first);
      relaxFingers(L, second);
      // 組み終わると、肩の力が抜けて少し下がる
      shrug(-0.03 * Math.min(first, second));
      addRotation(pose, "head", -0.02 * tilt, 0, 0.05 * s * tilt);
      // 片足に体重を預けて、組んだまま立つ
      stand(-s, 0.5 * first);
      settle(second);
      break;
    }
    case "handsLow": {
      // 腕を下へ伸ばして手を合わせる（I3）：肩が先に落ちる → 腕は前へ出てから内へ寄り、骨盤の前の低いところで両手がそっと触れる →
      // 縦長の輪郭で静止 → 戻る。頭は手を迎えて少し下を見てから、正面へ戻る
      const drop = keys(k, [[0.02, 0], [0.2, 1], [0.84, 1], [0.98, 0]]) * a;
      const fwd = keys(k, [[0.04, 0], [0.26, 1], [0.8, 1], [0.96, 0]]) * a;
      const inward = keys(k, [[0.12, 0], [0.32, 1], [0.72, 1], [0.9, 0]]) * a;
      for (const side of ["right", "left"] as const) {
        arm(side, -LOW.fwd * fwd, (plumb + LOW.in) * inward, LOW.elbow * fwd);
        around(side, fwd, 0);
      }
      shrug(-0.07 * drop);
      const glance = keys(k, [[0.08, 0], [0.26, 1], [0.42, 0.3], [0.8, 0.3], [0.92, 0]]) * a;
      addRotation(pose, "head", 0.12 * glance, 0, 0);
      // 両足に均等に立つ（縦にまっすぐな輪郭）
      stand(0, 0.6 * inward);
      break;
    }
    case "handsBelly": {
      // おなかの前で手を合わせる（I4）：ひじを軽く曲げて、片手をおなかの前へ置き、もう片方をその上に重ねる。
      // I3 より手が高く、ひじが外へ張って体とのあいだに空間ができる
      const under = keys(k, [[0.05, 0], [0.28, 1], [0.8, 1], [0.96, 0]]) * a;
      const over = keys(k, [[0.12, 0], [0.34, 1], [0.74, 1], [0.9, 0]]) * a;
      armTo(L, shapeOf(BELLY.under), under);
      around(L, under);
      armTo(R, shapeOf(BELLY.over), over);
      around(R, over);
      relaxFingers(L, 0.4 * under);
      relaxFingers(R, 0.4 * over);
      // 重ねた手を一度見て、正面へ戻る
      const glance = keys(k, [[0.06, 0], [0.22, 1], [0.38, 0]]) * a;
      addRotation(pose, "head", 0.08 * glance, 0, 0.03 * s * over);
      settle(over);
      break;
    }
    case "chestOpen": {
      // 胸を開く伸び（I7）：わきを閉じてひじを曲げる → ひじを背中側へゆっくり引く → 少し遅れて胸が開く（腰ではなく胸を張る）→
      // 胸が開いてから顔を少し上へ → ひと呼吸して肩を落とす
      const bend = keys(k, [[0.04, 0], [0.22, 1], [0.8, 1], [0.95, 0]]) * a;
      const close = keys(k, [[0.1, 0], [0.26, 1], [0.78, 1], [0.92, 0]]) * a;
      const pull = keys(k, [[0.22, 0], [0.46, 1], [0.64, 1], [0.8, 0]]) * a;
      const open = keys(k, [[0.3, 0], [0.5, 1], [0.66, 1], [0.8, 0]]) * a;
      const up = keys(k, [[0.42, 0], [0.56, 1], [0.66, 1], [0.8, 0]]) * a;
      const fall = keys(k, [[0.64, 0], [0.74, 1], [0.9, 0]]) * a;
      for (const side of ["right", "left"] as const) {
        arm(side, OPEN.back * pull, (plumb + OPEN.in) * close, OPEN.elbow * bend, 0, OPEN.twist * pull);
        around(side, bend, 0);
      }
      addRotation(pose, "chest", -0.12 * open, 0, 0);
      addRotation(pose, "spine", -0.03 * open, 0, 0);
      addRotation(pose, "head", -0.15 * up, 0, 0);
      shrug(0.06 * open - 0.08 * fall);
      holdBreath(up);
      settle(bend);
      break;
    }
    case "sigh": {
      // 溜息（I8）：小さく息をためる → 長く吐くにつれて肩が落ち、胸がしぼむ。頭は少し遅れて下がる →
      // 吐ききった低い姿勢で間を置く → 戻る
      const lvl = keys(k, [[0.04, 0], [0.2, 0.35], [0.26, 0.35], [0.6, -1], [0.78, -1], [0.97, 0]]) * a;
      const head = keys(k, [[0.06, 0], [0.24, 0.25], [0.34, 0.25], [0.7, -1], [0.84, -1], [0.99, 0]]) * a;
      addRotation(pose, "chest", -0.1 * lvl, 0, 0);
      addRotation(pose, "spine", 0.05 * Math.max(0, -lvl), 0, 0);
      shrug(0.1 * lvl);
      addRotation(pose, "head", -0.16 * head, 0, 0);
      holdBreath(a);
      settle(a);
      break;
    }
    case "deepBreath": {
      // 深呼吸（I9）：吸い始めに胸が広がり、それにつれて肩が上がる（溜息より大きく）→ 頂点を一瞬保つ →
      // 吐くあいだに胸と胴がゆっくり収まる → 両足に均等に立って落ち着く
      const lvl = keys(k, [[0.04, 0], [0.36, 1], [0.46, 1], [0.85, -0.12], [0.97, 0]]) * a;
      const head = keys(k, [[0.1, 0], [0.4, 1], [0.5, 1], [0.9, 0]]) * a;
      addRotation(pose, "chest", -0.16 * lvl, 0, 0);
      addRotation(pose, "spine", -0.04 * Math.max(0, lvl), 0, 0);
      shrug(0.15 * lvl);
      // 胸がふくらむ分、腕が少し外へ押される
      addRotation(pose, "rightUpperArm", 0, 0, -0.05 * Math.max(0, lvl));
      addRotation(pose, "leftUpperArm", 0, 0, 0.05 * Math.max(0, lvl));
      addRotation(pose, "head", -0.06 * head, 0, 0);
      holdBreath(a);
      stand(0, 0.7 * a);
      break;
    }
    case "heelTap": {
      // かかとトントン（I10）：体重を反対の足に移してから、片側のつま先を同じ場所に残し、かかとだけを小さく数回上下させる。
      // 最後の 1 回は弱めて、足の裏を床に戻す。始めに足もとを一度ちらっと見る
      const go = smooth((a - 0.35) / 0.65);
      stand(s, a);
      weight.loose *= 1 - smooth(a / 0.35);
      const u = Math.min(1, Math.max(0, (k - 0.22) / 0.62));
      const env = keys(u, [[0, 1], [0.72, 1], [0.8, 0.45], [1, 0.45]]);
      liftHeel(pose, rig, R, HEEL.lift * Math.abs(Math.sin(Math.PI * HEEL.taps * u)) * env * go);
      const glance = keys(k, [[0.08, 0], [0.2, 1], [0.34, 0]]) * a;
      addRotation(pose, "head", 0.1 * glance, 0, 0);
      break;
    }
    case "cough": {
      // 咳（I11）：先に手で口元を覆う → 胸と上体が短く縮む（2 回出る回は、2 回目を弱く、少しあけて）→
      // ひと息ついて呼吸を整える → 手を下ろす。顔は手から離さない
      const hand = keys(k, [[0.02, 0], [0.2, 1], [0.76, 1], [0.94, 0]]) * a;
      armTo(R, YAWN_ARM, hand);
      around(R, hand);
      const hit = coughHit(i) * a;
      addRotation(pose, "chest", 0.14 * hit, 0, 0);
      addRotation(pose, "spine", 0.07 * hit, 0, 0);
      addRotation(pose, "head", 0.04 * hand + 0.08 * hit, 0, 0);
      shrug(0.07 * hit);
      out.drop += bendLegs(pose, rig, 0.03 * hit, true);
      const calm = keys(k, [[0.52, 0], [0.62, 1], [0.74, 0]]) * a;
      addRotation(pose, "chest", -0.05 * calm, 0, 0);
      shrug(0.04 * calm);
      holdBreath(hand);
      settle(hand);
      break;
    }
    case "earScratch": {
      // 反対側の手で耳をかく（I5）：顔を少し向けて指を迎える → 腕は体の前から頬の外側を通って反対の耳へ（顔を横切って埋まらないよう、
      // 口の前を通ってから外へ回す）→ 指先だけで短くかく → 一度耳から離してから、腕を下ろす
      const reach = keys(k, [[0.04, 0], [0.3, 1], [0.7, 1], [0.78, 0.82], [0.96, 0]]) * a;
      const meet = keys(k, [[0, 0], [0.18, 1], [0.74, 1], [0.9, 0]]) * a;
      const rub = Math.sin(i.t * 18) * 0.06 * keys(k, [[0.3, 0], [0.35, 1], [0.66, 1], [0.7, 0]]) * a;
      armAlong(R, [YAWN_ARM, EAR_ARM], reach);
      arm(R, 0, 0, rub);
      around(R, reach);
      // 耳を手のほうへ差し出す（頭を手の側へ向け、かく耳を少し下げる）
      addRotation(pose, "head", 0.04 * meet, -0.1 * s * meet, 0.1 * s * meet);
      settle(reach);
      break;
    }
    case "eyeRub": {
      // 目元をかく（I6）：あごを少し引き、目を細める → 指先を目尻へそっと運ぶ → 小さく 2 回触れて離れる →
      // 手を下ろしてから視線を戻す。耳をかくより腕の移動が短く、触れ方が軽い
      const reach = keys(k, [[0.06, 0], [0.32, 1], [0.62, 1], [0.84, 0]]) * a;
      const touch = Math.max(0, Math.sin(i.t * 12)) * 0.04 * keys(k, [[0.32, 0], [0.36, 1], [0.56, 1], [0.6, 0]]) * a;
      const tuck = keys(k, [[0, 0], [0.2, 1], [0.84, 1], [0.98, 0]]) * a;
      armTo(R, mixArm(YAWN_ARM, SHADE_ARM, EYE_AT), reach);
      arm(R, 0, 0, touch);
      around(R, reach, ARM_AROUND * 0.5);
      relaxFingers(R, 0.3 * reach);
      addRotation(pose, "head", 0.07 * tuck, 0, -0.05 * s * tuck);
      settle(reach);
      break;
    }
    case "holdLaugh": {
      // 笑いをこらえる（要望48）：見つける（顔が少し前へ）→ 口元に手を寄せてこらえる。それでも肩と頬に少し漏れる（不規則に 2 回）→
      // 一度だけ顔をそらす → 落ち着いたふりで見直す → また少し崩れる（ここがいちばん見せたい瞬間）→ 息を整えて手を下ろす。
      // 肩を一定の間隔で振り続けない
      const find = keys(k, [[0, 0], [0.08, 1], [0.3, 0.4], [0.56, 0.6], [0.66, 0.6], [0.9, 0]]) * a;
      const hand = keys(k, [[0.06, 0], [0.18, 1], [0.84, 1], [0.97, 0]]) * a;
      const away = keys(k, [[0.32, 0], [0.4, 1], [0.5, 1], [0.58, 0]]) * a;
      const leak = holdLaughLeak(k) * a;
      armTo(R, YAWN_ARM, hand * 0.85);
      around(R, hand);
      // 漏れる笑い：速く小さく、強さが毎回違う（同じ角度で揺らし続けない）
      const shake = Math.sin(i.t * 27) * Math.sin(i.t * 11 + 0.7) * leak;
      shrug(0.05 * leak + 0.025 * shake);
      addRotation(pose, "chest", 0.05 * leak + 0.02 * shake, 0, 0);
      addRotation(pose, "head", 0.06 * find + 0.06 * leak, -0.32 * s * away, 0.05 * s * away);
      holdBreath(hand);
      settle(hand);
      break;
    }
    case "lieDown": {
      // 寝っ転がる（要望37）：しゃがむ → 床に腰を下ろす → 片手をつく → 腰から先に倒れ、上体は手と肘で支えて遅れて倒れる →
      // 下になる腕を枕にし、上の手は胸の前の床に置く → 目だけで周りを見る → 上の手で押して、上体、腰の順に起きる → 立つ。
      // 体を床に乗せる高さと腕は、骨にポーズを当てたあとに解く（humanoid.ts の reachLie）
      const l = lieState(m);
      out.drop += bendLegs(pose, rig, 0.9 * l.crouch, true);
      weight.loose *= 1 - l.crouch;
      weight.on *= 1 - l.crouch;
      weight.free *= 1 - l.crouch;
      hang.left *= 1 - l.crouch;
      hang.right *= 1 - l.crouch;
      // 腰を床に下ろす：ひざを立てて座る形。横になったら、ひざを少し伸ばして楽にする（上の脚を多めに曲げ、左右をそろえない）
      for (const side of ["left", "right"] as const) {
        const more = side === L ? 0.25 : -0.1;
        addRotation(pose, `${side}UpperLeg`, -0.85 * l.sit + (0.75 - more) * l.hips, 0, 0);
        addRotation(pose, `${side}LowerLeg`, 0.3 * l.sit + (more - 0.45) * l.hips, 0, 0);
        addRotation(pose, `${side}Foot`, 0.45 * l.sit * (1 - l.hips) + 0.5 * l.hips, 0, 0);
      }
      // 腰が先に倒れ、上体は遅れてついてくる（起きるときは上体が先）
      addRotation(pose, "hips", 0, 0, s * (Math.PI / 2) * l.hips);
      const lag = (l.hips - l.body) * s;
      addRotation(pose, "spine", 0.12 * l.sit * (1 - l.hips) + Math.sin(i.t * 1.3) * 0.02 * l.body, 0, -0.45 * lag);
      addRotation(pose, "chest", 0, 0, -0.35 * lag);
      // 起きているあいだは頭をまっすぐに近く保ち、横になったら腕に預ける
      addRotation(pose, "head", 0.06 * l.body, 0, -s * (0.3 * l.hips * (1 - l.body) + 0.28 * l.body));
      holdBreath(l.hips);
      settle(l.crouch);
      break;
    }
    case "palmWait": {
      // 空いた手で「ちょっと待って」（提案4）。腕は骨にポーズを当てたあとに解く（humanoid.ts の reachPalm）。顔は相手に向けたまま
      const w = palmAmount(m);
      // 上げた手を、一度だけ小さく押し出す
      shrug(0.02 * w);
      hang.left *= 1 - w;
      hang.right *= 1 - w;
      break;
    }
    case "fingerPlay": {
      // 指遊び（要望41）：両手を体の前に寄せ（スマホを持つ形より低く）、手を眺める →
      // 片方の親指が、反対の手の小指から順に指先を触る（触られた指が少し曲がる）→ 人差し指まで来たら少し止まる → 手をほどく
      const hold = keys(k, [[0.02, 0], [0.16, 1], [0.86, 1], [0.98, 0]]) * a;
      for (const side of ["right", "left"] as const) {
        armTo(side, mixArm(PHONE_ARM, shapeOf(BELLY.under), 0.45), hold);
        around(side, hold);
      }
      // 小指（4）→ 薬指（3）→ 中指（2）→ 人差し指（1）。人差し指は長く止まる
      const touches = [
        { finger: 4, at: 0.22 },
        { finger: 3, at: 0.32 },
        { finger: 2, at: 0.42 },
        { finger: 1, at: 0.52, hold: 0.16 },
      ];
      const sign = L === "left" ? 1 : -1;
      let thumb = 0;
      for (const touch of touches) {
        const len = 0.08 + (touch.hold ?? 0);
        const u = (k - touch.at) / len;
        const press = u > 0 && u < 1 ? Math.sin(Math.PI * Math.min(1, u * (touch.hold ? 3 : 1))) : 0;
        thumb = Math.max(thumb, press);
        FINGER_CHAINS[touch.finger].forEach((name, joint) =>
          addRotation(pose, `${L}${name}`, 0, 0, -sign * [0.25, 0.3, 0.2][joint] * press * hold));
      }
      // 触りにいく側の親指
      const thumbSign = R === "left" ? 1 : -1;
      addRotation(pose, `${R}ThumbMetacarpal`, 0, thumbSign * 0.3 * thumb * hold, 0);
      relaxFingers(R, 0.5 * hold);
      addRotation(pose, "head", 0.3 * hold, 0, 0.04 * s * hold);
      addRotation(pose, "spine", 0.04 * hold, 0, 0);
      settle(hold);
      break;
    }
    case "nodOff": {
      // 座って居眠りし、倒れかけてはっと起きる（要望39・40。腰かけているときだけ）。手はふちについたまま（sit-pose.ts）。
      // まぶたが重くなる（顔）→ 視線が止まる → 顎が落ちる → 少し遅れて、上体が前と横へ支えから外れかけ、傾く側の手がふちから前へずれる →
      // はっと目を開け、その手でふちを押して上体を戻す（戻りすぎてから落ち着く）→ 何をしていたか思い出す間（横を見て首をかしげ、正面へ戻る）
      const g = a * (m.sit?.k ?? 0);
      if (g <= 0) break;
      const t = i.t;
      const N = NOD_OFF;
      const heavy = smooth(t / N.heavy);
      const chin = smooth((t - N.chin[0]) / (N.chin[1] - N.chin[0]));
      const u = Math.min(1, Math.max(0, (t - N.slip[0]) / (N.slip[1] - N.slip[0])));
      // 支えから外れるときは、だんだん速く傾く
      const slip = u * u;
      // はっと起きる：すばやく戻り、少し行きすぎてから落ち着く
      const asleep = 1 - spring(t - N.wake, 11, 0.5);
      const jolt = t < N.wake ? 0 : smooth((t - N.wake) / 0.08) * Math.exp(-(t - N.wake) / 0.4);
      const rem = keys(t, N.remember);
      addRotation(pose, "head",
        ((0.05 * heavy + 0.4 * chin + 0.1 * slip) * asleep - 0.14 * jolt + 0.06 * rem) * g,
        -0.2 * s * rem * g,
        (0.08 * s * slip * asleep + 0.05 * s * rem) * g);
      addRotation(pose, "spine", ((0.03 * chin + 0.24 * slip) * asleep - 0.05 * jolt) * g, 0, 0.12 * s * slip * asleep * g);
      addRotation(pose, "chest", 0.1 * slip * asleep * g, 0, 0.05 * s * slip * asleep * g);
      // 傾く側の手は、ふちから前へずれる。起きるときは、その手でふちを押す（腕を後ろへ、ひじを伸ばし、肩が上がる）
      arm(R, (-0.35 * slip * asleep + 0.15 * jolt) * g, 0, -0.1 * jolt * g);
      addRotation(pose, `${R}Shoulder`, 0, 0, (R === "right" ? -1 : 1) * 0.12 * jolt * g);
      addRotation(pose, `${L}Shoulder`, 0, 0, (L === "right" ? -1 : 1) * 0.06 * jolt * g);
      break;
    }
    case "startle": {
      // はっと気づく：前にしていた動き（スマホ・居眠り）からすばやく戻りながら、背すじが伸び、腕が少し開き、ぴょこっと浮く
      if (i.prev) {
        const fade = 1 - smooth(k / 0.4);
        // 体重の乗せかえは、ここで 1 回だけ足す（前の動きの分は rest を 0 にして止める）
        const back = poseIdle(pose, rig, { ...m, rest: 0, idle: { ...i.prev, w: i.prev.w * fade } }, armDown, hip);
        out.drop += back.drop;
        out.phone = back.phone;
        out.swipe = back.swipe;
        if (i.prev.act === "doze") weight.on *= 1 - dozeSit(i.prev.t) * fade;
      }
      const g = keys(k, [
        [0, 0],
        [0.3, 1],
        [0.6, 1],
        [1, 0],
      ]) * i.w;
      arm("right", 0, -0.35 * g, 0.3 * g);
      arm("left", 0, -0.35 * g, 0.3 * g);
      addRotation(pose, "head", -0.12 * g, 0, 0);
      addRotation(pose, "spine", -0.06 * g, 0, 0);
      out.rise += 0.05 * Math.sin(Math.min(1, Math.max(0, (k - 0.2) / 0.4)) * Math.PI) * i.w;
      break;
    }
  }
  return finish();
}

/**
 * 待機の動きのときの顔。expression は NEMU. のモデルに足してある表情の名前（yawn・sleepy・drowsy・squeeze・laugh）か
 * VRM の決まった表情（surprised）。closed は目を閉じている度合い（0〜1）。しゃべって表情を変えているあいだは何もしない
 */
export function idleFace(m: Motion): { expression: string | null; closed: number } {
  const none = { expression: null, closed: 0 };
  // 腰かけていて、タスクが来て、はっと顔を上げた
  if (m.sit && m.sit.alert > 0.3 && m.emotion === "neutral") return { expression: "surprised", closed: 0 };
  const i = m.idle;
  if (!i || m.emotion !== "neutral" || i.w < 0.5) return none;
  const k = i.t / i.time;
  switch (i.act) {
    case "yawn":
      if (k > 0.2 && k < 0.74) return { expression: "yawn", closed: 0 };
      if (k >= 0.74 && k < 0.95) return { expression: "sleepy", closed: 0 };
      return none;
    case "stretch":
      return k > 0.32 && k < 0.74 ? { expression: "squeeze", closed: 1 } : none;
    case "neck":
      return k > 0.1 && k < 0.9 ? { expression: "sleepy", closed: 0.5 } : none;
    case "phone":
      // SNS を見て、ふっと笑う
      return k > 0.55 && k < 0.63 ? { expression: "laugh", closed: 0 } : none;
    case "doze": {
      if (dozeSit(i.t) > 0.3 || dozeNod(i.t) > 0.3) return { expression: null, closed: 1 };
      return { expression: "drowsy", closed: 0.5 };
    }
    case "startle":
      return { expression: "surprised", closed: 0 };
    case "sigh":
      // 吐いているあいだと、吐ききった間は、目を半分ふせる
      return k > 0.3 && k < 0.82 ? { expression: null, closed: 0.45 } : none;
    case "deepBreath":
      // 頂点から吐き始めまで、目を軽く閉じる
      return k > 0.3 && k < 0.62 ? { expression: null, closed: 0.8 } : none;
    case "chestOpen":
      return k > 0.5 && k < 0.7 ? { expression: null, closed: 0.6 } : none;
    case "cough":
      return coughHit(i) > 0.35 ? { expression: "squeeze", closed: 1 } : none;
    case "holdLaugh":
      // ふだんは目を少し細めてこらえ、漏れたときだけ笑い顔がのぞく
      if (holdLaughLeak(k) > 0.35) return { expression: "laugh", closed: 0 };
      return k > 0.08 && k < 0.88 ? { expression: null, closed: 0.25 } : none;
    case "deskNap":
      return restState(m).settle > 0.5 ? { expression: null, closed: 1 } : none;
    case "lieDown":
      // 横になっているあいだは、楽な顔で目を半分伏せる
      return k > 0.4 && k < 0.7 ? { expression: "sleepy", closed: 0.4 } : none;
    case "fingerPlay":
      // 手もとを見る（目を少し伏せる）
      return k > 0.16 && k < 0.86 ? { expression: null, closed: 0.3 } : none;
    case "eyeRub":
      // 目尻に触れているあいだ、目を細める
      return k > 0.18 && k < 0.66 ? { expression: null, closed: 0.6 } : none;
    case "wallDoze": {
      const d = wallDoze(m);
      if (d.brace > 0.2) return { expression: "surprised", closed: 0 };
      if (d.heavy > 0.95) return { expression: null, closed: 1 };
      return d.heavy > 0.05 ? { expression: "drowsy", closed: 0.8 * d.heavy } : none;
    }
    case "nodOff": {
      if (!m.sit) return none;
      // まぶたが重くなって閉じる → 寝ている → はっと目を開ける → 思い出すあいだは、ふだんの顔
      if (i.t < NOD_OFF.chin[0]) return { expression: "drowsy", closed: 0.2 + 0.8 * smooth(i.t / NOD_OFF.chin[0]) };
      if (i.t < NOD_OFF.wake) return { expression: null, closed: 1 };
      if (i.t < NOD_OFF.wake + 1.1) return { expression: "surprised", closed: 0 };
      return none;
    }
    default:
      return none;
  }
}
