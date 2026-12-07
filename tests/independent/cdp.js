// Minimal Chrome DevTools Protocol client. Node built-ins only (global WebSocket, Node 22+).
// Launches headless Chrome on 127.0.0.1 with a temporary profile, background networking off, sandbox on (R34).
"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchChrome(chromePath) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "otr-indep-profile-"));
  const args = [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-background-networking", "--disable-component-update", "--disable-sync",
    "--disable-extensions", "--disable-default-apps", "--metrics-recording-only", "--mute-audio",
    "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
    `--user-data-dir=${profile}`, "about:blank",
  ];
  const proc = spawn(chromePath, args, { stdio: ["ignore", "ignore", "pipe"] });
  proc.stderr.on("data", () => {});
  const portFile = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 200 && !fs.existsSync(portFile); i++) await sleep(50);
  if (!fs.existsSync(portFile)) throw new Error("Chrome did not start (no DevToolsActivePort)");
  let lines = [];
  for (let i = 0; i < 50; i++) {
    lines = fs.readFileSync(portFile, "utf8").trim().split("\n");
    if (lines.length >= 2) break;
    await sleep(50);
  }
  const url = `ws://127.0.0.1:${lines[0]}${lines[1]}`;
  const browser = new Connection(url);
  await browser.open();
  return {
    browser,
    profile,
    async close() {
      try { await browser.send("Browser.close"); } catch (e) { /* ignore */ }
      await sleep(300);
      try { proc.kill("SIGKILL"); } catch (e) { /* ignore */ }
      try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    },
  };
}

class Connection {
  constructor(url) { this.url = url; this.id = 0; this.pending = new Map(); this.listeners = []; }
  open() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(new Error("CDP websocket error"));
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message)); else res(msg.result);
        } else if (msg.method) {
          for (const l of this.listeners) l(msg);
        }
      };
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  on(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter((x) => x !== fn); }; }
}

module.exports = { launchChrome, sleep };
