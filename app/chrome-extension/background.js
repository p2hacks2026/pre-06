// NEMU. の Chrome 拡張：ふだんの Chrome（使う人がログインしている Chrome）に入れておくと、
// デスクトップの NEMU.（アプリ）と WebSocket（127.0.0.1 だけ）でつながり、NEMU. に頼まれたタブを
// chrome.debugger（Chrome DevTools Protocol）で読む・押す・打つ。ログインしたままのサイトを、そのまま操作できる。
//
// つなぐ先は NEMU. の `app/src-tauri/src/extension.rs`（ポートは同じ番号にする）。
// NEMU. が起動していないあいだは、30 秒ごとにつなぎ直す（chrome.alarms で Service Worker を起こす）。
// つながっているあいだは 20 秒ごとに ping を送る（Service Worker が止まらないように。Chrome 116 から、WebSocket のやりとりで止まらなくなった）。

const PORT = 47615;
const PING_EVERY = 20_000;
const RETRY_EVERY = 3_000;

/** @type {WebSocket | null} */
let socket = null;
/** debugger をつけているタブ */
const attached = new Set();

function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return;
  }
  let ws;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${PORT}/`);
  } catch {
    return;
  }
  socket = ws;
  ws.onopen = () => {
    send({ type: "hello", version: chrome.runtime.getManifest().version, userAgent: navigator.userAgent });
    badge(true);
  };
  ws.onmessage = (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    handle(message);
  };
  ws.onclose = () => {
    if (socket === ws) {
      socket = null;
    }
    badge(false);
    // NEMU. が終わったら、つけていた debugger を外す（「デバッグを開始しました」の帯を消す）
    releaseAll();
  };
  ws.onerror = () => {};
}

function send(message) {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function badge(on) {
  chrome.action.setBadgeText({ text: on ? "ON" : "" }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: "#3cc8e6" }).catch(() => {});
}

async function handle(message) {
  if (message.id === undefined) {
    return;
  }
  try {
    const result = await run(message);
    send({ id: message.id, ok: true, result: result ?? null });
  } catch (error) {
    send({ id: message.id, ok: false, error: String((error && error.message) || error) });
  }
}

/** NEMU. からの頼みを1つ行う */
async function run(m) {
  switch (m.cmd) {
    case "tabs": {
      const tabs = await chrome.tabs.query({});
      return tabs.filter((t) => t.id !== undefined && t.id >= 0).map(info);
    }
    case "tab":
      return info(await chrome.tabs.get(m.tabId));
    case "new_tab":
      return info(await newTab(m.url || "about:blank"));
    case "cdp":
      await attach(m.tabId);
      return await chrome.debugger.sendCommand({ tabId: m.tabId }, m.method, m.params || {});
    case "front": {
      const tab = await chrome.tabs.update(m.tabId, { active: true });
      const win = await chrome.windows.get(tab.windowId);
      await chrome.windows.update(tab.windowId, {
        focused: true,
        ...(win.state === "minimized" ? { state: "normal" } : {}),
      });
      return info(tab);
    }
    case "release":
      await release(m.tabId);
      return null;
    default:
      throw new Error(`知らない頼み「${m.cmd}」`);
  }
}

function info(t) {
  return {
    id: t.id,
    windowId: t.windowId,
    title: t.title || "",
    url: t.url || t.pendingUrl || "",
    active: !!t.active,
    audible: !!t.audible,
    incognito: !!t.incognito,
  };
}

/**
 * NEMU. 用の新しいタブを開く。使う人の作業のじゃまをしないよう、NEMU. 用のウィンドウ（フォーカスを取らない）に開く。
 * NEMU. 用のウィンドウがまだなければ（閉じられていれば）作る
 */
async function newTab(url) {
  const { nemuWindow } = await chrome.storage.session.get("nemuWindow");
  let tab = null;
  if (nemuWindow !== undefined) {
    try {
      await chrome.windows.get(nemuWindow);
      tab = await chrome.tabs.create({ windowId: nemuWindow, url, active: true });
    } catch {
      tab = null;
    }
  }
  if (!tab) {
    const win = await chrome.windows.create({ url, focused: false, state: "normal" });
    await chrome.storage.session.set({ nemuWindow: win.id });
    tab = win.tabs && win.tabs[0] ? win.tabs[0] : (await chrome.tabs.query({ windowId: win.id }))[0];
  }
  try {
    const group = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
    await chrome.tabGroups.update(group, { title: "NEMU.", color: "cyan" });
  } catch {
    // グループにできなくても、タブは使える
  }
  return await chrome.tabs.get(tab.id);
}

async function attach(tabId) {
  if (attached.has(tabId)) {
    return;
  }
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
  } catch (error) {
    // Service Worker が止まって起き直したときは、前の debugger がついたまま（覚えていたことだけ消えている）
    if (!String(error && error.message).includes("Another debugger is already attached")) {
      throw error;
    }
  }
  attached.add(tabId);
}

async function release(tabId) {
  attached.delete(tabId);
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    // もう外れている
  }
}

function releaseAll() {
  for (const tabId of [...attached]) {
    release(tabId);
  }
}

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId !== undefined) {
    attached.delete(source.tabId);
  }
});

// NEMU. が起動していないあいだも、30 秒ごとに Service Worker を起こしてつなぎ直す
chrome.alarms.create("nemu-connect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);

setInterval(() => {
  if (socket && socket.readyState === WebSocket.OPEN) {
    send({ type: "ping" });
  }
}, PING_EVERY);
setInterval(connect, RETRY_EVERY);
badge(false);
connect();
