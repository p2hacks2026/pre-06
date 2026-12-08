// ふだんの Chrome のタブ（`tab.rs`）で、ページの中の押せるもの・入れられるものを読む。DevTools Protocol の Runtime.evaluate で動かす。
// 見えているもの（ページの表示の範囲に入っていて、手前のものに隠れていないもの）だけを、ページの上から順に返す。
// 読んだものは window.__nemuItems に残し、押す・入れるときに番号で使う（`tab.rs` の PRESS など）。
// 同じオリジンの iframe と、開いた Shadow DOM の中も読む。
(() => {
  const MAX = 150;
  const SELECTOR = [
    "a[href]", "button", "input:not([type=hidden])", "textarea", "select", "summary",
    "[role=button]", "[role=link]", "[role=tab]", "[role=menuitem]", "[role=menuitemcheckbox]", "[role=menuitemradio]",
    "[role=option]", "[role=checkbox]", "[role=radio]", "[role=switch]", "[role=combobox]", "[role=textbox]",
    "[role=searchbox]", "[role=treeitem]", "[contenteditable=''], [contenteditable=true]", "[onclick]",
  ].join(",");

  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

  function kind(el) {
    const tag = el.tagName.toLowerCase();
    const role = (el.getAttribute("role") || "").toLowerCase();
    const type = (el.getAttribute("type") || "text").toLowerCase();
    if (role === "link" || (tag === "a" && !role)) return "link";
    if (role === "tab") return "tab";
    if (role.startsWith("menuitem")) return "menuitem";
    if (role === "option") return "listitem";
    if (role === "treeitem") return "treeitem";
    if (role === "checkbox" || role === "switch" || (tag === "input" && type === "checkbox")) return "checkbox";
    if (role === "radio" || (tag === "input" && type === "radio")) return "radio";
    if (role === "combobox" || tag === "select") return "combobox";
    if (tag === "input" && ["button", "submit", "reset", "image", "file", "color"].includes(type)) return "button";
    if (tag === "input" || tag === "textarea" || role === "textbox" || role === "searchbox" || el.isContentEditable) {
      return "textbox";
    }
    return "button";
  }

  function name(el) {
    const label = el.getAttribute("aria-label");
    if (label && clean(label)) return clean(label);
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const text = by
        .split(/\s+/)
        .map((id) => el.ownerDocument.getElementById(id))
        .filter(Boolean)
        .map((e) => e.innerText || e.textContent)
        .join(" ");
      if (clean(text)) return clean(text);
    }
    const tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") {
      const labels = el.labels ? [...el.labels].map((l) => l.innerText).join(" ") : "";
      if (clean(labels)) return clean(labels);
      if (["button", "submit", "reset"].includes((el.type || "").toLowerCase()) && clean(el.value)) return clean(el.value);
      if (clean(el.placeholder)) return clean(el.placeholder);
      // 選ぶ欄の中の文字は、選択肢を全部つなげたものなので、名前にしない（いま選んでいるものは value に出す）
      if (tag === "select") return clean(el.title);
    }
    const text = clean(el.innerText || el.textContent);
    if (text) return text.slice(0, 120);
    if (clean(el.title)) return clean(el.title);
    const img = el.querySelector && el.querySelector("img[alt], svg title");
    if (img) return clean(img.getAttribute("alt") || img.textContent);
    if (clean(el.getAttribute("placeholder"))) return clean(el.getAttribute("placeholder"));
    return "";
  }

  function value(el, k) {
    if (k === "textbox") {
      return el.isContentEditable && !("value" in el) ? clean(el.innerText).slice(0, 200) : String(el.value ?? "");
    }
    if (k === "combobox" && el.tagName.toLowerCase() === "select") {
      const o = el.selectedOptions && el.selectedOptions[0];
      return o ? clean(o.text) : "";
    }
    if (k === "checkbox" || k === "radio") {
      const on = el.checked ?? el.getAttribute("aria-checked") === "true";
      return on ? "オン" : "オフ";
    }
    return null;
  }

  // iframe の中のものは、iframe の位置ぶんずらす
  function offset(doc) {
    let x = 0;
    let y = 0;
    let win = doc.defaultView;
    while (win && win.frameElement) {
      const r = win.frameElement.getBoundingClientRect();
      x += r.left + win.frameElement.clientLeft;
      y += r.top + win.frameElement.clientTop;
      win = win.parent;
    }
    return [x, y];
  }

  // 押せるもの・入れられるものを、ページの上から順に集める（Shadow DOM・同じオリジンの iframe の中も）
  const found = [];
  function collect(root) {
    for (const el of root.querySelectorAll(SELECTOR)) found.push(el);
    for (const host of root.querySelectorAll("*")) {
      if (host.shadowRoot) collect(host.shadowRoot);
      if (host.tagName === "IFRAME") {
        try {
          if (host.contentDocument) collect(host.contentDocument);
        } catch {
          // ちがうオリジンの iframe は読めない
        }
      }
    }
  }
  collect(document);

  const view = { w: innerWidth, h: innerHeight };
  const items = [];
  const seen = new Set();
  for (const el of found) {
    if (items.length >= MAX) break;
    if (seen.has(el)) continue;
    seen.add(el);
    if (el.disabled) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const [ox, oy] = offset(el.ownerDocument);
    const x = ox + r.left + r.width / 2;
    const y = oy + r.top + r.height / 2;
    if (x < 0 || y < 0 || x > view.w || y > view.h) continue;
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none") continue;
    // 手前のもの（ダイアログなど）に隠れていないか（Shadow DOM の中のものは、その Shadow DOM の中で調べる）
    const root = el.getRootNode();
    const hit = (root.elementFromPoint ? root : el.ownerDocument).elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const labelled = el.labels && [...el.labels].some((l) => l.contains(hit));
    if (hit && hit !== el && !el.contains(hit) && !hit.contains(el) && !labelled) continue;
    const k = kind(el);
    const n = name(el);
    const v = value(el, k);
    if (!n && !v && k !== "textbox") continue;
    items.push({ el, kind: k, name: n, value: v, x, y });
  }
  window.__nemuItems = items.map((i) => i.el);
  return {
    title: document.title,
    url: location.href,
    dpr: devicePixelRatio,
    screenX,
    screenY,
    chromeTop: Math.max(0, outerHeight - innerHeight),
    width: innerWidth,
    height: innerHeight,
    items: items.map(({ kind, name, value, x, y }) => ({ kind, name, value, x, y })),
  };
})()
