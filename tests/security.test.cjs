const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../background.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../manifest.json"), "utf8"));
function event() {
  return { listener: null, addListener(fn) { this.listener = fn; } };
}
async function fixture() {
  let stored = {};
  let calls = 0;
  let duringCapture = null;
  const tab = { id: 1, windowId: 2, active: true, url: "https://stream.example/watch", mutedInfo: { muted: false } };
  const chrome = {
    runtime: { id: "test", getURL: p => "chrome-extension://test/" + p, onInstalled: event(), onStartup: event(), onMessage: event() },
    storage: { local: { get: async () => structuredClone(stored), set: async next => { stored = structuredClone(next); } } },
    tabs: {
      get: async () => ({ ...tab }),
      query: async () => tab.active ? [{ ...tab }] : [{ id: 3, windowId: 2, active: true, url: "https://other.example" }],
      captureVisibleTab: async () => { calls++; if (duringCapture) duringCapture(); return "data:image/png;base64,AAAA"; },
      update: async (id, changes) => { tab.mutedInfo = { muted: changes.muted, reason: "extension", extensionId: "test" }; return { ...tab }; },
      onActivated: event(), onUpdated: event(), onRemoved: event()
    },
    alarms: { clear: async () => true, create: async () => {}, onAlarm: event() }
  };
  const ctx = vm.createContext({ chrome, URL, console, setTimeout, Date });
  vm.runInContext(source, ctx);
  await vm.runInContext("operationQueue", ctx);
  return { tab, chrome, run: code => vm.runInContext(code, ctx), count: () => calls, switchDuringCapture: fn => { duringCapture = fn; } };
}
test("manifest uses least privilege and blocks network connections", () => {
  assert.deepEqual(manifest.permissions, ["activeTab", "storage", "alarms"]);
  assert.equal(manifest.host_permissions, undefined);
  assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);
  assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|WebSocket|127\.0\.0\.1/);
});
test("active authorized tab can capture", async () => {
  const f = await fixture();
  const frame = await f.run("captureVisibleFromTab({id: 1, url: 'https://stream.example/watch'})");
  assert.equal(frame.tabId, 1);
  assert.equal(f.count(), 1);
});
test("inactive, unauthorized or changed-origin tab cannot capture", async () => {
  const f = await fixture();
  f.tab.active = false;
  await assert.rejects(f.run("captureVisibleFromTab({id: 1, url: 'https://stream.example/watch'})"));
  f.tab.active = true;
  f.tab.url = "https://other.example";
  await assert.rejects(f.run("captureVisibleFromTab({id: 1, url: 'https://stream.example/watch'})"));
  delete f.tab.url;
  await assert.rejects(f.run("captureVisibleFromTab({id: 1, url: 'https://stream.example/watch'})"));
  assert.equal(f.count(), 0);
});
test("tab switch during capture discards frame", async () => {
  const f = await fixture();
  f.switchDuringCapture(() => { f.tab.active = false; f.chrome.tabs.onActivated.listener(); });
  await assert.rejects(f.run("captureVisibleFromTab({id: 1, url: 'https://stream.example/watch'})"), /discarded/);
  assert.equal(f.count(), 1);
});
test("monitoring loop pauses on inactive tab without capturing", async () => {
  const f = await fixture();
  await f.run("setStoredState({...DEFAULT_STATE, monitoring:true, monitoredTabId:1, monitoredWindowId:2, monitoredOrigin:'https://stream.example'})");
  f.tab.active = false;
  await f.run("runMonitorTick()");
  assert.equal(f.count(), 0);
  assert.match((await f.run("getStoredState()")).runtime.statusMessage, /Paused/);
});
test("navigation and browser startup stop monitoring", async () => {
  const f = await fixture();
  const start = () => f.run("setStoredState({...DEFAULT_STATE, monitoring:true, monitoredTabId:1, monitoredWindowId:2, monitoredOrigin:'https://stream.example'})");
  await start();
  await f.chrome.tabs.onUpdated.listener(1, { status: "loading" });
  assert.equal((await f.run("getStoredState()")).monitoring, false);
  await start();
  await f.chrome.runtime.onStartup.listener();
  assert.equal((await f.run("getStoredState()")).monitoring, false);
});
test("messages from non-popup senders are rejected", async () => {
  const f = await fixture();
  const listener = f.chrome.runtime.onMessage.listener;
  assert.equal(listener({type:"GET_STATE"}, {id:"other",url:"chrome-extension://other/popup.html"}, () => assert.fail()), false);
  assert.equal(listener({type:"GET_STATE"}, {id:"test",url:"chrome-extension://test/debug.html"}, () => assert.fail()), false);
  await new Promise(resolve => {
    assert.equal(listener({type:"GET_STATE"},{id:"test",url:"chrome-extension://test/popup.html"}, result => { assert.equal(result.ok,true); resolve(); }), true);
  });
});
test("stop does not unmute another extension's tab", async () => {
  const f = await fixture();
  f.tab.mutedInfo = {muted:true, reason:"extension", extensionId:"other"};
  await f.run("stopMonitoring({...DEFAULT_STATE, monitoredTabId:1, runtime:{...DEFAULT_STATE.runtime,autoMuted:true}}, 'Stop')");
  assert.equal(f.tab.mutedInfo.muted, true);
});
