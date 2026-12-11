// 0:37〜1:16「！で話しかける → 声でパソコン操作 → 予定・記憶・カンペ → おわり」
// ネムの動きはアプリの Actor そのもの（考え中・作業中・歩く・押す・打つ・はねる）
import type { Actor } from "../../../app/src/actor";
import type { EffectKind } from "../../../app/src/effects";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { beatPhase } from "../beats";
import { MangaFx } from "../fx/MangaFx";
import { NoticePop } from "../fx/NoticePop";
import { Sparkles } from "../fx/Sparkles";
import type { Cue, Head } from "../nemu/bake";
import { toScreen } from "../nemu/camera";
import { NemuCanvas } from "../nemu/NemuCanvas";
import { useBaked } from "../nemu/useBaked";
import { AppWindow, type Rect } from "../ui/AppWindow";
import { BurntEgg, ChatLog, type ChatItem } from "../ui/Chat";
import { Cursor, type CursorKind } from "../ui/Cursor";
import { camAt, type CamKey } from "./camKeys";
import { LINES, PARTS } from "./lines";
import { PastelDesktop } from "./PastelDesktop";

const FROM = PARTS.notice;
const PRE = 2;
const DEBUG = false;
const START_X = 520;
const T = {
  notice: 37.3,
  clickIn: 40.2,
  click: 41.0,
  chatClose: 46.3,
  voice: 46.7,
  think: 46.8,
  explorer: 47.0,
  work: 47.3,
  press1: 47.4,
  type: 52.3,
  done: 53.7,
  explorerClose: 57.5,
  toast: 58.4,
  memory: 60.0,
  call: 61.6,
  oops: 65.4,
  usefulClose: 68.5,
  logo: 68.92,
  hop: 69.3,
  bang: 70.5,
} as const;

const CHAT: Rect = { x: 770, y: 100, w: 430, h: 480 };
const EXPLORER: Rect = { x: 150, y: 170, w: 500, h: 460 };
const MEMORY: Rect = { x: 70, y: 120, w: 360, h: 250 };
const CALL: Rect = { x: 830, y: 110, w: 380, h: 270 };

/** エクスプローラーのボタン（舞台の座標）。すべて選択はツールバー（高いところ）、新しいフォルダーは右の中ほど */
const SELECT_ALL = { x: 470, y: 217 };
const NEW_FOLDER = { x: 570, y: 478 };
/** ボタンに指が届いた時刻（動画の秒）。焼き出しのときに体から届く。届かなかったら台本の時刻 */
const hits: { leap: number | null; click: number | null; type: number | null; done: number | null } = { leap: null, click: null, type: null, done: null };
let bakeNow = 0;

const sec = (t: number) => PRE + t - FROM;
const cues: Cue[] = [
  { at: 0, run: (a) => { a.setDynamicIdle(false); a.playIdle("phone"); } },
  { at: sec(T.notice - 0.2), run: (a) => { a.wake(); a.setEmotion("happy"); } },
  { at: sec(T.click + 0.3), run: (a) => a.lookAt({ x: CHAT.x + 80, y: CHAT.y + 200 }) },
  { at: sec(43.6), run: (a) => a.setEmotion("relaxed") },
  { at: sec(T.chatClose), run: (a) => { a.lookAt(null); a.setEmotion("neutral"); } },
  { at: sec(T.think), run: (a) => a.setState("thinking") },
  { at: sec(T.work), run: (a) => { a.setState("working"); a.setEmotion("happy"); } },
  // 高いところの「すべて選択」は大ジャンプで押し（ani_大ジャンプで押す）、届く高さの「新しいフォルダー」はクリック（ani_クリック）、
  // 名前を打って（ani_タイピング）、できたらはねる。ひとつ終わってから次へ（終わった時刻は hits に控えて、画面の動きを合わせる）
  { at: sec(T.press1), run: (a) => a.pressAt(SELECT_ALL.x, SELECT_ALL.y, () => { hits.leap = bakeNow + 1 / 30; }, (cut) => {
    if (cut) return;
    a.pressForAction(NEW_FOLDER.x, NEW_FOLDER.y, () => { hits.click = bakeNow + 1 / 30; a.release(); }, (cut2) => {
      if (cut2) return;
      hits.type = bakeNow + 1 / 30;
      a.typeText("写真まとめ", undefined, undefined, (cut3) => {
        if (cut3) return;
        hits.done = bakeNow + 1 / 30;
        a.setState("done");
        a.react("success");
      });
    });
  }, "leap") },
  { at: sec(57.1), run: (a) => a.setEmotion("sad") },
  { at: sec(57.6), run: (a) => { a.setState("idle"); a.setEmotion("happy"); a.walkTo(640); } },
  { at: sec(T.oops), run: (a) => a.setEmotion("surprised") },
  { at: sec(67.6), run: (a) => a.setEmotion("neutral") },
  { at: sec(T.hop), run: (a) => { a.setEmotion("happy"); a.react("success"); } },
  // 最後のネルカの台詞のあいだも、こちら（使う人）を向いたまま聞く
  { at: sec(71.9), run: (a) => a.setState("waiting") },
];

// ネムが話しているあいだは、アプリと同じく talking にする（使う人のほうを向く・口が動く）
for (const l of LINES) {
  if (l.who !== "nemu" || l.at < FROM) continue;
  cues.push({ at: sec(l.at), run: (a) => { a.talking = true; } }, { at: sec(l.at + l.dur), run: (a) => { a.talking = false; } });
}

type Pointer = { x: number; y: number; kind: CursorKind; press: number } | null;
function pointerAt(t: number, head: Head): Pointer {
  if (t < T.clickIn - 0.6 || t > T.click + 1.2) return null;
  const tx = head.x, ty = head.crown - head.r * 0.55 - 20;
  const u = Math.min(1, Math.max(0, (t - (T.clickIn - 0.6)) / 1.2));
  const e = u * u * (3 - 2 * u);
  const press = Math.max(0, 1 - Math.abs(t - T.click) / 0.12);
  const away = Math.max(0, t - T.click - 0.3) * 300;
  return { x: 1100 + (tx + 6 - 1100) * e + away, y: 640 + (ty - 640) * e + away * 0.4, kind: "arrow", press };
}
function tick(a: Actor, bakeT: number) {
  const t = bakeT - PRE + FROM;
  bakeNow = t;
  const h = a.headSpot;
  const p = pointerAt(t, { x: h.x, y: h.y, r: h.r, crown: a.crownY });
  a.setCursor(p ? { x: p.x, y: p.y } : null);
}

const CAM: CamKey[] = [
  { t: FROM, zoom: 1.5, cx: "head", cy: 420, dx: 40 },
  { t: T.click, zoom: 1.12, cx: 770, cy: 350 },
  { t: T.voice, zoom: 1.15, cx: 470, cy: 390 },
  { t: 57.9, zoom: 1.0, cx: 640, cy: 360 },
  { t: T.logo + 0.3, zoom: 1.7, cx: "head", cy: 430, dx: 230 },
];

const FX: { kind: EffectKind; at: number }[] = [
  { kind: "heart", at: 42.4 },
  { kind: "sparkle", at: T.done + 0.1 },
  { kind: "sweat", at: 57.3 },
  { kind: "shock", at: T.oops + 0.15 },
  { kind: "sweat", at: T.oops + 1.2 },
];

export const SceneB: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const baked = useBaked("tour-b", PRE + PARTS.total - FROM, cues, { startX: START_X, tick });
  if (!baked) return null;
  const pre = Math.round(PRE * fps);
  const f = Math.min(frame + pre, baked.frames - 1);
  const head = baked.heads[f];
  const t = FROM + frame / fps;
  const F = (s: number) => Math.round((s - FROM) * fps);
  const cam = camAt(CAM, t, head);
  const p = pointerAt(t, head);
  const top = toScreen(cam, head.x, head.crown - head.r * 0.55);
  const chatAt = toScreen(cam, CHAT.x + 60, CHAT.y + CHAT.h - 60);
  const chat: ChatItem[] = [
    { at: F(41.3), who: "nemu", text: "ネルカがまた卵焦がしてた〜〜( ;∀;)" },
    { at: F(42.1), who: "nemu", photo: <BurntEgg k={toScreen(cam, 0, 0).k} /> },
    { at: F(43.5), who: "nelka", text: "焦がしてない。" },
    { at: F(44.7), who: "nelka", text: "写真まで送らないで" },
  ];
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <PastelDesktop cam={cam} frame={frame} pulse={0} />
      <AppWindow cam={cam} rect={CHAT} title="NEMU. — グループ" icon="💬" frame={frame - F(T.click)} fps={fps} close={F(T.chatClose) - F(T.click)}>
        {(k) => <ChatLog items={chat} frame={frame} fps={fps} k={k} typing={{ at: F(42.7), to: F(43.5), who: "nelka" }} />}
      </AppWindow>
      <AppWindow cam={cam} rect={EXPLORER} title="ピクチャ" icon="🗂️" frame={frame - F(T.explorer)} fps={fps} close={F(T.explorerClose) - F(T.explorer)}>
        {(k) => <Explorer k={k} t={t} fps={fps} />}
      </AppWindow>
      <AppWindow cam={cam} rect={MEMORY} title="ネムが覚えてること" icon="🧠" frame={frame - F(T.memory)} fps={fps} close={F(T.usefulClose) - F(T.memory)}>
        {(k) => <Memory k={k} frame={frame - F(T.memory)} fps={fps} />}
      </AppWindow>
      <AppWindow cam={cam} rect={CALL} title="通話のカンペ" icon="📞" frame={frame - F(T.call)} fps={fps} close={F(T.usefulClose) - F(T.call)}>
        {(k) => <CallCue k={k} frame={frame - F(T.call)} fps={fps} />}
      </AppWindow>
      <NemuCanvas baked={baked} frame={f} cam={cam} />
      <MangaFx frame={frame} head={head} cam={cam} fx={FX.map((e) => ({ ...e, at: F(e.at) }))} fps={fps} />
      <NoticePop frame={frame - F(T.notice)} fps={fps} x={top.x} y={top.y} k={top.k} beat={beatPhase(t)} gone={F(T.click) - F(T.notice)} to={chatAt} />
      <NoticePop frame={frame - F(T.bang)} fps={fps} x={top.x} y={top.y} k={top.k} beat={beatPhase(t)} />
      {p && <Cursor cam={cam} x={p.x} y={p.y} kind={p.kind} press={p.press} />}
      <VoicePill frame={frame - F(T.voice)} fps={fps} dur={F(50.2) - F(T.voice)} />
      <Toast frame={frame - F(T.toast)} fps={fps} dur={F(61.3) - F(T.toast)} icon="🔔" title="ネム" text="15:00 から打ち合わせだよ〜。遅れないでね" />
      <Toast frame={frame - F(T.oops)} fps={fps} dur={F(68.4) - F(T.oops)} icon="⚠️" title="ネム（自分あて）" text="個人開発の締め切り：きのう" danger />
      <Logo frame={frame - F(T.logo)} fps={fps} />
      {DEBUG && <div style={{ position: "absolute", left: 10, top: 10, font: "40px monospace", background: "#fff" }}>{JSON.stringify(hits)} {t.toFixed(2)}</div>}
    </AbsoluteFill>
  );
};

/** 声で頼んだこと（アプリの声の表示と同じく、画面の下に出す） */
const VoicePill: React.FC<{ frame: number; fps: number; dur: number }> = ({ frame, fps, dur }) => {
  if (frame < 0 || frame > dur) return null;
  const pop = spring({ frame, fps, config: { damping: 12, stiffness: 200 } });
  const out = interpolate(frame, [dur - 8, dur], [1, 0], { extrapolateLeft: "clamp" });
  const text = "デスクトップの写真、フォルダにまとめといて〜";
  const n = Math.floor(frame * 0.9);
  return (
    <div style={{ position: "absolute", left: "50%", top: 70, transform: `translateX(-50%) scale(${pop})`, opacity: out, display: "flex", alignItems: "center", gap: 14,
      background: "#fff", padding: "16px 30px", borderRadius: 999, boxShadow: "0 10px 30px rgb(60 40 120 / 25%)", font: "800 34px/1 var(--font-ui)", color: "var(--color-on-surface)" }}>
      <span style={{ width: 56, height: 56, borderRadius: "50%", background: "#ff6f9f", display: "grid", placeItems: "center", fontSize: 30, boxShadow: `0 0 0 ${8 + Math.sin(frame / 3) * 5}px rgb(255 111 159 / 25%)` }}>🎤</span>
      「{text.slice(0, n)}」
    </div>
  );
};

/** エクスプローラー：大ジャンプで「すべて選択」→ クリックで「新しいフォルダー」→ 名前を打つ → 写真がフォルダへ吸いこまれる */
const Explorer: React.FC<{ k: number; t: number; fps: number }> = ({ k, t }) => {
  const files = ["🌸", "🍰", "🐱", "🌅", "🎮", "🍜"];
  const folderName = "写真まとめ";
  const leap = hits.leap ?? T.press1 + 0.9;
  const click = hits.click ?? T.type - 0.6;
  const type = hits.type ?? T.type;
  const done = hits.done ?? T.done;
  const typed = Math.max(0, Math.min(folderName.length, Math.floor((t - type - 0.4) * 4.5)));
  const selected = t >= leap;
  const folderOn = t >= click + 0.1;
  // 押したボタンは、押した瞬間に少しへこんで光る
  const pushed = (at: number) => Math.max(0, 1 - Math.abs(t - at) / 0.25);
  const btn = (on: number, active: boolean): React.CSSProperties => ({
    position: "absolute", display: "flex", alignItems: "center", justifyContent: "center", gap: 4 * k, borderRadius: 8 * k,
    font: `800 ${12 * k}px/1 var(--font-ui)`, color: active ? "#fff" : "var(--color-on-surface)",
    background: active ? "var(--color-primary)" : "var(--color-surface-container-high)",
    boxShadow: `0 0 0 ${on * 6 * k}px rgb(255 111 159 / ${on * 45}%)`, transform: `scale(${1 - on * 0.08})`,
  });
  // 舞台の座標 → 中身の座標（中身の左上は、ウィンドウの左上からタイトルバーの分だけ下）
  const at = (x: number, y: number) => ({ left: (x - EXPLORER.x) * k, top: (y - EXPLORER.y - 30) * k });
  const fly = (i: number) => {
    const go = Math.min(1, Math.max(0, (t - (done - 0.5 + i * 0.1)) / 0.45));
    return go * go;
  };
  const sa = at(SELECT_ALL.x, SELECT_ALL.y);
  const nf = at(NEW_FOLDER.x, NEW_FOLDER.y);
  return (
    <div style={{ position: "relative", height: "100%" }}>
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 34 * k, background: "var(--color-surface-container)", borderBottom: `${1 * k}px solid var(--color-outline-variant)` }} />
      <div style={{ ...btn(pushed(leap), selected), left: sa.left - 52 * k, top: sa.top - 12 * k, width: 104 * k, height: 24 * k }}>☑ すべて選択</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 * k, position: "absolute", left: 14 * k, top: 46 * k, width: 300 * k }}>
        {files.map((e, i) => {
          const g = fly(i);
          return (
            <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 * k, padding: 4 * k, borderRadius: 8 * k,
              background: selected && g < 0.05 ? "rgb(98 70 201 / 16%)" : "transparent", outline: selected && g < 0.05 ? `${2 * k}px solid rgb(98 70 201 / 50%)` : "none",
              transform: `translate(${g * (330 - (i % 3) * 100) * k}px, ${g * (150 - Math.floor(i / 3) * 90) * k}px) scale(${1 - g * 0.8})`, opacity: 1 - g * 0.9 }}>
              <div style={{ width: 70 * k, height: 56 * k, borderRadius: 8 * k, background: "linear-gradient(135deg,#ffe0ef,#e6deff)", display: "grid", placeItems: "center", fontSize: 30 * k }}>{e}</div>
              <div style={{ font: `600 ${10 * k}px/1 var(--font-ui)`, color: "var(--color-on-surface-variant)" }}>IMG_0{41 + i}.jpg</div>
            </div>
          );
        })}
      </div>
      <div style={{ ...btn(pushed(click), false), left: nf.left - 64 * k, top: nf.top - 15 * k, width: 128 * k, height: 30 * k }}>＋ 新しいフォルダー</div>
      {folderOn && (
        <div style={{ position: "absolute", right: 30 * k, bottom: 22 * k, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 * k,
          transform: `scale(${Math.min(1, (t - click - 0.1) * 5)})` }}>
          <div style={{ fontSize: 56 * k, lineHeight: 1 }}>📁</div>
          <div style={{ font: `800 ${13 * k}px/1 var(--font-ui)`, color: "var(--color-on-surface)", background: "var(--color-primary-container)", padding: `${5 * k}px ${8 * k}px`, borderRadius: 6 * k, minWidth: 90 * k, textAlign: "center" }}>
            {typed > 0 ? folderName.slice(0, typed) : "新しいフォルダー"}
          </div>
        </div>
      )}
      {t >= done + 0.3 && (
        <div style={{ position: "absolute", left: 16 * k, bottom: 16 * k, font: `800 ${14 * k}px/1 var(--font-ui)`, color: "#fff", background: "var(--color-success)", padding: `${8 * k}px ${12 * k}px`, borderRadius: 999,
          transform: `scale(${Math.min(1, (t - done - 0.3) * 6)})` }}>✓ 6 枚まとめたよ</div>
      )}
    </div>
  );
};

const Row: React.FC<{ k: number; frame: number; at: number; fps: number; children: React.ReactNode }> = ({ k, frame, at, fps, children }) => {
  const s = spring({ frame: frame - at, fps, config: { damping: 13, stiffness: 200 } });
  return <div style={{ opacity: frame < at ? 0 : 1, transform: `translateX(${(1 - s) * 20 * k}px)`, background: "var(--color-surface-container)", borderRadius: 10 * k, padding: `${8 * k}px ${10 * k}px`,
    font: `700 ${13 * k}px/1.35 var(--font-ui)`, color: "var(--color-on-surface)" }}>{children}</div>;
};

const Memory: React.FC<{ k: number; frame: number; fps: number }> = ({ k, frame, fps }) => (
  <div style={{ display: "flex", flexDirection: "column", gap: 8 * k, padding: 12 * k }}>
    <Row k={k} frame={frame} at={8} fps={fps}>🍛 カレーは甘口派（11/28 に言ってた）</Row>
    <Row k={k} frame={frame} at={14} fps={fps}>🎤 12/13 9:00 ハッカソンの発表</Row>
    <Row k={k} frame={frame} at={20} fps={fps}>😪 夜ふかしすると、次の日ねむそう</Row>
  </div>
);

const CallCue: React.FC<{ k: number; frame: number; fps: number }> = ({ k, frame, fps }) => (
  <div style={{ display: "flex", flexDirection: "column", gap: 8 * k, padding: 12 * k }}>
    <div style={{ font: `800 ${12 * k}px/1 var(--font-ui)`, color: "#ff6f9f" }}>● 通話中　佐藤さん</div>
    <Row k={k} frame={frame} at={8} fps={fps}>💡 次は：デモの話をする</Row>
    <Row k={k} frame={frame} at={14} fps={fps}>📝 前回：「ネムの声がかわいい」と言ってた</Row>
    <Row k={k} frame={frame} at={20} fps={fps}>⏰ のこり 5 分</Row>
  </div>
);

/** Windows の通知（右下から出る） */
const Toast: React.FC<{ frame: number; fps: number; dur: number; icon: string; title: string; text: string; danger?: boolean }> = ({ frame, fps, dur, icon, title, text, danger }) => {
  if (frame < 0 || frame > dur) return null;
  const s = spring({ frame, fps, config: { damping: 14, stiffness: 160 } });
  const out = spring({ frame: frame - (dur - 10), fps, config: { damping: 20, stiffness: 200 } });
  const x = (1 - s) * 560 + (frame > dur - 10 ? out * 560 : 0);
  return (
    <div style={{ position: "absolute", right: 40, bottom: 150, width: 520, transform: `translateX(${x}px)`, display: "flex", gap: 16, alignItems: "center", padding: "18px 22px", borderRadius: 18,
      background: danger ? "#fff1f4" : "#fff", boxShadow: "0 14px 36px rgb(60 40 120 / 28%)", border: danger ? "3px solid #ff6f9f" : "3px solid rgb(98 70 201 / 14%)" }}>
      <div style={{ fontSize: 46 }}>{icon}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ font: "800 20px/1 var(--font-ui)", color: danger ? "#b42a45" : "var(--color-primary)" }}>NEMU.　{title}</div>
        <div style={{ font: "800 28px/1.3 var(--font-ui)", color: "var(--color-on-surface)" }}>{text}</div>
      </div>
    </div>
  );
};

/** おわりのロゴ */
const Logo: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => {
  if (frame < 0) return null;
  const s = spring({ frame, fps, config: { damping: 10, stiffness: 150 } });
  const tag = spring({ frame: frame - Math.round((T.bang - T.logo) * fps), fps, config: { damping: 12, stiffness: 180 } });
  return (
    <div style={{ position: "absolute", right: 150, top: 250, display: "flex", flexDirection: "column", alignItems: "center", gap: 26 }}>
      <div style={{ font: "900 230px/1 var(--font-ui)", letterSpacing: "-0.02em", background: "linear-gradient(135deg, #ff8fbf 0%, #b9a4ff 50%, #6246c9 100%)", WebkitBackgroundClip: "text", color: "transparent",
        transform: `scale(${s}) rotate(${(1 - s) * -10}deg)`, filter: "drop-shadow(0 10px 0 #fff) drop-shadow(0 16px 30px rgb(98 70 201 / 35%))" }}>NEMU.</div>
      <div style={{ font: "900 50px/1 var(--font-ui)", color: "var(--color-on-attention)", background: "var(--color-attention)", padding: "16px 34px", borderRadius: 999, border: "6px solid #fff",
        transform: `scale(${tag})`, boxShadow: "0 10px 26px rgb(60 40 120 / 25%)" }}>ネムには、ネムの「！」がある</div>
      <Sparkles frame={frame - 2} x={280} y={120} k={1.6} count={10} radius={330} seed={21} />
    </div>
  );
};
