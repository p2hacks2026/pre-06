// ---- 箱庭：ネムとネルカの家（#383、親 #337） ----
// 2LDK のマンションを、ドールハウスのように正面を切った断面で見せる。左から ベランダ・ネムの部屋・LDK・ネルカの部屋・玄関。
// ネムとネルカは、バックエンドの生活シミュレーション（src-tauri/src/life/）の `life_now` と "life" のイベントに合わせて、
// 家の中の場所へ歩いていく。学校・お出かけのあいだは家にいない。ガラスごしに見える外の空と部屋の明かりは PC の時計に合わせる。
// キャラは仮の SD（図形の組み合わせ）。本物の SD の絵ができたら、makeChibi を差し替える。
import * as THREE from "three";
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

// ---- 家の形。単位はだいたい m。x が左右、y が上、z が奥（-）と手前（+） ----
const H = 2.6; // 天井の高さ
const D = 3.6; // 奥行き
const BACK = -D / 2;
const LANE = 1.0; // 部屋から部屋へ歩くときの通り道（手前寄り）

type RoomId = "veranda" | "nemu" | "ldk" | "nelka" | "entrance";
type Room = { id: RoomId; name: string; w: number; wall: number; floor: number; x0: number; x1: number };
const ROOM_LIST: Omit<Room, "x0" | "x1">[] = [
  { id: "veranda", name: "ベランダ", w: 1.6, wall: 0, floor: 0x9aa0ad },
  { id: "nemu", name: "ネムの部屋", w: 4.2, wall: 0x4e4478, floor: 0x3f3658 },
  { id: "ldk", name: "リビング", w: 6.2, wall: 0xefe6da, floor: 0xb98d63 },
  { id: "nelka", name: "ネルカの部屋", w: 3.8, wall: 0xdfe6f2, floor: 0xc9a27a },
  { id: "entrance", name: "玄関", w: 2.0, wall: 0xe8e2d6, floor: 0x8e8a86 },
];
const TOTAL_W = ROOM_LIST.reduce((sum, r) => sum + r.w, 0);
const ROOMS = {} as Record<RoomId, Room>;
{
  let x = -TOTAL_W / 2;
  for (const r of ROOM_LIST) {
    ROOMS[r.id] = { ...r, x0: x, x1: x + r.w };
    x += r.w;
  }
}
const at = (room: RoomId, dx: number) => ROOMS[room].x0 + dx;

// ---- キャラが行く場所 ----
type Pose = "stand" | "sit" | "lie";
type Spot = { x: number; y: number; z: number; pose: Pose; face: number; room: RoomId; phone?: boolean };
// face は y 軸の回転（0 で手前を向く、Math.PI で奥を向く）
const SPOTS = {
  nemuBed: { x: at("nemu", 1.05), y: 0.5, z: -1.15, pose: "lie", face: 0, room: "nemu" },
  nemuBedPhone: { x: at("nemu", 1.05), y: 0.5, z: -1.1, pose: "lie", face: 0, room: "nemu", phone: true },
  nemuDesk: { x: at("nemu", 3.15), y: 0.46, z: -0.75, pose: "sit", face: Math.PI * 0.85, room: "nemu" },
  nemuDeskPhone: { x: at("nemu", 3.15), y: 0.46, z: -0.75, pose: "sit", face: Math.PI * 0.85, room: "nemu", phone: true },
  nemuBeanbag: { x: at("nemu", 1.2), y: 0.32, z: 0.55, pose: "lie", face: 0.3, room: "nemu", phone: true },
  sofa: { x: at("ldk", 1.4), y: 0.42, z: -0.05, pose: "sit", face: Math.PI, room: "ldk" },
  diningNemu: { x: at("ldk", 3.05), y: 0.45, z: 0.15, pose: "sit", face: Math.PI / 2, room: "ldk" },
  diningNelka: { x: at("ldk", 4.65), y: 0.45, z: 0.15, pose: "sit", face: -Math.PI / 2, room: "ldk" },
  kitchen: { x: at("ldk", 5.1), y: 0, z: -0.95, pose: "stand", face: Math.PI, room: "ldk" },
  nelkaDesk: { x: at("nelka", 0.9), y: 0.46, z: -0.8, pose: "sit", face: Math.PI * 1.1, room: "nelka" },
  nelkaBed: { x: at("nelka", 2.85), y: 0.5, z: -1.15, pose: "lie", face: 0, room: "nelka" },
  door: { x: at("entrance", 1.0), y: -0.1, z: -1.2, pose: "stand", face: 0, room: "entrance" },
} satisfies Record<string, Spot>;

/** ネムの行動 → 家の中の場所。null は家にいない */
function nemuSpot(act: Act): Spot | null {
  switch (act) {
    case "sleep":
      return SPOTS.nemuBed;
    case "shorts":
      return SPOTS.nemuBedPhone;
    case "gacha":
      return SPOTS.nemuDeskPhone;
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

// ---- 時刻の明るさと空の色 ----
const smooth = (a: number, b: number, t: number) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
/** 0（夜）〜 1（昼） */
export function daylight(hour: number) {
  return smooth(5, 7, hour) * (1 - smooth(17, 19, hour));
}
/** 朝焼け・夕焼けの強さ（0〜1） */
function glow(hour: number) {
  const bell = (c: number) => Math.max(0, 1 - Math.abs(hour - c) / 1.2);
  return Math.max(bell(6), bell(18));
}
const SKY_NIGHT = new THREE.Color(0x141838);
const SKY_DAY = new THREE.Color(0x8fd0ff);
const SKY_GLOW = new THREE.Color(0xf59a6b);
function skyColor(hour: number) {
  return SKY_NIGHT.clone().lerp(SKY_DAY, daylight(hour)).lerp(SKY_GLOW, glow(hour) * 0.75);
}

// ---- 家を作る ----
function material(color: number, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0, ...extra });
}
function box(parent: THREE.Object3D, w: number, h: number, d: number, color: number | THREE.Material, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), typeof color === "number" ? material(color) : color);
  mesh.position.set(x, y + h / 2, z);
  parent.add(mesh);
  return mesh;
}
function cylinder(parent: THREE.Object3D, r: number, h: number, color: number | THREE.Material, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 16), typeof color === "number" ? material(color) : color);
  mesh.position.set(x, y + h / 2, z);
  parent.add(mesh);
  return mesh;
}

/** 奥の壁。サッシ（ガラス）があれば、そこだけ開けて外の空が見えるようにする */
function backWall(parent: THREE.Object3D, room: Room, win?: { cx: number; w: number; y0: number; y1: number }) {
  const t = 0.12;
  const z = BACK - t / 2;
  if (!win) {
    box(parent, room.w, H, t, room.wall, (room.x0 + room.x1) / 2, 0, z);
    return;
  }
  const wx0 = room.x0 + win.cx - win.w / 2;
  const wx1 = room.x0 + win.cx + win.w / 2;
  box(parent, wx0 - room.x0, H, t, room.wall, (room.x0 + wx0) / 2, 0, z);
  box(parent, room.x1 - wx1, H, t, room.wall, (wx1 + room.x1) / 2, 0, z);
  box(parent, win.w, win.y0, t, room.wall, (wx0 + wx1) / 2, 0, z);
  box(parent, win.w, H - win.y1, t, room.wall, (wx0 + wx1) / 2, win.y1, z);
  // サッシのわく
  const frame = material(0xf4f2ee);
  box(parent, win.w + 0.08, 0.05, 0.16, frame, (wx0 + wx1) / 2, win.y0 - 0.05, z);
  box(parent, win.w + 0.08, 0.05, 0.16, frame, (wx0 + wx1) / 2, win.y1, z);
  box(parent, 0.04, win.y1 - win.y0, 0.14, frame, (wx0 + wx1) / 2, win.y0, z);
}

/** 部屋のしきりの壁。手前寄りにドアの開いたところがある（そこを歩いて通る） */
function partition(parent: THREE.Object3D, x: number, color: number) {
  const t = 0.14;
  const doorZ0 = LANE - 0.45;
  const doorZ1 = LANE + 0.45;
  box(parent, t, H, doorZ0 - BACK, color, x, 0, (BACK + doorZ0) / 2);
  box(parent, t, H, D / 2 - doorZ1, color, x, 0, (doorZ1 + D / 2) / 2);
  box(parent, t, H - 2.0, doorZ1 - doorZ0, color, x, 2.0, LANE);
}

type Lamp = { light: THREE.PointLight; bulb: THREE.MeshStandardMaterial; room: RoomId; power: number };
type Built = {
  lamps: Lamp[];
  screens: THREE.MeshStandardMaterial[];
  tv: THREE.MeshStandardMaterial;
  sky: THREE.Mesh;
  city: THREE.MeshStandardMaterial;
  windowLit: THREE.MeshStandardMaterial;
};

function buildHouse(scene: THREE.Scene): Built {
  const house = new THREE.Group();
  scene.add(house);
  const lamps: Lamp[] = [];
  const screens: THREE.MeshStandardMaterial[] = [];

  // 外の空と遠くの建物（サッシのガラスごしに見える）
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(80, 40), new THREE.MeshBasicMaterial({ color: SKY_DAY }));
  sky.position.set(0, 4, -9);
  scene.add(sky);
  const city = material(0x5c6585, { roughness: 1 });
  for (let i = 0; i < 22; i++) {
    const w = 1.2 + ((i * 37) % 7) * 0.25;
    const h = 2 + ((i * 53) % 11) * 0.45;
    box(scene, w, h, 1, city, -14 + i * 1.35, -1.5, -7 - ((i * 13) % 3));
  }

  // マンションの外壁。ネムとネルカの家は最上階で、正面だけ切って中を見せる。上は屋上、下と左右はほかの家のサッシ
  const facade = material(0xd8d2c8);
  const ledge = material(0xc4bdb2);
  const F = D / 2 - 0.02; // 外壁の面
  const side = 9;
  const L = -TOTAL_W / 2 - 0.2;
  const R = TOTAL_W / 2 + 0.2;
  box(scene, side + (R - L) + side, 14, 0.1, facade, 0, -14.3, F);
  box(scene, side, H + 0.6, 0.1, facade, L - side / 2, -0.3, F);
  box(scene, side, H + 0.6, 0.1, facade, R + side / 2, -0.3, F);
  box(scene, side + (R - L) + side, 0.9, 0.1, facade, 0, H + 0.3, F);
  box(scene, side + (R - L) + side, 0.12, 0.4, ledge, 0, H + 1.2, F);
  const windowLit = material(0x2c2a35, { emissive: 0xffc77a, emissiveIntensity: 0 });
  const windowDark = material(0x56637d, { roughness: 0.4 });
  const PITCH = H + 0.3;
  for (let floor = -4; floor <= 0; floor++) {
    const y = floor * PITCH + 0.75;
    box(scene, side + (R - L) + side, 0.1, 0.35, ledge, 0, floor * PITCH - 0.3, F + 0.1);
    for (let x = -TOTAL_W / 2 - side + 0.9; x < TOTAL_W / 2 + side - 0.6; x += 2.3) {
      if (floor === 0 && x > L - 1.2 && x < R + 0.6) continue;
      const lit = (Math.abs(Math.round(x * 7 + floor * 13)) % 5) < 2;
      box(scene, 1.1, 1.15, 0.06, lit ? windowLit : windowDark, x, y, F + 0.05);
    }
  }

  // 床と天井の切り口
  const slab = material(0x3b3652, { roughness: 1 });
  box(house, TOTAL_W + 0.3, 0.3, D + 0.1, slab, 0, -0.3, 0);
  box(house, TOTAL_W + 0.3, 0.3, D + 0.1, slab, 0, H, 0);
  // 左右の外壁
  box(house, 0.2, H, D, 0xd9d4cc, -TOTAL_W / 2 - 0.1, 0, 0);
  box(house, 0.2, H, D, 0xd9d4cc, TOTAL_W / 2 + 0.1, 0, 0);

  for (const room of Object.values(ROOMS)) {
    const cx = (room.x0 + room.x1) / 2;
    const floorY = room.id === "entrance" ? -0.12 : 0;
    box(house, room.w, 0.02, D, room.floor, cx, floorY - 0.02, 0);
    if (room.id !== "veranda") {
      const lamp = new THREE.PointLight(0xffe2b8, 0, 7, 1.6);
      lamp.position.set(cx, H - 0.35, 0.2);
      house.add(lamp);
      const bulb = material(0xfff4e0, { emissive: 0xffd9a0, emissiveIntensity: 0 });
      cylinder(house, 0.28, 0.06, bulb, cx, H - 0.08, 0.2);
      lamps.push({ light: lamp, bulb, room: room.id, power: room.id === "nemu" ? 5 : 7 });
    }
  }

  // しきりの壁（ベランダとネムの部屋のあいだは外壁で、大きなサッシ）
  partition(house, ROOMS.nemu.x0, 0xd9d4cc);
  partition(house, ROOMS.ldk.x0, 0xe9e2d6);
  partition(house, ROOMS.nelka.x0, 0xe9e2d6);
  partition(house, ROOMS.entrance.x0, 0xe9e2d6);

  // ---- ベランダ ----
  {
    const r = ROOMS.veranda;
    const rail = material(0xe9edf3);
    box(house, r.w, 0.06, 0.06, rail, (r.x0 + r.x1) / 2, 1.0, BACK + 0.05);
    for (let i = 0; i <= 5; i++) box(house, 0.03, 1.0, 0.03, rail, r.x0 + 0.1 + i * ((r.w - 0.2) / 5), 0, BACK + 0.05);
    box(house, r.w, 0.06, 0.06, rail, (r.x0 + r.x1) / 2, 1.0, D / 2 - 0.05);
    // 室外機と植木
    box(house, 0.7, 0.55, 0.3, 0xcfd3d9, r.x0 + 0.45, 0, BACK + 0.35);
    cylinder(house, 0.16, 0.3, 0xb5643f, r.x0 + 1.15, 0, -0.4);
    const leaves = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), material(0x5f9d5a));
    leaves.position.set(r.x0 + 1.15, 0.55, -0.4);
    house.add(leaves);
  }

  // ---- ネムの部屋：ひきこもりのゲーミング部屋。カーテンは閉めっぱなし ----
  {
    const r = ROOMS.nemu;
    backWall(house, r, { cx: 2.1, w: 1.3, y0: 1.0, y1: 2.1 });
    // 遮光カーテン（すきまから少しだけ外が見える）
    const curtain = material(0x2a2440);
    box(house, 0.62, 1.25, 0.05, curtain, at("nemu", 1.78), 0.95, BACK + 0.08);
    box(house, 0.62, 1.25, 0.05, curtain, at("nemu", 2.46), 0.95, BACK + 0.08);
    // ベッド・ぐちゃぐちゃの毛布・枕
    box(house, 1.95, 0.3, 1.05, 0x2d2840, at("nemu", 1.05), 0, -1.17);
    box(house, 1.9, 0.14, 1.0, 0xe6dcf4, at("nemu", 1.05), 0.3, -1.17);
    const blanket = box(house, 1.2, 0.12, 1.05, 0xb79cf0, at("nemu", 1.35), 0.42, -1.12);
    blanket.rotation.y = 0.12;
    box(house, 0.5, 0.12, 0.7, 0xffffff, at("nemu", 0.32), 0.44, -1.17);
    // 棚とフィギュア
    box(house, 1.4, 0.05, 0.25, 0x2a2440, at("nemu", 1.0), 1.65, BACK + 0.13);
    [0xff7eb6, 0x8be3ff, 0xffe27a, 0xb88cff, 0x7effc4].forEach((c, i) =>
      box(house, 0.12, 0.22 + (i % 2) * 0.06, 0.1, c, at("nemu", 0.45 + i * 0.27), 1.7, BACK + 0.13),
    );
    // 机・モニター 3 枚・ゲーミングチェア
    box(house, 1.6, 0.04, 0.75, 0x1d1a2a, at("nemu", 3.2), 0.72, -1.3);
    box(house, 0.06, 0.72, 0.7, 0x1d1a2a, at("nemu", 2.45), 0, -1.3);
    box(house, 0.06, 0.72, 0.7, 0x1d1a2a, at("nemu", 3.95), 0, -1.3);
    [
      [2.68, 0x8be3ff, 0.35],
      [3.2, 0xb88cff, 0],
      [3.72, 0xff7eb6, -0.35],
    ].forEach(([dx, color, turn]) => {
      const screen = material(0x111018, { emissive: color, emissiveIntensity: 0.9 });
      screens.push(screen);
      const m = box(house, 0.5, 0.32, 0.03, screen, at("nemu", dx), 0.95, -1.5);
      m.rotation.y = turn;
      box(house, 0.04, 0.2, 0.04, 0x1d1a2a, at("nemu", dx), 0.76, -1.55);
    });
    box(house, 0.5, 0.08, 0.5, 0x3a2f5c, at("nemu", 3.15), 0.42, -0.72);
    box(house, 0.5, 0.36, 0.1, 0x6b4fc2, at("nemu", 3.15), 0.5, -0.45);
    cylinder(house, 0.04, 0.42, 0x1d1a2a, at("nemu", 3.15), 0, -0.72);
    // エナドリの缶とウーバーの袋
    [0.1, 0.3, 0.55].forEach((dx, i) => cylinder(house, 0.035, 0.12, i === 1 ? 0x8bff7a : 0x5ad1ff, at("nemu", 2.6 + dx), 0.76, -1.05));
    [0.2, 0.42].forEach((dx) => cylinder(house, 0.035, 0.12, 0x5ad1ff, at("nemu", 2.2 + dx), 0, 0.3 + dx));
    box(house, 0.35, 0.3, 0.25, 0xc99a62, at("nemu", 3.85), 0, 0.85);
    // ビーズクッション
    const beanbag = new THREE.Mesh(new THREE.SphereGeometry(0.45, 18, 12), material(0x7d63c9));
    beanbag.scale.set(1.2, 0.5, 1);
    beanbag.position.set(at("nemu", 1.2), 0.18, 0.55);
    house.add(beanbag);
    // 天井のふちの LED テープ
    box(house, r.w - 0.2, 0.03, 0.03, material(0xff7eb6, { emissive: 0xff5ca8, emissiveIntensity: 1.2 }), (r.x0 + r.x1) / 2, H - 0.06, BACK + 0.05);
  }

  // ---- LDK：左にソファとテレビ、真ん中にダイニング、右に台所 ----
  const tv = material(0x0e0e14, { emissive: 0x6fa8ff, emissiveIntensity: 0 });
  {
    const r = ROOMS.ldk;
    backWall(house, r, { cx: 3.1, w: 1.5, y0: 0.9, y1: 2.15 });
    // テレビ台とテレビ
    box(house, 1.6, 0.38, 0.4, 0x8a6a4c, at("ldk", 1.4), 0, BACK + 0.22);
    box(house, 1.3, 0.72, 0.05, tv, at("ldk", 1.4), 0.52, BACK + 0.2);
    // ソファ（奥のテレビを向く）とラグ
    box(house, 2.6, 0.01, 1.6, 0xd6c2e8, at("ldk", 1.4), 0, -0.3);
    box(house, 1.7, 0.4, 0.7, 0x7a8fb8, at("ldk", 1.4), 0, 0.05);
    box(house, 1.7, 0.45, 0.18, 0x6c80a8, at("ldk", 1.4), 0.38, 0.35);
    box(house, 0.18, 0.55, 0.7, 0x6c80a8, at("ldk", 0.55), 0, 0.05);
    box(house, 0.18, 0.55, 0.7, 0x6c80a8, at("ldk", 2.25), 0, 0.05);
    // ダイニングテーブルといす 2 つ
    box(house, 1.1, 0.04, 0.8, 0xc49a6c, at("ldk", 3.85), 0.72, 0.15);
    for (const dx of [-0.48, 0.48]) for (const dz of [-0.32, 0.32]) box(house, 0.05, 0.72, 0.05, 0x9c7a55, at("ldk", 3.85 + dx), 0, 0.15 + dz);
    for (const [dx, back] of [
      [3.05, -0.2],
      [4.65, 0.2],
    ]) {
      box(house, 0.42, 0.05, 0.42, 0xa57f58, at("ldk", dx), 0.42, 0.15);
      box(house, 0.05, 0.5, 0.42, 0xa57f58, at("ldk", dx + back), 0.45, 0.15);
    }
    // 台所：調理台・コンロ・冷蔵庫・換気扇
    box(house, 1.6, 0.88, 0.62, 0xf3f0ea, at("ldk", 5.05), 0, BACK + 0.32);
    box(house, 1.62, 0.04, 0.64, 0x9aa3ad, at("ldk", 5.05), 0.88, BACK + 0.32);
    box(house, 0.5, 0.02, 0.4, 0x2a2a30, at("ldk", 5.3), 0.92, BACK + 0.32);
    box(house, 0.7, 0.3, 0.4, 0xd8dbe0, at("ldk", 5.3), 1.75, BACK + 0.22);
    box(house, 0.6, 1.75, 0.65, 0xe9ecf1, at("ldk", 5.85), 0, -0.6);
    // ダイニングのつり下げの明かり
    box(house, 0.02, 0.7, 0.02, 0x333333, at("ldk", 3.85), H - 0.7, 0.15);
  }

  // ---- ネルカの部屋：片づいた優等生の部屋 ----
  {
    const r = ROOMS.nelka;
    backWall(house, r, { cx: 1.95, w: 1.2, y0: 1.0, y1: 2.1 });
    // 机・ノート PC・本・いす
    box(house, 1.2, 0.04, 0.6, 0xd9c3a0, at("nelka", 0.85), 0.72, -1.4);
    box(house, 0.05, 0.72, 0.55, 0xb89d77, at("nelka", 0.28), 0, -1.4);
    box(house, 0.05, 0.72, 0.55, 0xb89d77, at("nelka", 1.42), 0, -1.4);
    const laptop = box(house, 0.38, 0.24, 0.02, material(0x3a3f55, { emissive: 0x9fb8ff, emissiveIntensity: 0.6 }), at("nelka", 0.85), 0.77, -1.55);
    laptop.rotation.x = -0.25;
    screens.push(laptop.material as THREE.MeshStandardMaterial);
    box(house, 0.38, 0.02, 0.26, 0x3a3f55, at("nelka", 0.85), 0.76, -1.38);
    [0x5b7bd5, 0xd56b5b, 0x5bb58f, 0xe0b04a].forEach((c, i) => box(house, 0.06, 0.24, 0.18, c, at("nelka", 0.4 + i * 0.07), 0.76, -1.55));
    box(house, 0.42, 0.05, 0.42, 0x6d7fa8, at("nelka", 0.9), 0.42, -0.8);
    box(house, 0.42, 0.5, 0.05, 0x6d7fa8, at("nelka", 0.9), 0.45, -0.6);
    // 本棚
    box(house, 0.3, 1.8, 0.35, 0xb89d77, at("nelka", 0.2), 0, -0.4);
    for (let s = 0; s < 4; s++)
      for (let b = 0; b < 4; b++) box(house, 0.22, 0.28, 0.05, [0x5b7bd5, 0xd56b5b, 0x5bb58f, 0xe0b04a][(s + b) % 4], at("nelka", 0.2), 0.12 + s * 0.42, -0.53 + b * 0.075);
    // きちんとしたベッド
    box(house, 1.95, 0.3, 1.0, 0x9c8160, at("nelka", 2.85), 0, -1.2);
    box(house, 1.9, 0.14, 0.95, 0xf4f4f7, at("nelka", 2.85), 0.3, -1.2);
    box(house, 1.35, 0.06, 0.97, 0x3d4f8f, at("nelka", 3.1), 0.44, -1.2);
    box(house, 0.45, 0.1, 0.65, 0xffffff, at("nelka", 2.08), 0.44, -1.2);
  }

  // ---- 玄関：ドア・くつ箱・くつ・かさ ----
  {
    const r = ROOMS.entrance;
    backWall(house, r);
    box(house, 0.95, 2.05, 0.06, 0x6f5a8a, at("entrance", 1.0), -0.12, BACK + 0.04);
    cylinder(house, 0.03, 0.03, 0xd9c27a, at("entrance", 1.35), 0.95, BACK + 0.1);
    box(house, 0.45, 1.1, 0.35, 0xc9b28f, at("entrance", 0.25), -0.12, -0.6);
    box(house, 0.22, 0.08, 0.1, 0x5b7bd5, at("entrance", 0.8), -0.12, 0.3);
    box(house, 0.22, 0.08, 0.1, 0xf2f2f2, at("entrance", 1.1), -0.12, 0.45);
    cylinder(house, 0.02, 0.75, 0x7fb0d9, at("entrance", 1.7), -0.12, -1.3);
    // 上がりかまち
    box(house, 0.25, 0.12, D, 0xb9a487, ROOMS.entrance.x0 + 0.12, -0.12, 0);
  }

  return { lamps, screens, tv, sky, city, windowLit };
}

// ---- 仮の SD キャラ（頭の大きいちびキャラ）。本物の絵ができたら差し替える ----
type Chibi = {
  root: THREE.Group;
  body: THREE.Group;
  legL: THREE.Object3D;
  legR: THREE.Object3D;
  phone: THREE.Object3D;
  head: THREE.Object3D;
};
function makeChibi(look: { hair: number; hair2: number; clothes: number; skin: number; extra?: (body: THREE.Group) => void }): Chibi {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const skin = material(look.skin);
  // 足
  const legs = [-0.07, 0.07].map((x) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.24, 0);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.14, 4, 8), material(0x2b2738));
    leg.position.y = -0.12;
    pivot.add(leg);
    body.add(pivot);
    return pivot;
  });
  // 胴（パーカー）
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.16, 6, 12), material(look.clothes));
  torso.position.y = 0.42;
  body.add(torso);
  // 頭
  const head = new THREE.Group();
  head.position.y = 0.8;
  body.add(head);
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.27, 24, 18), skin);
  head.add(face);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.62), material(look.hair));
  hair.position.y = 0.03;
  hair.rotation.x = -0.25;
  head.add(hair);
  const tail = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), material(look.hair2));
  tail.scale.set(1.1, 1.2, 0.8);
  tail.position.set(0, -0.06, -0.12);
  head.add(tail);
  for (const x of [-0.09, 0.09]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), material(0x2a1f45));
    eye.scale.set(1, 1.4, 0.6);
    eye.position.set(x, -0.02, 0.25);
    head.add(eye);
  }
  // スマホ（手に持つ）
  const phone = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.015), material(0x111111, { emissive: 0x9fd8ff, emissiveIntensity: 0.8 }));
  phone.position.set(0, 0.5, 0.2);
  phone.rotation.x = -0.5;
  body.add(phone);
  look.extra?.(body);
  // 足もとの影
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.28, 20),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.01;
  shadow.name = "shadow";
  root.add(shadow);
  root.scale.setScalar(1.45);
  return { root, body, legL: legs[0], legR: legs[1], phone, head };
}

const makeNemu = () => makeChibi({ hair: 0xe3d4fa, hair2: 0xc8b2f2, clothes: 0x6e5ba1, skin: 0xfbe6dc });
const makeNelka = () =>
  makeChibi({
    hair: 0x6f6be0,
    hair2: 0x5a8ee8,
    clothes: 0x2f3568,
    skin: 0xfbe6dc,
    extra(body) {
      // 月と星のブランケットのケープと、雲のネックピロー
      const cape = new THREE.Mesh(new THREE.ConeGeometry(0.27, 0.42, 16, 1, true), material(0x283a7a, { side: THREE.DoubleSide }));
      cape.position.y = 0.4;
      body.add(cape);
      const pillow = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.06, 8, 16), material(0xf4f6ff));
      pillow.rotation.x = Math.PI / 2;
      pillow.position.y = 0.6;
      body.add(pillow);
    },
  });

// ---- 歩かせる ----
type Walker = {
  name: string;
  chibi: Chibi;
  /** いまの場所（家にいないなら null） */
  spot: Spot | null;
  /** 残りの通り道 */
  path: THREE.Vector3[];
  /** 着いたらどうなるか（座る・寝る、または家から出る） */
  arrive: Spot | null;
  leaving: boolean;
  walkT: number;
  tag: HTMLElement;
  label: string;
};
const SPEED = 1.8;

function placeAt(w: Walker, spot: Spot) {
  w.chibi.root.visible = true;
  w.chibi.root.position.set(spot.x, spot.y, spot.z);
  w.chibi.root.rotation.y = spot.face;
  setPose(w, spot.pose, spot.phone ?? false);
}

function setPose(w: Walker, pose: Pose, phone: boolean) {
  const { body, legL, legR, root } = w.chibi;
  body.rotation.set(0, 0, 0);
  body.position.set(0, 0, 0);
  legL.rotation.x = legR.rotation.x = 0;
  const shadow = root.getObjectByName("shadow")!;
  shadow.visible = pose === "stand";
  if (pose === "sit") {
    legL.rotation.x = legR.rotation.x = -Math.PI / 2;
    body.position.y = -0.24;
  } else if (pose === "lie") {
    body.rotation.z = Math.PI / 2;
    body.rotation.y = 0;
    body.position.set(0.35, 0.05, 0);
  }
  w.chibi.phone.visible = phone;
}

/** 通り道：いまの場所 → 手前の通り道 → 行き先の部屋の前 → 行き先 */
function route(from: THREE.Vector3, to: { x: number; y: number; z: number }) {
  const lane = (x: number) => new THREE.Vector3(x, 0, LANE);
  return [lane(from.x), lane(to.x), new THREE.Vector3(to.x, to.y, to.z)];
}

function goTo(w: Walker, spot: Spot | null) {
  const same = spot && w.spot && spot.x === w.spot.x && spot.z === w.spot.z && spot.pose === w.spot.pose;
  if (same) {
    w.spot = spot;
    if (!w.path.length) placeAt(w, spot);
    return;
  }
  if (!spot) {
    if (!w.spot && !w.path.length) {
      w.chibi.root.visible = false;
      return;
    }
    // 玄関から出ていく
    w.path = route(w.chibi.root.position, SPOTS.door);
    w.arrive = null;
    w.leaving = true;
    w.spot = null;
  } else {
    if (!w.chibi.root.visible) {
      // 玄関から帰ってくる
      placeAt(w, SPOTS.door);
    }
    w.path = route(w.chibi.root.position, spot);
    w.arrive = spot;
    w.leaving = false;
    w.spot = spot;
  }
  setPose(w, "stand", false);
}

function stepWalker(w: Walker, dt: number) {
  const root = w.chibi.root;
  if (!w.path.length) {
    // その場の小さな動き（息・ゆれ）
    w.walkT += dt;
    w.chibi.head.position.y = 0.8 + Math.sin(w.walkT * 2) * 0.006;
    return;
  }
  const target = w.path[0];
  const delta = target.clone().sub(root.position);
  const flat = new THREE.Vector3(delta.x, 0, delta.z);
  const dist = delta.length();
  const step = SPEED * dt;
  if (flat.lengthSq() > 1e-4) {
    const angle = Math.atan2(flat.x, flat.z);
    let diff = angle - root.rotation.y;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    root.rotation.y += diff * Math.min(1, dt * 10);
  }
  if (dist <= step) {
    root.position.copy(target);
    w.path.shift();
    if (!w.path.length) {
      if (w.leaving) root.visible = false;
      else if (w.arrive) placeAt(w, w.arrive);
    }
  } else {
    root.position.addScaledVector(delta.normalize(), step);
  }
  w.walkT += dt;
  const swing = Math.sin(w.walkT * 12) * 0.6;
  w.chibi.legL.rotation.x = swing;
  w.chibi.legR.rotation.x = -swing;
  w.chibi.body.position.y = Math.abs(Math.sin(w.walkT * 12)) * 0.04;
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
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return { act, label: MOCK_LABELS[act], nelka: act === "outing" ? "出かけてる" : nelka, since: iso(now), until: iso(later), waiting: null };
}

const hhmm = (iso: string) => iso.slice(11, 16).replace(/^0/, "");

// ---- 画面に置く ----
export type HouseOptions = {
  /** ネムを押したとき（チャットの入力欄へ） */
  onNemuClick: () => void;
};

export function setupHouse(container: HTMLElement, options: HouseOptions) {
  const desktop = isTauri();
  const canvas = container.querySelector<HTMLCanvasElement>(".house-canvas")!;
  const tags = container.querySelector<HTMLElement>(".house-tags")!;
  const status = container.querySelector<HTMLElement>(".house-status")!;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  // 少し上から見下ろす（ドールハウスを前から見る角度）
  const camDir = new THREE.Vector3(0, 0.2, 1).normalize();

  const hemi = new THREE.HemisphereLight(0xdde6ff, 0x4a3f55, 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.position.set(-6, 8, 6);
  scene.add(sun);
  const built = buildHouse(scene);
  const deskGlow = new THREE.PointLight(0x9fc8ff, 0, 3.5, 1.5);
  deskGlow.position.set(at("nemu", 3.2), 1.1, -0.9);
  scene.add(deskGlow);
  const tvGlow = new THREE.PointLight(0x8fb4ff, 0, 4, 1.5);
  tvGlow.position.set(at("ldk", 1.4), 0.9, -1.1);
  scene.add(tvGlow);

  const makeTag = (cls: string) => {
    const tag = document.createElement("div");
    tag.className = `house-tag ${cls}`;
    tag.hidden = true;
    tags.append(tag);
    return tag;
  };
  const nemu: Walker = { name: "ネム", chibi: makeNemu(), spot: null, path: [], arrive: null, leaving: false, walkT: 0, tag: makeTag("is-nemu"), label: "" };
  const nelka: Walker = { name: "ネルカ", chibi: makeNelka(), spot: null, path: [], arrive: null, leaving: false, walkT: 1, tag: makeTag("is-nelka"), label: "" };
  for (const w of [nemu, nelka]) {
    w.chibi.root.visible = false;
    scene.add(w.chibi.root);
  }

  let view: LifeView | null = null;
  /** ブラウザでは、ダミーの操作で時刻を変えられる */
  let hourOverride: number | null = null;
  const hourNow = () => hourOverride ?? new Date().getHours() + new Date().getMinutes() / 60;

  function apply(next: LifeView) {
    view = next;
    const hour = hourNow();
    const firstTime = !nemu.chibi.root.visible && !nemu.path.length && !nelka.chibi.root.visible;
    const nemuTo = nemuSpot(next.act);
    const nelkaTo = nelkaSpot(next, hour);
    if (firstTime) {
      // 開いたときは、歩かずにその場所にいる
      for (const [w, s] of [
        [nemu, nemuTo],
        [nelka, nelkaTo],
      ] as const) {
        w.spot = s;
        if (s) placeAt(w, s);
        else w.chibi.root.visible = false;
      }
    } else {
      goTo(nemu, nemuTo);
      goTo(nelka, nelkaTo);
    }
    nemu.label = next.label;
    const nelkaLabels = new Map<Spot | null, string>([
      [SPOTS.kitchen, "ごはんを作ってる"],
      [SPOTS.nelkaDesk, "勉強してる"],
      [SPOTS.diningNelka, "ごはんを食べてる"],
    ]);
    nelka.label = nelkaLabels.get(nelkaTo) ?? next.nelka;
    showStatus();
  }

  function showStatus() {
    if (!view) {
      status.textContent = "";
      return;
    }
    const parts: string[] = [];
    const h = hourNow();
    parts.push(`${Math.floor(h)}:${String(Math.floor((h % 1) * 60)).padStart(2, "0")}`);
    if (view.act === "outing") parts.push(`ネムとネルカはお出かけ中（${hhmm(view.until)} ごろ帰る）`);
    else if (view.nelka === "学校") parts.push("ネルカは学校");
    else if (view.nelka === "出かけてる") parts.push("ネルカは出かけてる");
    if (view.waiting) parts.push(`${view.waiting} を Uber で待ってる`);
    status.textContent = parts.join("　");
  }

  // ---- 時刻で明かりを変える ----
  function light() {
    const hour = hourNow();
    const day = daylight(hour);
    const sky = skyColor(hour);
    (built.sky.material as THREE.MeshBasicMaterial).color.copy(sky);
    scene.background = sky.clone().multiplyScalar(0.55);
    built.windowLit.emissiveIntensity = (1 - day) * 1.1;
    built.city.color.copy(sky.clone().multiplyScalar(0.55).lerp(new THREE.Color(0x2a2f48), 0.5));
    hemi.intensity = 0.55 + 0.9 * day;
    hemi.color.set(0xdde6ff).lerp(new THREE.Color(0xffc9a0), glow(hour) * 0.6);
    sun.intensity = 0.25 + 1.1 * day;
    sun.color.set(0xffffff).lerp(new THREE.Color(0xffa36b), glow(hour) * 0.7);
    const awake = (w: Walker, room: RoomId) => w.chibi.root.visible && w.spot?.room === room && w.spot.pose !== "lie";
    const someoneHome = nemu.chibi.root.visible || nelka.chibi.root.visible;
    for (const lamp of built.lamps) {
      let on = (awake(nemu, lamp.room) || awake(nelka, lamp.room)) && day < 0.7;
      // 夜に家にいるなら、リビングはつけておく
      if (lamp.room === "ldk" && someoneHome && day < 0.3 && view?.nelka !== "寝てる") on = true;
      // ネムはモニターの明かりだけで過ごす（夜中に部屋の電気はつけない）
      if (lamp.room === "nemu" && hour >= 0 && hour < 5) on = false;
      const target = on ? lamp.power * (1 - day * 0.6) : 0;
      lamp.light.intensity += (target - lamp.light.intensity) * 0.1;
      lamp.bulb.emissiveIntensity = lamp.light.intensity > 0.3 ? 1 : 0;
    }
    const atDesk = nemu.chibi.root.visible && !nemu.path.length && (nemu.spot === SPOTS.nemuDesk || nemu.spot === SPOTS.nemuDeskPhone);
    deskGlow.intensity += ((atDesk ? 3 : 0.6) - deskGlow.intensity) * 0.1;
    const watching = nemu.spot === SPOTS.sofa && !nemu.path.length;
    tvGlow.intensity += ((watching ? 3 : 0) - tvGlow.intensity) * 0.1;
    built.tv.emissiveIntensity = watching ? 0.8 + Math.sin(performance.now() / 300) * 0.15 : 0;
  }

  // ---- カメラ：広いときは家全体、せまいときはネムのいる部屋に寄る。ホイールで寄る・引くを切り替えられる ----
  let zoom: "auto" | "whole" | "room" = "auto";
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      zoom = event.deltaY < 0 ? "room" : "whole";
    },
    { passive: false },
  );
  const camCenter = new THREE.Vector3(0, H / 2, 0);
  let camWidth = TOTAL_W + 1;
  function frame(dt: number, snap: boolean) {
    const width = container.clientWidth;
    const height = container.clientHeight;
    const aspect = width / Math.max(1, height);
    const whole = zoom === "auto" ? width >= 640 : zoom === "whole";
    let cx = 0;
    let wantW = TOTAL_W + 0.8;
    let wantH = H + 1.4;
    if (!whole) {
      const focus = nemu.chibi.root.visible ? nemu.chibi.root.position.x : at("nemu", ROOMS.nemu.w / 2);
      const room = Object.values(ROOMS).find((r) => focus >= r.x0 && focus < r.x1) ?? ROOMS.nemu;
      cx = (room.x0 + room.x1) / 2;
      wantW = room.w + 0.8;
      wantH = H + 1.2;
    }
    // 横と縦の両方が入る広さ
    const viewW = Math.max(wantW, wantH * aspect);
    const k = snap ? 1 : Math.min(1, dt * 3);
    camCenter.x += (cx - camCenter.x) * k;
    camWidth += (viewW - camWidth) * k;
    const halfW = camWidth / 2;
    const halfH = halfW / aspect;
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.position.copy(camCenter).addScaledVector(camDir, 30);
    camera.lookAt(camCenter);
    camera.updateProjectionMatrix();
  }

  function resize() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    frame(0, true);
  }
  new ResizeObserver(resize).observe(container);

  // ---- 名前と、していることの札 ----
  const project = new THREE.Vector3();
  function placeTags() {
    const placed: { x: number; y: number; w: number }[] = [];
    for (const w of [nemu, nelka]) {
      const show = w.chibi.root.visible;
      w.tag.hidden = !show;
      if (!show) continue;
      w.chibi.head.getWorldPosition(project);
      project.y += 0.55;
      project.project(camera);
      const x = (project.x * 0.5 + 0.5) * container.clientWidth;
      let y = (-project.y * 0.5 + 0.5) * container.clientHeight;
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
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  canvas.addEventListener("click", (event) => {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    if (nemu.chibi.root.visible && raycaster.intersectObject(nemu.chibi.root, true).length) options.onNemuClick();
  });
  canvas.addEventListener("pointermove", (event) => {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    canvas.style.cursor = nemu.chibi.root.visible && raycaster.intersectObject(nemu.chibi.root, true).length ? "pointer" : "";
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
    for (const screen of built.screens) screen.emissiveIntensity = 0.75 + Math.sin(now / 900 + screen.id) * 0.1;
    light();
    frame(dt, false);
    renderer.render(scene, camera);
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
