// アプリのチャット（グループの部屋）の発言。アイコン・名前・ふきだし。写真は 1 枚まで
import { Img, interpolate, spring } from "remotion";
import nelkaAvatar from "../../../app/public/nelka-avatar.png";
import nemuAvatar from "../../../app/public/nemu-avatar.png";

export type ChatItem = { at: number; who: "nemu" | "nelka" | "you"; text?: string; photo?: React.ReactNode };

export const ChatLog: React.FC<{ items: ChatItem[]; frame: number; fps: number; k: number; typing?: { at: number; to: number; who: "nemu" | "nelka" } }> = ({ items, frame, fps, k, typing }) => {
  const shown = items.filter((m) => frame >= m.at);
  const typingOn = typing && frame >= typing.at && frame < typing.to;
  return (
    <div style={{ position: "absolute", inset: 0, padding: 14 * k, display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: 10 * k, overflow: "hidden", background: "var(--color-surface)" }}>
      {shown.map((m, i) => <Message key={i} m={m} frame={frame - m.at} fps={fps} k={k} />)}
      {typingOn && <Message m={{ at: 0, who: typing!.who, text: "…" }} frame={frame - typing!.at} fps={fps} k={k} dots />}
    </div>
  );
};

const Message: React.FC<{ m: ChatItem; frame: number; fps: number; k: number; dots?: boolean }> = ({ m, frame, fps, k, dots }) => {
  const pop = spring({ frame, fps, config: { damping: 12, stiffness: 200 } });
  const mine = m.who === "you";
  const avatar = m.who === "nemu" ? nemuAvatar : nelkaAvatar;
  const color = m.who === "nemu" ? "var(--color-primary)" : "#4f6fd8";
  return (
    <div style={{ display: "flex", flexDirection: mine ? "row-reverse" : "row", gap: 8 * k, alignItems: "flex-start", transform: `translateY(${(1 - pop) * 14 * k}px) scale(${0.92 + 0.08 * pop})`, opacity: Math.min(1, pop * 1.3), transformOrigin: mine ? "100% 100%" : "0% 100%" }}>
      {!mine && <Img src={avatar} style={{ width: 34 * k, height: 34 * k, borderRadius: "50%", objectFit: "cover", background: "#fff" }} />}
      <div style={{ display: "flex", flexDirection: "column", gap: 3 * k, alignItems: mine ? "flex-end" : "flex-start", maxWidth: "78%" }}>
        {!mine && <div style={{ font: `800 ${11 * k}px/1 var(--font-ui)`, color }}>{m.who === "nemu" ? "ネム" : "ネルカ"}</div>}
        {m.text && (
          <div style={{ padding: `${8 * k}px ${12 * k}px`, borderRadius: mine ? `${16 * k}px ${4 * k}px ${16 * k}px ${16 * k}px` : `${4 * k}px ${16 * k}px ${16 * k}px ${16 * k}px`,
            background: mine ? "var(--color-primary)" : "var(--color-surface-container)", color: mine ? "#fff" : "var(--color-on-surface)", font: `700 ${14 * k}px/1.45 var(--font-ui)` }}>
            {dots ? <Dots frame={frame} k={k} /> : m.text}
          </div>
        )}
        {m.photo && <div style={{ borderRadius: 12 * k, overflow: "hidden", width: 190 * k, height: 140 * k, boxShadow: `0 ${4 * k}px ${10 * k}px rgb(60 40 120 / 18%)` }}>{m.photo}</div>}
      </div>
    </div>
  );
};

const Dots: React.FC<{ frame: number; k: number }> = ({ frame, k }) => (
  <span style={{ display: "inline-flex", gap: 4 * k, padding: `${3 * k}px 0` }}>
    {[0, 1, 2].map((i) => <span key={i} style={{ width: 7 * k, height: 7 * k, borderRadius: "50%", background: "var(--color-primary)", transform: `translateY(${Math.sin((frame - i * 4) / 4) * -3 * k}px)`, opacity: interpolate(Math.sin((frame - i * 4) / 4), [-1, 1], [0.4, 1]) }} />)}
  </span>
);

/** 焦げた目玉焼きの写真（CSS で描いた、スマホで撮ったふうの絵） */
export const BurntEgg: React.FC<{ k: number }> = ({ k }) => (
  <div style={{ position: "relative", width: "100%", height: "100%", background: "linear-gradient(160deg, #e9e2d6, #b9ad9c)" }}>
    <div style={{ position: "absolute", left: "16%", top: "8%", width: 118 * k, height: 118 * k, borderRadius: "50%", background: "radial-gradient(circle at 45% 40%, #3a3a3e 0%, #202024 70%, #111 100%)", boxShadow: `inset 0 0 0 ${7 * k}px #2a2a2e` }} />
    <div style={{ position: "absolute", left: "62%", top: "44%", width: 70 * k, height: 14 * k, borderRadius: 7 * k, background: "#2a2a2e", transform: "rotate(18deg)" }} />
    <div style={{ position: "absolute", left: "23%", top: "18%", width: 82 * k, height: 72 * k, borderRadius: "48% 52% 45% 55%", background: "radial-gradient(circle at 50% 50%, #fffaf0 30%, #c89a5a 62%, #5a3a1a 80%, #231508 100%)" }} />
    <div style={{ position: "absolute", left: "36%", top: "31%", width: 28 * k, height: 28 * k, borderRadius: "50%", background: "radial-gradient(circle at 40% 35%, #ffd15a, #f0a020 70%, #b86a10)" }} />
    {[[30, 20], [52, 60], [70, 30]].map(([x, y], i) => <div key={i} style={{ position: "absolute", left: `${x}%`, top: `${y}%`, width: 10 * k, height: 26 * k, borderRadius: "50%", background: "rgb(255 255 255 / 45%)", filter: `blur(${3 * k}px)` }} />)}
    <div style={{ position: "absolute", inset: 0, background: "radial-gradient(circle, transparent 55%, rgb(0 0 0 / 25%))" }} />
  </div>
);
