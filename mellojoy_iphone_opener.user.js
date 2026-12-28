// ==UserScript==
// @name         [v0.1.2] Mellojoy iPhone 席取り補助（タブを開く係）
// @namespace    https://www.mellojoyjapan.com/
// @version      0.1.2
// @description  本体から頼まれた席タブを、タップなしで裏タブに開きます。本体と一緒にONにしてください。
// @match        https://www.mellojoyjapan.com/*
// @run-at       document-end
// @inject-into  content
// @grant        GM.openInTab
// @grant        GM_openInTab
// @noframes
// @updateURL    https://raw.githubusercontent.com/ringo350/mellojoy-iphone-bot/main/mellojoy_iphone_opener.user.js
// @downloadURL  https://raw.githubusercontent.com/ringo350/mellojoy-iphone-bot/main/mellojoy_iphone_opener.user.js
// ==/UserScript==

(function () {
  'use strict';

  const PREFIX = 'mjown:';
  const tabId = Math.random().toString(36).slice(2, 10);
  const hasGM = typeof GM !== 'undefined' && GM && typeof GM.openInTab === 'function';
  const hasLegacy = typeof GM_openInTab === 'function';
  const gmName = hasGM ? 'GM.openInTab' : hasLegacy ? 'GM_openInTab' : 'なし';
  let busy = false;

  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }
  function save(key, value) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (_) {}
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function openTab(url) {
    if (hasGM) {
      await GM.openInTab(url, true);
      return;
    }
    if (hasLegacy) {
      GM_openInTab(url, { active: false });
      return;
    }
    throw new Error('タブを開く機能が見つかりません');
  }

  async function loop() {
    const run = load('run', null);
    const active = !!(run && run.active && Date.now() < Math.max(run.releaseAt || 0, run.startedAt || 0) + 2 * 60 * 60 * 1000);
    save('opener', { at: Date.now(), gm: gmName, tab: tabId, version: '0.1.1' });

    if (active && !busy && gmName !== 'なし') {
      for (let seat = 1; seat <= 12; seat++) {
        const request = load('open:' + seat, null);
        if (!request || request.id !== run.id || Date.now() < request.at) continue;
        const opened = load('opened:' + seat, null);
        if (opened && opened.id === request.id) continue;
        // 裏タブ同士の競合を避けるため、表示中タブを優先し、少し待ってから取得する
        if (document.visibilityState !== 'visible' && Date.now() - request.at < 2500) continue;

        busy = true;
        save('opened:' + seat, { id: request.id, by: tabId, at: Date.now(), state: 'claim' });
        await sleep(150);
        const claim = load('opened:' + seat, null);
        if (claim && claim.by === tabId && claim.id === request.id) {
          try {
            await openTab(request.url);
            save('opened:' + seat, Object.assign({}, claim, { state: 'ok', doneAt: Date.now() }));
          } catch (error) {
            save('opened:' + seat, Object.assign({}, claim, {
              state: 'error',
              err: String(error && error.message || error),
            }));
          }
        }
        busy = false;
        break;
      }
    }
    setTimeout(loop, active ? 300 : 2000);
  }

  loop();
})();
