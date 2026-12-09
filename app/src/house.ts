// ---- 箱庭：ネムとネルカの家（#383、親 #337） ----
// 2LDK のマンションの 1 戸を、アイソメトリックのイラストで見せる。左奥がネムの部屋、右奥がネルカの部屋、手前が LDK と玄関、左がベランダ。
// 家の絵（昼・夜）は GPT Image、キャラのコマ（歩き・ポーズ）と手前の壁・家具のマスクは Nano Banana 3 で作った（public/house/、作り方は docs/house-art.md）。
// ネムとネルカは、バックエンドの生活シミュレーション（src-tauri/src/life/）の `life_now` と "life" のイベントに合わせて、
// 家の中の場所へ歩いていく。学校・お出かけのあいだは玄関から出ていく。昼と夜の絵は PC の時計で切り替える（夕方は混ぜる）。
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** ネムがしていること（src-tauri/src/life/sim.rs の Act と同じ名前） */
export type Act = "sleep" | "shorts" | "gacha" | "fight" | "dev" | "anime" | "eat" | "laze" | "outing";
/** `life_now` の返り値（src-tauri/src/life/sim.rs の View） */
export type LifeView = {
  act: Act;
  label: string;
  /** 寝てる・家にいる・学校・出かけてる */
  nelka: string;
  since: string;
  until: string;
  waiting: string | null;
};

// ---- 絵のデータ（public/house/house.json） ----
type Rect = { x: number; y: number; w: number; h: number };
type FrontPart = Rect & { id: string; baseY: number; ax: number; ay: number };
type HouseData = { size: [number, number]; front: FrontPart[]; sprites: Record<Who, Record<string, Rect>> };
type Who = "nemu" | "nelka";

// ---- キャラが行く場所。x・y は家の絵（1536x1024）の中の、足もと（座る・寝るときは体の下）の点 ----
type Spot = { x: number; y: number; frame: string; flip?: boolean; node: string; room: string };
const SPOTS = {
  nemuDesk: { x: 398, y: 428, frame: "desk", node: "nemuRoom", room: "nemu" },
  nemuBed: { x: 690, y: 382, frame: "sleep", node: "nemuRoom", room: "nemu" },
  nemuBedPhone: { x: 700, y: 378, frame: "phone", node: "nemuRoom", room: "nemu" },
  nemuBeanbag: { x: 515, y: 404, frame: "beanbag", node: "nemuRoom", room: "nemu" },
  sofa: { x: 565, y: 832, frame: "sofa", node: "ldk", room: "ldk" },
  diningNemu: { x: 722, y: 708, frame: "eat", node: "ldk", room: "ldk" },
  diningNelka: { x: 872, y: 662, frame: "eat", node: "kitchen", room: "ldk" },
  kitchen: { x: 908, y: 612, frame: "cook", node: "kitchen", room: "ldk" },
  nelkaDesk: { x: 962, y: 392, frame: "desk", node: "nelkaRoom", room: "nelka" },
  nelkaBed: { x: 1240, y: 388, frame: "sleep", node: "nelkaRoom", room: "nelka" },
  door: { x: 1420, y: 735, frame: "walk-fr-0", node: "entrance", room: "entrance" },
} satisfies Record<string, Spot>;

/** 歩ける床の点と、そのあいだの通り道（家の絵を見て置いた） */
const NODES: Record<string, [number, number]> = {
  nemuRoom: [520, 458],
  nemuDoor: [642, 528],
  ldk: [640, 722],
  kitchen: [880, 548],
  nelkaDoor: [1062, 502],
  nelkaRoom: [1050, 410],
  hall: [1192, 652],
  entrance: [1330, 732],
};
const EDGES: [string, string][] = [
  ["nemuRoom", "nemuDoor"],
  ["nemuDoor", "ldk"],
  ["nemuDoor", "kitchen"],
  ["ldk", "kitchen"],
  ["kitchen", "nelkaDoor"],
  ["nelkaDoor", "nelkaRoom"],
  ["nelkaDoor", "hall"],
  ["hall", "entrance"],
];

/** 点から点への通り道（幅優先でいちばん少ない点を通る） */
function nodePath(from: string, to: string): string[] {
  const prev = new Map<string, string | null>([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const here = queue.shift()!;
    if (here === to) break;
    for (const [a, b] of EDGES) {
      const next = a === here ? b : b === here ? a : null;
      if (next && !prev.has(next)) {
        prev.set(next, here);
        queue.push(next);
      }
    }
  }
  const path: string[] = [];
  for (let at: string | null | undefined = to; at; at = prev.get(at)) path.unshift(at);
  return path;
}

/** ネムの行動 → 家の中の場所。null は家にいない */
function nemuSpot(act: Act): Spot | null {
  switch (act) {
    case "sleep":
      return SPOTS.nemuBed;
    case "shorts":
      return SPOTS.nemuBedPhone;
    case "gacha":
    case "fight":
    case "dev":
      return SPOTS.nemuDesk;
    case "anime":
      return SPOTS.sofa;
    case "eat":
      return SPOTS.diningNemu;
    case "laze":
      return SPOTS.nemuBeanbag;
    case "outing":
      return null;
  }
}

/** ネルカのいるところ → 家の中の場所。ネムがごはんなら向かいに座る。夕方は台所に立つ（家事をこなす兄） */
function nelkaSpot(view: LifeView, hour: number): Spot | null {
  if (view.act === "outing") return null;
  switch (view.nelka) {
    case "寝てる":
      return SPOTS.nelkaBed;
    case "学校":
    case "出かけてる":
      return null;
  }
  if (view.act === "eat") return SPOTS.diningNelka;
  if (hour >= 17.5 && hour < 19) return SPOTS.kitchen;
  return SPOTS.nelkaDesk;
}

const NELKA_LABELS = new Map<Spot | null, string>([
  [SPOTS.kitchen, "ごはんを作ってる"],
  [SPOTS.nelkaDesk, "勉強してる"],
  [SPOTS.diningNelka, "ごはんを食べてる"],
]);

// ---- 時刻の明るさ ----
const smooth = (a: number, b: number, t: number) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
/** 0（夜）〜 1（昼）。昼の絵を重ねる濃さ */
export function daylight(hour: number) {
  return smooth(5, 7, hour) * (1 - smooth(17, 19, hour));
}
/** 朝焼け・夕焼けの強さ（0〜1） */
function glow(hour: number) {
  const bell = (c: number) => Math.max(0, 1 - Math.abs(hour - c) / 1.2);
  return Math.max(bell(6), bell(18));
}
type Rgb = [number, number, number];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as Rgb;
const css = (c: Rgb) => `rgb(${c.map(Math.round).join(",")})`;
function sky(hour: number): [string, string] {
  const d = daylight(hour);
  const g = glow(hour);
  const top = mix(mix([15, 19, 48], [120, 190, 245], d), [240, 140, 110], g * 0.6);
  const bottom = mix(mix([39, 42, 85], [205, 233, 255], d), [255, 196, 150], g * 0.7);
  return [css(top), css(bottom)];
}

// ---- 歩かせる ----
type Walker = {
  who: Who;
  name: string;
  x: number;
  y: number;
  visible: boolean;
  spot: Spot | null;
  /** 残りの通り道 */
  path: [number, number][];
  arrive: Spot | null;
  leaving: boolean;
  t: number;
  /** 歩いている向き（コマと左右の反転を決める） */
  dir: { back: boolean; flip: boolean };
  tag: HTMLElement;
  label: string;
};
const SPEED = 170; // 家の絵の px / 秒

function placeAt(w: Walker, spot: Spot) {
  w.visible = true;
  w.x = spot.x;
  w.y = spot.y;
  w.spot = spot;
}

/** いる場所から、つながっている点を通って行き先まで */
function route(w: Walker, spot: Spot) {
  const from = w.spot?.node ?? "entrance";
  const nodes = nodePath(from, spot.node).map((n) => NODES[n]);
  return [...nodes, [spot.x, spot.y] as [number, number]];
}

function goTo(w: Walker, spot: Spot | null) {
  if (spot && w.spot === spot) {
    if (!w.path.length) placeAt(w, spot);
    return;
  }
  if (!spot) {
    if (!w.visible) return;
    w.path = route(w, SPOTS.door);
    w.arrive = null;
    w.leaving = true;
    w.spot = null;
    return;
  }
  if (!w.visible) {
    // 玄関から帰ってくる
    placeAt(w, SPOTS.door);
  }
  w.path = route(w, spot);
  w.arrive = spot;
  w.leaving = false;
  w.spot = spot;
}

function stepWalker(w: Walker, dt: number) {
  w.t += dt;
  if (!w.path.length) return;
  const [tx, ty] = w.path[0];
  const dx = tx - w.x;
  const dy = ty - w.y;
  const dist = Math.hypot(dx, dy);
  const step = SPEED * dt;
  if (dist > 1) w.dir = { back: dy < 0, flip: dy < 0 ? dx > 0 : dx < 0 };
  if (dist <= step) {
    w.x = tx;
    w.y = ty;
    w.path.shift();
    if (!w.path.length) {
      if (w.leaving) w.visible = false;
      else if (w.arrive) placeAt(w, w.arrive);
    }
  } else {
    w.x += (dx / dist) * step;
    w.y += (dy / dist) * step;
  }
}

/** いま描くコマの名前と、左右を反転するか */
function frameOf(w: Walker): { frame: string; flip: boolean } {
  if (w.path.length) {
    const k = Math.floor(w.t * 7) % 4;
    return { frame: `${w.dir.back ? "walk-bl" : "walk-fr"}-${k}`, flip: w.dir.flip };
  }
  return { frame: w.spot?.frame ?? "walk-fr-0", flip: w.spot?.flip ?? false };
}

// ---- ブラウザだけで開いたとき（npm run dev）のダミーの状態 ----
const MOCK_LABELS: Record<Act, string> = {
  sleep: "寝てる",
  shorts: "ショートを見てる",
  gacha: "ガチャを回してる",
  fight: "X でレスバしてる",
  dev: "個人開発してる",
  anime: "ソファでアニメを見てる",
  eat: "ごはんを食べてる",
  laze: "ゴロゴロしてる",
  outing: "ネルカと出かけてる",
};
function mockView(act: Act, nelka: string): LifeView {
  const now = new Date();
  const later = new Date(now.getTime() + 45 * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return { act, label: MOCK_LABELS[act], nelka: act === "outing" ? "出かけてる" : nelka, since: iso(now), until: iso(later), waiting: null };
}

const hhmm = (iso: string) => iso.slice(11, 16).replace(/^0/, "");

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`${src} を読めない`));
    image.src = src;
  });
}

// ---- 画面に置く ----
export type HouseOptions = {
  /** ネムを押したとき（チャットの入力欄へ） */
  onNemuClick: () => void;
};

export async function setupHouse(container: HTMLElement, options: HouseOptions) {
  const desktop = isTauri();
  const canvas = container.querySelector<HTMLCanvasElement>(".house-canvas")!;
  const tags = container.querySelector<HTMLElement>(".house-tags")!;
  const status = container.querySelector<HTMLElement>(".house-status")!;
  const g = canvas.getContext("2d")!;

  const base = "house/";
  const [data, dayImg, nightImg, frontDay, frontNight, nemuImg, nelkaImg] = await Promise.all([
    fetch(base + "house.json").then((r) => r.json() as Promise<HouseData>),
    loadImage(base + "house-day.webp"),
    loadImage(base + "house-night.webp"),
    loadImage(base + "front-day.webp"),
    loadImage(base + "front-night.webp"),
    loadImage(base + "nemu.webp"),
    loadImage(base + "nelka.webp"),
  ]);
  const [W, H] = data.size;
  const atlas: Record<Who, HTMLImageElement> = { nemu: nemuImg, nelka: nelkaImg };

  const makeTag = (cls: string) => {
    const tag = document.createElement("div");
    tag.className = `house-tag ${cls}`;
    tag.hidden = true;
    tags.append(tag);
    return tag;
  };
  const makeWalker = (who: Who, name: string): Walker => ({
    who,
    name,
    x: 0,
    y: 0,
    visible: false,
    spot: null,
    path: [],
    arrive: null,
    leaving: false,
    t: who === "nelka" ? 0.3 : 0,
    dir: { back: false, flip: false },
    tag: makeTag(`is-${who}`),
    label: "",
  });
  const nemu = makeWalker("nemu", "ネム");
  const nelka = makeWalker("nelka", "ネルカ");

  let view: LifeView | null = null;
  let started = false;
  /** ブラウザでは、ダミーの操作で時刻を変えられる */
  let hourOverride: number | null = null;
  const hourNow = () => hourOverride ?? new Date().getHours() + new Date().getMinutes() / 60;

  function apply(next: LifeView) {
    view = next;
    const nemuTo = nemuSpot(next.act);
    const nelkaTo = nelkaSpot(next, hourNow());
    if (!started) {
      // 開いたときは、歩かずにその場所にいる
      started = true;
      for (const [w, s] of [
        [nemu, nemuTo],
        [nelka, nelkaTo],
      ] as const) {
        if (s) placeAt(w, s);
      }
    } else {
      goTo(nemu, nemuTo);
      goTo(nelka, nelkaTo);
    }
    nemu.label = next.label;
    nelka.label = NELKA_LABELS.get(nelkaTo) ?? next.nelka;
    showStatus();
  }

  function showStatus() {
    if (!view) {
      status.textContent = "";
      return;
    }
    const h = hourNow();
    const parts = [`${Math.floor(h)}:${String(Math.floor((h % 1) * 60)).padStart(2, "0")}`];
    if (view.act === "outing") parts.push(`ネムとネルカはお出かけ中（${hhmm(view.until)} ごろ帰る）`);
    else if (view.nelka === "学校") parts.push("ネルカは学校");
    else if (view.nelka === "出かけてる") parts.push("ネルカは出かけてる");
    if (view.waiting) parts.push(`${view.waiting} を Uber で待ってる`);
    status.textContent = parts.join("　");
  }

  // ---- 見る範囲：広いときは家全体、せまいときはネムのまわりに寄る。ホイールで寄る・引くを切り替えられる ----
  let zoom: "auto" | "whole" | "near" = "auto";
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      zoom = event.deltaY < 0 ? "near" : "whole";
    },
    { passive: false },
  );
  const cam = { x: W / 2, y: H / 2, w: W };
  let scale = 1;
  let offX = 0;
  let offY = 0;
  function frame(dt: number, snap: boolean) {
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    const whole = zoom === "auto" ? cw >= 640 : zoom === "whole";
    let cx = W / 2;
    let cy = H / 2;
    let want = Math.max(W, H * (cw / ch)) * 1.02;
    if (!whole) {
      const focus = nemu.visible ? [nemu.x, nemu.y - 60] : [520, 380];
      want = Math.max(560, 420 * (cw / ch));
      cx = Math.min(W - want / 2, Math.max(want / 2, focus[0]));
      cy = Math.min(H - 200, Math.max(200, focus[1]));
    }
    const k = snap ? 1 : Math.min(1, dt * 3);
    cam.x += (cx - cam.x) * k;
    cam.y += (cy - cam.y) * k;
    cam.w += (want - cam.w) * k;
    scale = (cw / cam.w) * devicePixelRatio;
    offX = canvas.width / 2 - cam.x * scale;
    offY = canvas.height / 2 - cam.y * scale;
  }

  function resize() {
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    if (!cw || !ch) return;
    canvas.width = Math.round(cw * devicePixelRatio);
    canvas.height = Math.round(ch * devicePixelRatio);
    frame(0, true);
  }
  new ResizeObserver(resize).observe(container);

  // ---- 描く ----
  function drawWalker(w: Walker) {
    const { frame: name, flip } = frameOf(w);
    const f = data.sprites[w.who][name];
    if (!f) return;
    g.save();
    g.translate(w.x, w.y);
    if (flip) g.scale(-1, 1);
    g.drawImage(atlas[w.who], f.x, f.y, f.w, f.h, -f.w / 2, -f.h, f.w, f.h);
    g.restore();
  }

  function draw() {
    const hour = hourNow();
    const day = daylight(hour);
    const [top, bottom] = sky(hour);
    const grad = g.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, top);
    grad.addColorStop(1, bottom);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = grad;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.setTransform(scale, 0, 0, scale, offX, offY);
    g.imageSmoothingQuality = "high";
    // 夜の絵の上に、昼の絵を明るさの分だけ重ねる
    g.drawImage(nightImg, 0, 0, W, H);
    if (day > 0) {
      g.globalAlpha = day;
      g.drawImage(dayImg, 0, 0, W, H);
      g.globalAlpha = 1;
    }
    // 奥から順に：手前の家具のかたまりとキャラを、床の y（下のほうが手前）で並べて描く
    type Item = { y: number; draw: () => void };
    const items: Item[] = data.front.map((p) => ({
      y: p.baseY,
      draw: () => {
        g.drawImage(frontNight, p.ax, p.ay, p.w, p.h, p.x, p.y, p.w, p.h);
        if (day > 0) {
          g.globalAlpha = day;
          g.drawImage(frontDay, p.ax, p.ay, p.w, p.h, p.x, p.y, p.w, p.h);
          g.globalAlpha = 1;
        }
      },
    }));
    for (const w of [nemu, nelka]) if (w.visible) items.push({ y: w.y, draw: () => drawWalker(w) });
    items.sort((a, b) => a.y - b.y);
    for (const item of items) item.draw();
    // 朝焼け・夕焼けの色を少し
    const warm = glow(hour);
    if (warm > 0) {
      g.globalCompositeOperation = "soft-light";
      g.fillStyle = `rgba(255,150,90,${warm * 0.45})`;
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = "source-over";
    }
  }

  // ---- 名前と、していることの札 ----
  function placeTags() {
    const placed: { x: number; y: number; w: number }[] = [];
    for (const w of [nemu, nelka]) {
      w.tag.hidden = !w.visible;
      if (!w.visible) continue;
      const f = data.sprites[w.who][frameOf(w).frame];
      const x = (w.x * scale + offX) / devicePixelRatio;
      let y = ((w.y - (f?.h ?? 150) - 4) * scale + offY) / devicePixelRatio;
      const text = `${w.name}${w.path.length ? "" : `：${w.label}`}`;
      if (w.tag.textContent !== text) w.tag.textContent = text;
      // 2 人が近いときは、札が重ならないように後の札を上にずらす
      const width = w.tag.offsetWidth;
      for (const p of placed) if (Math.abs(p.x - x) < (p.w + width) / 2 + 4 && Math.abs(p.y - y) < 26) y = p.y - 28;
      placed.push({ x, y, w: width });
      w.tag.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    }
  }

  // ---- ネムを押すとチャットへ ----
  function onNemu(event: MouseEvent) {
    if (!nemu.visible) return false;
    const rect = canvas.getBoundingClientRect();
    const hx = ((event.clientX - rect.left) * devicePixelRatio - offX) / scale;
    const hy = ((event.clientY - rect.top) * devicePixelRatio - offY) / scale;
    const f = data.sprites.nemu[frameOf(nemu).frame];
    if (!f) return false;
    return Math.abs(hx - nemu.x) < f.w / 2 && hy < nemu.y && hy > nemu.y - f.h;
  }
  canvas.addEventListener("click", (event) => {
    if (onNemu(event)) options.onNemuClick();
  });
  canvas.addEventListener("pointermove", (event) => {
    canvas.style.cursor = onNemu(event) ? "pointer" : "";
  });

  // ---- 毎フレーム。見えていないあいだは描かない ----
  let last = performance.now();
  let lastMinute = -1;
  function loop(now: number) {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!container.offsetParent || document.hidden) return;
    stepWalker(nemu, dt);
    stepWalker(nelka, dt);
    frame(dt, false);
    draw();
    placeTags();
    const minute = new Date().getMinutes();
    if (minute !== lastMinute) {
      lastMinute = minute;
      showStatus();
    }
  }
  resize();
  requestAnimationFrame(loop);

  // ---- 状態を受け取る ----
  if (desktop) {
    const load = () =>
      invoke<LifeView | null>("life_now")
        .then((v) => {
          if (v) apply(v);
          else setTimeout(load, 3000);
        })
        .catch((error) => {
          console.error(error);
          setTimeout(load, 5000);
        });
    void load();
    void listen<LifeView>("life", (event) => apply(event.payload));
  } else {
    setupMock(container, apply, (h) => {
      hourOverride = h;
      showStatus();
    });
  }
}

/** ブラウザだけで開いたとき：ネム・ネルカの状態と時刻を手で変えられるようにする（デバッグ用。アプリには出ない） */
function setupMock(container: HTMLElement, apply: (v: LifeView) => void, setHour: (h: number | null) => void) {
  const panel = document.createElement("div");
  panel.className = "house-debug";
  const actSelect = document.createElement("select");
  actSelect.setAttribute("aria-label", "ネムがしていること（ダミー）");
  for (const act of Object.keys(MOCK_LABELS) as Act[]) actSelect.add(new Option(MOCK_LABELS[act], act));
  const nelkaSelect = document.createElement("select");
  nelkaSelect.setAttribute("aria-label", "ネルカのいるところ（ダミー）");
  for (const n of ["家にいる", "寝てる", "学校", "出かけてる"]) nelkaSelect.add(new Option(`ネルカ：${n}`, n));
  const hour = document.createElement("input");
  hour.type = "range";
  hour.min = "0";
  hour.max = "24";
  hour.step = "0.25";
  hour.value = String(new Date().getHours() + new Date().getMinutes() / 60);
  hour.setAttribute("aria-label", "時刻（ダミー）");
  const auto = document.createElement("label");
  const autoBox = document.createElement("input");
  autoBox.type = "checkbox";
  auto.append(autoBox, "自動で変える");
  panel.append(actSelect, nelkaSelect, hour, auto);
  container.append(panel);

  const push = () => apply(mockView(actSelect.value as Act, nelkaSelect.value));
  actSelect.addEventListener("change", push);
  nelkaSelect.addEventListener("change", push);
  hour.addEventListener("input", () => setHour(Number(hour.value)));
  setHour(Number(hour.value));
  // 自動：6 秒ごとに行動を順に変える（歩くのを見るため）
  const order: Act[] = ["dev", "anime", "eat", "shorts", "gacha", "laze", "sleep", "outing", "fight"];
  let i = 0;
  setInterval(() => {
    if (!autoBox.checked) return;
    i = (i + 1) % order.length;
    actSelect.value = order[i];
    push();
  }, 6000);
  // 最初は「個人開発してる」、ネルカは家
  actSelect.value = "dev";
  push();
}
