// ==UserScript==
// @name         Mellojoy iPhone 席取り補助（タブを開く係）
// @namespace    https://www.mellojoyjapan.com/
// @version      1.28.0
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
  const VERSION = '1.28.0';
  const tabId = Math.random().toString(36).slice(2, 10);
  const hasGM = typeof GM !== 'undefined' && GM && typeof GM.openInTab === 'function';
  const hasLegacy = typeof GM_openInTab === 'function';
  const gmName = hasGM ? 'GM.openInTab' : hasLegacy ? 'GM_openInTab' : 'なし';
  let busy = false;

  // ウィンドウ側のタブでは開く係をしない。リダイレクトでURLの印が消えても sessionStorage の印で判定する。
  const params = new URLSearchParams(location.search);
  let seatMarker = null;
  try { seatMarker = JSON.parse(sessionStorage.getItem(PREFIX + 'seatTab') || 'null'); } catch (_) {}
  const isSeatTab = !!(params.get('mjseat') && params.get('mjrun')) || !!(seatMarker && seatMarker.seat && seatMarker.runId) || /^\/(checkouts|cart)(\/|$)/.test(location.pathname);
  // 本体パネルで現在版を表示できるよう、バージョンと最終確認時刻を残す
  save('openerVersion', { version: VERSION, at: Date.now() });
  if (isSeatTab) return;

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
  function appendLog(level, message) {
    const at = Date.now();
    const d = new Date(at);
    const p = (n) => String(n).padStart(2, '0');
    const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    const key = `log:${date}:0`;
    const entries = load(key, []);
    const list = Array.isArray(entries) ? entries : [];
    list.push({ at, level, seat: 0, msg: String(message || '').slice(0, 600) });
    save(key, list.slice(-500));
    const dates = load('logDates', []);
    const dateList = Array.isArray(dates) ? dates.filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)) : [];
    if (!dateList.includes(date)) dateList.push(date);
    dateList.sort();
    while (dateList.length > 14) {
      const old = dateList.shift();
      for (let seat = 0; seat <= 12; seat++) localStorage.removeItem(PREFIX + `log:${old}:${seat}`);
    }
    save('logDates', dateList);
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

  // 開く係は1タブだけに絞る（窓増殖防止）。表示中タブを優先し、担当が止まったら引き継ぐ。
  function claimLeader() {
    const lease = load('openerLeader', null);
    const visible = document.visibilityState === 'visible';
    const stale = !lease || Date.now() - lease.at > 4000;
    if (lease && lease.tab === tabId) {
      save('openerLeader', { tab: tabId, at: Date.now(), visible });
      return true;
    }
    if (stale || (visible && lease && !lease.visible)) {
      save('openerLeader', { tab: tabId, at: Date.now(), visible });
      return true;
    }
    return false;
  }

  async function loop() {
    const run = load('run', null);
    const active = !!(run && run.active && Date.now() < Math.max(run.releaseAt || 0, run.startedAt || 0) + 2 * 60 * 60 * 1000);
    const leader = claimLeader();
    save('openerVersion', { version: VERSION, at: Date.now() });
    if (leader) save('opener', { at: Date.now(), gm: gmName, tab: tabId, version: VERSION });

    if (active && leader && !busy && gmName !== 'なし') {
      for (let seat = 1; seat <= 12; seat++) {
        const request = load('open:' + seat, null);
        if (!request || request.id !== run.id || Date.now() < request.at) continue;
        const opened = load('opened:' + seat, null);
        if (opened && opened.id === request.id) {
          if (opened.state === 'ok') continue;
          // 開き直しは1回だけ（合計2回まで）。claim中は他タブの結果を待つ。
          if ((opened.attempts || 0) >= 2) continue;
          if (opened.state === 'claim' && Date.now() - opened.at < 15000) continue;
        }

        busy = true;
        const attempts = opened && opened.id === request.id ? (opened.attempts || 0) + 1 : 1;
        const token = tabId + ':' + Date.now() + ':' + attempts;
        save('opened:' + seat, { id: request.id, by: tabId, token, at: Date.now(), state: 'claim', attempts });
        await sleep(200);
        const claim = load('opened:' + seat, null);
        if (claim && claim.token === token && claim.id === request.id) {
          try {
            await openTab(request.url);
            save('opened:' + seat, Object.assign({}, claim, { state: 'ok', doneAt: Date.now() }));
            appendLog('DEBUG', `[席${seat}] タブを開きました${attempts > 1 ? '（開き直し）' : ''}`);
          } catch (error) {
            save('opened:' + seat, Object.assign({}, claim, {
              state: 'error',
              err: String(error && error.message || error),
            }));
            appendLog('WARNING', `[席${seat}] タブを開けませんでした: ${String(error && error.message || error)}`);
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
