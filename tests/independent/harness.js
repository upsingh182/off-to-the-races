// Page helper and tiny test runner for the independent suite. Node built-ins only.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { sleep } = require("./cdp");

// Clock pin: replaces Date so `new Date()` and `Date.now()` start at a fixed instant and tick from there.
function clockScript(isoInstant) {
  return `(() => {
    const RealDate = Date;
    const base = RealDate.parse(${JSON.stringify(isoInstant)});
    const t0 = RealDate.now();
    const now = () => base + (RealDate.now() - t0);
    class PinnedDate extends RealDate {
      constructor(...a) { if (a.length === 0) super(now()); else super(...a); }
      static now() { return now(); }
    }
    PinnedDate.parse = RealDate.parse; PinnedDate.UTC = RealDate.UTC;
    globalThis.Date = PinnedDate;
  })();`;
}

class Page {
  constructor(conn, opts) {
    this.conn = conn;
    this.opts = opts;
    this.requests = [];
    this.downloads = new Map();
    this.consoleErrors = [];
  }
  async init() {
    const { conn, opts } = this;
    const ctx = await conn.send("Target.createBrowserContext", { disposeOnDetach: true });
    this.contextId = ctx.browserContextId;
    this.downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), "otr-indep-dl-"));
    await conn.send("Browser.setDownloadBehavior", {
      behavior: "allowAndName", browserContextId: this.contextId, downloadPath: this.downloadDir, eventsEnabled: true,
    });
    const t = await conn.send("Target.createTarget", { url: "about:blank", browserContextId: this.contextId });
    this.targetId = t.targetId;
    const a = await conn.send("Target.attachToTarget", { targetId: t.targetId, flatten: true });
    this.sid = a.sessionId;
    this.off = conn.on((msg) => {
      if (msg.method === "Browser.downloadWillBegin") {
        this.downloads.set(msg.params.guid, { name: msg.params.suggestedFilename, url: msg.params.url, done: false });
      } else if (msg.method === "Browser.downloadProgress" && msg.params.state === "completed") {
        const d = this.downloads.get(msg.params.guid);
        if (d) d.done = true;
      }
      if (msg.sessionId !== this.sid) return;
      if (msg.method === "Network.requestWillBeSent") {
        this.requests.push({ url: msg.params.request.url, method: msg.params.request.method,
          headers: msg.params.request.headers, postData: msg.params.request.postData || "" });
      } else if (msg.method === "Runtime.exceptionThrown") {
        this.consoleErrors.push(String(msg.params.exceptionDetails && msg.params.exceptionDetails.text));
      }
    });
    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("Network.enable");
    await this.send("Network.setCacheDisabled", { cacheDisabled: true }); // so data-file fixtures and failures always apply
    await this.send("Emulation.setTimezoneOverride", { timezoneId: opts.timezone || "America/Vancouver" });
    if (opts.clock) await this.send("Page.addScriptToEvaluateOnNewDocument", { source: clockScript(opts.clock) });
    await this.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }); // phone width; mobile:true shifts the visual viewport and mis-aims clicks
    return this;
  }
  send(method, params = {}) { return this.conn.send(method, params, this.sid); }
  // Always a fresh document load, even when only the #fragment differs (a fragment change alone wouldn't reload).
  async goto(url) {
    try { await this.eval(() => { window.__otrStale = 1; }); } catch (e) { /* about:blank or navigating */ }
    await this.send("Page.navigate", { url });
    await sleep(50);
    let stale = false;
    try { stale = await this.eval(() => window.__otrStale === 1); } catch (e) { /* navigating */ }
    if (stale) await this.send("Page.reload", { ignoreCache: false });
    await sleep(50);
    await this.waitFor(() => document.readyState === "complete" && window.__otrStale !== 1, 10000);
    await sleep(150);
  }
  async eval(fn, ...args) {
    const expression = `(${fn.toString()})(...${JSON.stringify(args)})`;
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error("eval failed: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r.result.value;
  }
  async waitFor(fn, timeout = 5000, ...args) {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
      try { last = await this.eval(fn, ...args); if (last) return last; } catch (e) { /* page may be navigating */ }
      await sleep(50);
    }
    return last;
  }
  text() { return this.eval(() => document.body ? document.body.innerText : ""); }
  async hashGo(hash) { await this.eval((h) => { location.hash = h; }, hash); await sleep(250); }
  async click(fnFindEl, ...args) {
    // fnFindEl runs in the page and returns the element; we click its centre with real mouse events.
    const box = await this.eval((src, a) => {
      const el = (0, eval)("(" + src + ")")(...a);
      if (!el) return null;
      // "instant" so a page-level smooth-scroll style can't leave us measuring a stale position.
      el.scrollIntoView({ block: "center", behavior: "instant" });
      return true;
    }, fnFindEl.toString(), args);
    if (!box) return false;
    await sleep(60);
    const pt = await this.eval((src, a) => {
      const el = (0, eval)("(" + src + ")")(...a);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { x, y, onTarget: !!hit && (hit === el || el.contains(hit) || hit.contains(el)) };
    }, fnFindEl.toString(), args);
    if (!pt) return false;
    if (!pt.onTarget) this.missedClicks = (this.missedClicks || 0) + 1;
    const box2 = pt;
    for (const type of ["mousePressed", "mouseReleased"]) {
      await this.send("Input.dispatchMouseEvent", { type, x: box2.x, y: box2.y, button: "left", clickCount: 1 });
    }
    await sleep(200);
    return true;
  }
  async focusAndType(fnFindEl, text, commitKey = "Tab", ...args) {
    const ok = await this.eval((src, a) => {
      const el = (0, eval)("(" + src + ")")(...a);
      if (!el) return false;
      el.focus(); if (el.select) el.select();
      return true;
    }, fnFindEl.toString(), args);
    if (!ok) return false;
    // Clear then type.
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await this.send("Input.insertText", { text });
    if (commitKey) await this.key(commitKey);
    await sleep(200);
    return true;
  }
  async key(k) {
    const map = { Tab: 9, Enter: 13, Escape: 27 };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k, windowsVirtualKeyCode: map[k] || 0 });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: map[k] || 0 });
  }
  async waitDownload(timeout = 5000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      for (const [guid, d] of this.downloads) {
        if (d.done && !d.read) {
          d.read = true;
          return { name: d.name, body: fs.readFileSync(path.join(this.downloadDir, guid), "utf8") };
        }
      }
      await sleep(50);
    }
    return null;
  }
  async cookies() { const r = await this.send("Network.getCookies"); return r.cookies; }
  async close() {
    if (this.off) this.off();
    try { await this.conn.send("Target.disposeBrowserContext", { browserContextId: this.contextId }); } catch (e) { /* ignore */ }
    try { fs.rmSync(this.downloadDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

module.exports = { Page, clockScript };
