// ==UserScript==
// @name         Mellojoy iPhone 席取り補助（本体・8席）
// @namespace    https://www.mellojoyjapan.com/
// @version      1.8.1
// @description  iPhone / iPad Safari（Userscripts）用。席タブを時間差で開き、状態表示と12:00のカート投入を補助します。支払いは押しません。
// @match        https://www.mellojoyjapan.com/*
// @run-at       document-start
// @inject-into  page
// @noframes
// @updateURL    https://raw.githubusercontent.com/ringo350/mellojoy-iphone-bot/main/mellojoy_iphone_main.user.js
// @downloadURL  https://raw.githubusercontent.com/ringo350/mellojoy-iphone-bot/main/mellojoy_iphone_main.user.js
// ==/UserScript==

(function () {
  'use strict';

  const PREFIX = 'mjown:';
  const VERSION = '1.8.1';
  const params = new URLSearchParams(location.search);
  const seatNo = Number(params.get('mjseat') || 0);
  const runId = params.get('mjrun') || '';
  const isSeat = seatNo >= 1 && seatNo <= 12 && !!runId;

  const DEFAULTS = {
    seats: 8,
    startTime: '11:04',
    endTime: '11:17',
    releaseTime: '12:00',
    frameUrl: 'https://www.mellojoyjapan.com/cart/50407719010544:1',
    keywords: 'Z087,A039,Z072',
    excludeKeywords: '',
    quantity: 3,
    maxKinds: 4,
    refreshMinutes: 4,
    buybackPrices: '',
    minProfit: 1000,
    buyAll: true,
    addressKeyword: '',
    cardLast4: '',
  };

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
  function config() {
    return Object.assign({}, DEFAULTS, load('config', {}));
  }
  function todayAt(hhmm) {
    const [h, m] = String(hhmm || '12:00').split(':').map(Number);
    const d = new Date();
    d.setHours(h || 0, m || 0, 0, 0);
    return d.getTime();
  }
  function nextReleaseAt(hhmm) {
    let t = todayAt(hhmm);
    if (t <= Date.now()) t += 24 * 60 * 60 * 1000;
    return t;
  }
  function fmtTime(ts) {
    if (!ts) return '--:--:--';
    return new Date(ts).toLocaleTimeString('ja-JP', { hour12: false });
  }
  function clockOffset() { return Number(load('clockOffset', 0)) || 0; }
  function serverNow() { return Date.now() + clockOffset(); }
  async function syncClock() {
    try {
      const started = Date.now();
      const res = await fetch(location.origin + '/?mjclock=' + started, { method: 'HEAD', cache: 'no-store', credentials: 'include' });
      const dateHeader = res.headers.get('date');
      if (!dateHeader) return null;
      const server = Date.parse(dateHeader);
      if (!server) return null;
      const midpoint = started + (Date.now() - started) / 2;
      const offset = Math.round(server - midpoint);
      save('clockOffset', offset);
      save('clockSyncedAt', Date.now());
      return offset;
    } catch (_) { return null; }
  }
  function splitWords(text) {
    return String(text || '').split(/[\s,、]+/).map((s) => s.trim()).filter(Boolean);
  }
  function pageText() {
    return (document.body && (document.body.innerText || document.body.textContent) || '').replace(/\s+/g, ' ');
  }
  function urlState() {
    const path = location.pathname;
    if (/\/checkouts\/cn\/[^/]+\/throttle/.test(path)) return 'queue';
    if (/\/stock-problems/.test(path)) return 'stock';
    if (/\/thank-you/.test(path)) return 'done';
    if (/\/checkouts\/cn\//.test(path)) return 'checkout';
    if (/\/cart\/c\//.test(path) || path === '/cart') return 'cart';
    return null;
  }
  function detectState() {
    const text = pageText();
    const url = location.href;
    const byUrl = urlState();
    if (byUrl) return byUrl;
    if (/captcha|私はロボットではありません|確認が必要です/i.test(text)) return 'captcha';
    if (/This store will be right back|まもなくオープン|パスワード/i.test(text)) return 'closed';
    if (/お待ちください|順番待ち|予想待ち時間|まもなくチェックアウト|queue/i.test(text)) return 'queue';
    if (/売り切れました|在庫がありません|sold out/i.test(text)) return 'soldout';
    if (/\/checkouts?\//.test(url) || /支払い|お支払い|カード番号|今すぐ支払う|注文を確定/.test(text)) return 'checkout';
    if (/\/cart/.test(url)) return 'cart';
    return 'page';
  }
  const STATE_LABEL = {
    queue: 'キュー待ち',
    checkout: 'チェックアウト',
    soldout: '売り切れ画面（通過済み候補）',
    closed: 'ストア閉鎖画面',
    captcha: 'CAPTCHAで停止',
    cart: 'カート',
    stock: '在庫エラー',
    done: '購入完了',
    page: 'ページ表示中',
  };

  function ensureStyle() {
    if (document.getElementById('mjown-style')) return;
    const style = document.createElement('style');
    style.id = 'mjown-style';
    style.textContent = `
      #mjown-panel{position:fixed;inset:0;z-index:2147483647;background:linear-gradient(180deg,#123a6d,#0b5ed7 55%,#0a58ca);color:#fff;padding:28px 22px 90px;font:16px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;overflow:auto;box-sizing:border-box;text-align:center}
      #mjown-panel h2{font-size:34px;line-height:1.25;margin:18px 0 6px;font-weight:800}
      #mjown-panel .mj-version{font-size:32px;font-weight:800;margin-bottom:26px}
      #mjown-panel label{display:block;margin:14px 0 6px;color:#fff;font-size:16px;text-align:left}
      #mjown-panel input,#mjown-panel textarea{width:100%;box-sizing:border-box;border:0;border-radius:12px;padding:13px;font-size:16px;background:#fff;color:#111}
      #mjown-panel textarea{min-height:96px}
      #mjown-panel .row{display:flex;gap:8px}.mjown-row>*{flex:1}
      #mjown-panel button{border:2px solid rgba(255,255,255,.85);border-radius:12px;padding:13px 18px;margin-top:12px;font-weight:700;font-size:17px;background:transparent;color:#fff}
      #mjown-panel button.primary{background:#fff;color:#0b4ea2;border-color:#fff;width:100%}
      #mjown-panel button.danger{background:transparent;color:#fff}
      #mjown-panel .mj-check{display:flex;align-items:center;gap:10px;font-size:17px}
      #mjown-panel .mj-check input{width:26px;height:26px;accent-color:#0d6efd}
      #mjown-panel .mj-qty{display:flex;justify-content:center;gap:26px;font-size:18px;margin:8px 0 18px}
      #mjown-panel .mj-qty label{display:flex;align-items:center;gap:7px;margin:0}
      #mjown-panel .mj-qty input{width:24px;height:24px;accent-color:#0d6efd}
      #mjown-panel details{text-align:left;margin-top:22px;background:rgba(255,255,255,.12);border-radius:12px;padding:12px}
      #mjown-panel summary{font-weight:700}
      #mjown-status{white-space:pre-wrap;text-align:left;font-size:17px;line-height:1.65;margin:26px 0}
      #mjown-eta-list{text-align:left;font-size:13px}
      #mjown-seat{position:fixed;left:8px;top:8px;z-index:2147483647;background:rgba(20,20,20,.92);color:#fff;border-radius:999px;padding:7px 11px;font:700 13px -apple-system,sans-serif;pointer-events:none}
      #mjown-seat.ready{background:#16a34a}
      body.mjown-ready{box-shadow:inset 0 0 0 8px #22c55e}
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  // ---------- 席タブ ----------
  if (isSeat) {
    let cartDone = false;

    // fetch / XMLHttpRequest を監視して queueEtaSeconds を拾う
    function recordEta(seconds, source) {
      if (!Number.isFinite(seconds)) return;
      const prev = load('eta:' + seatNo, null);
      const entry = { etaSeconds: seconds, at: Date.now(), predictedPassAt: Date.now() + seconds * 1000, source };
      const history = prev && prev.runId === runId && Array.isArray(prev.history) ? prev.history : [];
      history.push(entry);
      save('eta:' + seatNo, Object.assign({ runId, seat: seatNo, firstEtaAt: prev && prev.firstEtaAt || entry.at }, entry, { history: history.slice(-100) }));
    }
    function scanEta(text, source) {
      const m = String(text || '').match(/queueEtaSeconds"?\s*[:=]\s*(\d+(?:\.\d+)?)/);
      if (m) recordEta(Number(m[1]), source);
    }
    function isQueuePoll(url) {
      return /queue\/poll|throttle|ThrottlePoll/i.test(String(url || ''));
    }
    const origFetch = window.fetch;
    if (origFetch && !window.__mjownFetchHooked) {
      window.__mjownFetchHooked = true;
      window.fetch = async function (...args) {
        const res = await origFetch.apply(this, args);
        try {
          const url = typeof args[0] === 'string' ? args[0] : args[0] && args[0].url;
          if (isQueuePoll(url)) res.clone().text().then((t) => scanEta(t, 'fetch')).catch(() => {});
        } catch (_) {}
        return res;
      };
    }
    const OrigXHR = window.XMLHttpRequest;
    if (OrigXHR && !window.__mjownXhrHooked) {
      window.__mjownXhrHooked = true;
      const origOpen = OrigXHR.prototype.open;
      const origSend = OrigXHR.prototype.send;
      OrigXHR.prototype.open = function (method, url, ...rest) {
        this.__mjownUrl = url;
        return origOpen.call(this, method, url, ...rest);
      };
      OrigXHR.prototype.send = function (...args) {
        if (isQueuePoll(this.__mjownUrl)) {
          this.addEventListener('load', () => {
            try { scanEta(this.responseText, 'xhr'); } catch (_) {}
          });
        }
        return origSend.apply(this, args);
      };
    }

    let lastRefresh = Date.now();
    let lastVerify = 0;
    let verifying = false;
    let closedSince = 0;
    let lastClosedReload = 0;

    function heartbeat(extra) {
      const state = detectState();
      const waitMatch = pageText().match(/約\s*(\d+)\s*分/);
      const prev = load('seat:' + seatNo, null);
      const frameAt = (load('open:' + seatNo, {}) || {}).at || null;
      const sessionSuspect = /\/account\/login|\/login/.test(location.pathname)
        ? 'ログイン画面へ遷移'
        : (prev && prev.runId === runId && (prev.state === 'checkout' || prev.state === 'queue') && state === 'page' && location.pathname === '/')
          ? 'トップへ予期しない遷移'
          : null;
      const lastNormalAt = !sessionSuspect && state !== 'closed' && state !== 'captcha' ? Date.now() : (prev && prev.lastNormalAt || null);
      const queueEnteredAt = prev && prev.runId === runId && prev.queueEnteredAt ? prev.queueEnteredAt : (state === 'queue' ? Date.now() : null);
      const passedAt = prev && prev.runId === runId && prev.passedAt
        ? prev.passedAt
        : (state === 'checkout' || state === 'soldout' ? Date.now() : null);
      save('seat:' + seatNo, Object.assign({
        runId, seat: seatNo, state, url: location.href, at: Date.now(), frameAt, passedAt, queueEnteredAt, sessionSuspect, lastNormalAt, lastSeenAt: Date.now(),
        waitMinutes: waitMatch ? Number(waitMatch[1]) : null,
        eta: load('eta:' + seatNo, null),
      }, extra || {}));
      return state;
    }
    function renderSeat(state, ready) {
      ensureStyle();
      let el = document.getElementById('mjown-seat');
      if (!el) {
        el = document.createElement('div');
        el.id = 'mjown-seat';
        document.documentElement.appendChild(el);
      }
      el.textContent = `席${seatNo} ${STATE_LABEL[state] || state}`;
      el.className = ready ? 'ready' : '';
      document.body && document.body.classList.toggle('mjown-ready', !!ready);
      if (ready && !document.title.startsWith('🟢')) document.title = '🟢 席' + seatNo + ' ' + document.title;
    }

    async function tryCart(cfg) {
      if (cartDone) return;
      const keywords = cfg.buyAll ? [] : splitWords(cfg.keywords);
      const excludes = splitWords(cfg.excludeKeywords);
      if (cfg.buyAll) {
        try {
          const res = await fetch('/products.json?limit=250', { credentials: 'include', cache: 'no-store' });
          if (!res.ok) return;
          const data = await res.json();
          const picked = [];
          for (const product of data.products || []) {
            if (picked.length >= cfg.maxKinds) break;
            const variant = (product.variants || []).find((v) => v.available);
            if (variant) picked.push({ id: variant.id, title: product.title });
          }
          if (!picked.length) return;
          cartDone = true;
          heartbeat({ cart: picked.map((x) => x.title), cartAt: Date.now() });
          location.href = '/cart/' + picked.map((x) => `${x.id}:${cfg.quantity}`).join(',');
        } catch (_) {}
        return;
      }
      if (!keywords.length) return;
      try {
        const res = await fetch('/products.json?limit=250', { credentials: 'include', cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const products = Array.isArray(data.products) ? data.products : [];
        const picked = [];
        for (const keyword of keywords) {
          if (picked.length >= cfg.maxKinds) break;
          // 書式: Z072 / Z072-2（SKU完全一致） / Z072:シーソルト（味指定） / 商品名:味
          const [mainPart, variantPart] = keyword.split(/[:/]/).map((x) => (x || '').trim());
          const kw = mainPart.toLowerCase();
          const vw = (variantPart || '').toLowerCase();
          let found = null;
          for (const product of products) {
            const productHay = [product.title, product.handle, product.tags].join(' ').toLowerCase();
            if (excludes.some((x) => productHay.includes(x.toLowerCase()))) continue;
            for (const variant of product.variants || []) {
              if (!variant.available) continue;
              const sku = String(variant.sku || '').toLowerCase();
              const variantHay = [variant.title, variant.option1, variant.option2, variant.option3, variant.sku]
                .join(' ').toLowerCase();
              const mainMatch = sku === kw || productHay.includes(kw) || variantHay.includes(kw);
              const variantMatch = !vw || variantHay.includes(vw);
              if (mainMatch && variantMatch) { found = { product, variant, exact: sku === kw }; break; }
            }
            if (found && found.exact) break;
            if (found) break;
          }
          if (found && !picked.some((x) => x.id === found.variant.id)) {
            picked.push({ id: found.variant.id, sku: found.variant.sku || '', price: Number(found.variant.price) || 0, title: found.product.title + ' ' + (found.variant.title || '') });
          }
        }
        // 買取価格が設定されていれば利益順に並べ替え、最低利益未満を外す
        const priceMap = {};
        String(cfg.buybackPrices || '').split(/\n/).forEach((line) => {
          const m = line.match(/^\s*(.+?)\s*[=:]\s*(\d+)/);
          if (m) priceMap[m[1].toLowerCase()] = Number(m[2]);
        });
        if (Object.keys(priceMap).length) {
          for (const item of picked) {
            const key = Object.keys(priceMap).find((k) => item.title.toLowerCase().includes(k) || String(item.sku || '').toLowerCase().startsWith(k));
            item.profit = key ? priceMap[key] - item.price : null;
          }
          const filtered = picked.filter((item) => item.profit == null || item.profit >= (Number(cfg.minProfit) || 0));
          filtered.sort((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity));
          picked.length = 0;
          picked.push(...filtered.slice(0, cfg.maxKinds));
        }
        if (!picked.length) return;
        cartDone = true;
        heartbeat({ cart: picked.map((x) => x.title), cartAt: Date.now() });
        const path = picked.map((x) => `${x.id}:${cfg.quantity}`).join(',');
        location.href = '/cart/' + path;
      } catch (_) {
        // 次の周期で再試行
      }
    }


    async function verifyCart() {
      if (verifying || Date.now() - lastVerify < 8000) return;
      verifying = true;
      lastVerify = Date.now();
      try {
        const cartRes = await fetch('/cart.js', { credentials: 'include', cache: 'no-store' });
        if (!cartRes.ok) return;
        const cart = await cartRes.json();
        const items = Array.isArray(cart.items) ? cart.items : [];
        if (!items.length) return;
        const prodRes = await fetch('/products.json?limit=250', { credentials: 'include', cache: 'no-store' });
        if (!prodRes.ok) return;
        const data = await prodRes.json();
        const available = new Map();
        for (const product of data.products || []) {
          for (const variant of product.variants || []) available.set(variant.id, !!variant.available);
        }
        const bad = items.filter((item) => available.has(item.variant_id) && !available.get(item.variant_id));
        if (!bad.length) {
          heartbeat({ cartVerifiedAt: Date.now(), cartItems: items.map((i) => i.product_title || i.title) });
          return;
        }
        for (const item of bad) {
          await fetch('/cart/change.js', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: item.key || item.variant_id, quantity: 0 }),
          });
        }
        heartbeat({ removedSoldout: bad.map((i) => i.product_title || i.title), removedAt: Date.now() });
        location.reload();
      } catch (_) {
      } finally {
        verifying = false;
      }
    }


    let assisted = false;
    let notifiedReady = false;
    function assistCheckout(cfg) {
      if (assisted) return;
      let acted = false;
      const clickByText = (keyword) => {
        if (!keyword) return false;
        const els = document.querySelectorAll('label, button, [role="radio"], [role="button"]');
        for (const el of els) {
          if ((el.innerText || '').includes(keyword)) { el.click(); return true; }
        }
        return false;
      };
      if (clickByText(cfg.addressKeyword)) acted = true;
      if (cfg.cardLast4 && clickByText(cfg.cardLast4)) acted = true;
      const cardField = document.querySelector('input[autocomplete="cc-number"], input[name*="card" i], input[id*="card" i]');
      if (cardField) { cardField.focus(); acted = true; }
      if (acted) {
        assisted = true;
        heartbeat({ assistedAt: Date.now() });
      }
    }


    function notifyReady() {
      if (notifiedReady) return;
      notifiedReady = true;
      try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (_) {}
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
        [880, 1174, 1568].forEach((freq, i) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.frequency.value = freq;
          gain.gain.value = 0.12;
          osc.connect(gain).connect(ctx.destination);
          osc.start(ctx.currentTime + i * 0.16);
          osc.stop(ctx.currentTime + i * 0.16 + 0.14);
        });
      } catch (_) {}
      heartbeat({ notifiedAt: Date.now() });
    }

    function tick() {
      const cfg = config();
      const run = load('run', null);
      if (!run || !run.active || run.id !== runId) {
        renderSeat(detectState(), false);
        return;
      }
      const prevInfo = load('seat:' + seatNo, null);
      const state = heartbeat();
      const curInfo = load('seat:' + seatNo, null);
      if (curInfo && curInfo.sessionSuspect && !(prevInfo && prevInfo.sessionSuspect)) {
        const log = load('log', []);
        log.push({ at: Date.now(), seat: seatNo, event: 'session-suspect', reason: curInfo.sessionSuspect, url: location.href });
        save('log', log.slice(-100));
      }
      if (prevInfo && prevInfo.runId === runId && prevInfo.state === 'queue' && state !== 'queue') {
        const log = load('log', []);
        log.push({ at: Date.now(), seat: seatNo, event: 'passed', from: 'queue', to: state });
        save('log', log.slice(-100));
        heartbeat({ passedTransitionAt: Date.now() });
      }
      const releaseAt = todayAt(cfg.releaseTime);
      const now = serverNow();
      const ready = now >= releaseAt - 5000 && (state === 'checkout' || state === 'cart');
      renderSeat(state, ready);
      if (ready) notifyReady();

      if (state === 'captcha') return;

      // 黒画面（ストア閉鎖）からの自動復帰: 席ごとにずらして再読み込み
      if (state === 'closed') {
        if (!closedSince) closedSince = now;
        const interval = now >= releaseAt ? 5000 : 20000;
        if (now - lastClosedReload >= interval + seatNo * 700) {
          lastClosedReload = now;
          heartbeat({ closedReloadAt: now });
          location.reload();
        }
        return;
      }
      closedSince = 0;

      // チェックアウト維持: 発売30秒前まで、設定間隔で再読み込み
      const refreshMs = Math.max(1, Number(cfg.refreshMinutes) || 4) * 60 * 1000;
      if ((state === 'checkout' || state === 'soldout') && now < releaseAt - 30000 && now - lastRefresh >= refreshMs) {
        lastRefresh = now;
        heartbeat({ refreshedAt: now });
        location.reload();
        return;
      }

      // 発売時刻を過ぎたら在庫を見てカート投入（支払いは押さない）
      if (now >= releaseAt - 2000 && now < releaseAt + 180000 && state !== 'queue' && state !== 'closed') {
        tryCart(cfg);
      }
      // 発売後、カート内の売り切れ商品を検知して除去する
      if (now >= releaseAt && (state === 'checkout' || state === 'cart' || state === 'soldout')) {
        verifyCart();
      }
      if (now >= releaseAt && state === 'checkout') assistCheckout(cfg);
    }

    const start = () => { syncClock(); tick(); setInterval(tick, 2000); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
    return;
  }

  // ---------- 操作タブ ----------
  function seatTimes(cfg, immediate) {
    const seats = Math.min(12, Math.max(1, Number(cfg.seats) || 8));
    const offset = clockOffset();
    const dayShift = nextReleaseAt(cfg.releaseTime) - todayAt(cfg.releaseTime);
    const startAt = immediate ? Date.now() + 3000 : todayAt(cfg.startTime) + dayShift - offset;
    const endAt = Math.max(startAt, todayAt(cfg.endTime) + dayShift - offset);
    if (seats === 1) return [startAt];
    return Array.from({ length: seats }, (_, i) => Math.round(startAt + (endAt - startAt) * i / (seats - 1)));
  }

  async function autoFrameUrl() {
    try {
      const res = await fetch('/products.json?limit=250', { credentials: 'same-origin', cache: 'no-store' });
      const data = await res.json();
      const products = data.products || [];
      for (const product of products) {
        for (const variant of product.variants || []) {
          if (!variant.available) {
            return { url: location.origin + '/cart/' + variant.id + ':1', name: product.title };
          }
        }
      }
    } catch (_) {}
    return null;
  }

  function startRun(immediate) {
    const cfg = config();
    const id = Date.now().toString(36);
    const times = seatTimes(cfg, immediate);
    save('run', { id, active: true, startedAt: Date.now(), releaseAt: nextReleaseAt(cfg.releaseTime) });
    times.forEach((at, i) => {
      const seat = i + 1;
      const sep = cfg.frameUrl.includes('?') ? '&' : '?';
      const url = `${cfg.frameUrl}${sep}mjseat=${seat}&mjrun=${id}`;
      save('open:' + seat, { id, url, at });
      localStorage.removeItem(PREFIX + 'opened:' + seat);
      localStorage.removeItem(PREFIX + 'seat:' + seat);
    });
    return { id, times };
  }


  let monitorTimer = null;
  async function probeQueue() {
    const cfg = config();
    const run = load('run', null);
    if (!run || !run.active) return;
    try {
      const res = await fetch(cfg.frameUrl, { credentials: 'omit', cache: 'no-store', redirect: 'follow' });
      const html = await res.text();
      const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      const waitMatch = text.match(/約\s*(\d+)\s*分/);
      let state = 'page';
      if (/お待ちください|順番待ち|予想待ち時間|まもなくチェックアウト|queue/i.test(text)) state = 'queue';
      else if (/売り切れました|在庫がありません|sold out/i.test(text)) state = 'soldout';
      else if (/支払い|お支払い|カード番号|今すぐ支払う/.test(text)) state = 'checkout';
      else if (/This store will be right back/i.test(text)) state = 'closed';
      save('monitor', { at: Date.now(), state, waitMinutes: waitMatch ? Number(waitMatch[1]) : null, url: res.url });
    } catch (error) {
      save('monitor', { at: Date.now(), state: 'error', err: String(error && error.message || error) });
    }
  }
  function startMonitor() {
    if (monitorTimer) return;
    probeQueue();
    monitorTimer = setInterval(probeQueue, 60000);
  }

  function statusText() {
    const cfg = config();
    const run = load('run', null);
    const opener = load('opener', null);
    const lines = [];
    const run0 = load('run', null);
    if (run0 && run0.active) {
      let openedCount = 0;
      for (let seat = 1; seat <= cfg.seats; seat++) {
        const opened = load('opened:' + seat, null);
        if (opened && opened.id === run0.id && opened.state === 'ok') openedCount++;
      }
      const remainSec = Math.max(0, Math.floor((nextReleaseAt(cfg.releaseTime) - serverNow()) / 1000));
      lines.push('準備OK');
      lines.push(`開いた席 ${openedCount} / ${cfg.seats}`);
      lines.push(`${cfg.releaseTime.split(':')[0]}時まで あと ${Math.floor(remainSec/3600)}:${String(Math.floor(remainSec%3600/60)).padStart(2,'0')}:${String(remainSec%60).padStart(2,'0')}`);
      lines.push(`キーワード: ${cfg.buyAll ? '絞り込まない' : cfg.keywords} / 1商品 ${cfg.quantity}個`);
      lines.push(`枠取り用: ${cfg.frameUrl}`);
      lines.push('このタブを表に出したまま、画面を消さないでください');
    }
    lines.push(`時計補正: ${clockOffset() >= 0 ? '+' : ''}${(clockOffset()/1000).toFixed(1)}秒（店舗時刻 ${fmtTime(serverNow())}）`);
    lines.push(opener && Date.now() - opener.at < 10000
      ? `タブを開く係: 動作中（${opener.gm || '不明'}）`
      : 'タブを開く係: 未検出（openerもONにしてください）');
    if (!run || !run.active) {
      lines.push('状態: 停止中');
      return lines.join('\n');
    }
    lines.push(`状態: スタンバイ中 / 発売 ${cfg.releaseTime}`);
    const monitor = load('monitor', null);
    if (monitor) {
      const label = monitor.state === 'queue'
        ? (monitor.waitMinutes ? `待ち約${monitor.waitMinutes}分` : 'キュー待ち（数字なし）')
        : monitor.state === 'checkout' || monitor.state === 'soldout' ? '即通過' : STATE_LABEL[monitor.state] || monitor.state;
      lines.push(`🚦 ${fmtTime(monitor.at)} 監視: ${label}`);
    }
    const waits = [];
    for (let seat = 1; seat <= cfg.seats; seat++) {
      const info = load('seat:' + seat, null);
      if (info && info.runId === run.id && info.frameAt && info.passedAt) waits.push((info.passedAt - info.frameAt) / 60000);
      if (info && info.runId === run.id && info.waitMinutes) lines.push(`🚦 公式表示 席${seat}: 約${info.waitMinutes}分`);
    }
    if (waits.length) {
      waits.sort((a,b)=>a-b);
      const median = waits[Math.floor(waits.length/2)];
      lines.push(`🚦 通過実績: ${waits.length}席 / 待ち中央値 約${median.toFixed(0)}分 → 今並ぶと通過予定 ${fmtTime(Date.now() + median*60000)}（推定）`);
    } else {
      lines.push('🚦 通過実績: まだなし（予測は通過した席が出てから）');
    }
    for (let seat = 1; seat <= cfg.seats; seat++) {
      const open = load('open:' + seat, null);
      const opened = load('opened:' + seat, null);
      const info = load('seat:' + seat, null);
      let text;
      if (info && info.runId === run.id) {
        text = STATE_LABEL[info.state] || info.state;
        if (info.eta && info.eta.etaSeconds != null) text += ` / ETA約${Math.ceil(info.eta.etaSeconds/60)}分 → 通過予想 ${fmtTime(info.eta.predictedPassAt)}`;
        if (info.frameAt) text += ` / 枠取り ${fmtTime(info.frameAt)}`;
        if (info.passedAt) text += ` → 通過 ${fmtTime(info.passedAt)}`;
        if (Date.now() - info.at > 15000) text += ` / ⚠ ${Math.round((Date.now()-info.at)/1000)}秒更新なし（裏タブ停止の可能性）`;
        if (info.cart) text += ` / カート: ${info.cart.join('、')}`;
        if (info.removedSoldout) text += ` / 売り切れ除去: ${info.removedSoldout.join('、')}`;
      } else if (opened && opened.id === run.id) {
        text = opened.state === 'ok' ? 'タブを開きました' : `開始エラー: ${opened.err || opened.state}`;
      } else if (open && open.id === run.id) {
        text = `${fmtTime(open.at)} に開く予定`;
      } else {
        text = '未設定';
      }
      lines.push(`席${seat}: ${text}`);
    }
    return lines.join('\n');
  }

  function buildPanel() {
    if (!document.body || document.getElementById('mjown-panel')) return;
    ensureStyle();
    const cfg = config();
    const panel = document.createElement('div');
    panel.id = 'mjown-panel';
    panel.innerHTML = `
      <div id="mj-view-settings">
        <h2>mellojoy iPhone 版</h2>
        <div class="mj-version">v${VERSION}</div>
        <div id="mj-update"></div>
        <label>買う商品のキーワード（改行か「、」で区切る。どれか1つでも含む商品を買う）</label>
        <textarea id="mj-keywords" rows="3">${cfg.keywords}</textarea>
        <label class="mj-check"><input id="mj-buyall" type="checkbox" ${cfg.buyAll ? 'checked' : ''}> 絞り込まない（出た商品を全部買う）</label>
        <label style="text-align:center">1商品あたりの個数</label>
        <div class="mj-qty">
          ${[1,2,3].map(n=>`<label><input type="radio" name="mj-qty-radio" value="${n}" ${cfg.quantity===n?'checked':''}> ${n}個</label>`).join('')}
        </div>
        <button id="mj-standby" class="primary">スタンバイ開始</button>
        <button id="mj-now" style="width:100%">今すぐ開始</button>
        <button id="mj-hide2" style="width:100%">パネルを閉じる</button>
        <details>
          <summary>詳細設定</summary>
          <div class="row mjown-row">
            <div><label>席数</label><input id="mj-seats" type="number" min="1" max="12" value="${cfg.seats}"></div>
            <div><label>最初の席</label><input id="mj-start" type="time" value="${cfg.startTime}"></div>
            <div><label>最後の席</label><input id="mj-end" type="time" value="${cfg.endTime}"></div>
            <div><label>発売</label><input id="mj-release" type="time" value="${cfg.releaseTime}"></div>
          </div>
          <label class="mj-check"><input id="mj-autoframe" type="checkbox" checked> 枠取り用URLをその日の商品から自動取得</label>
          <label>枠取り用URL（直カートリンク）</label>
          <input id="mj-frame" value="${String(cfg.frameUrl).replace(/"/g, '&quot;')}">
          <label>除外キーワード</label>
          <input id="mj-exclude" value="${String(cfg.excludeKeywords).replace(/"/g, '&quot;')}">
          <div class="row mjown-row">
            <div><label>最大種類</label><input id="mj-kinds" type="number" min="1" max="4" value="${cfg.maxKinds}"></div>
            <div><label>維持更新(分)</label><input id="mj-refresh" type="number" min="1" max="8" value="${cfg.refreshMinutes}"></div>
          </div>
          <label>買取価格（1行に1つ、例: Z072=5000）</label>
          <textarea id="mj-buyback" rows="3">${cfg.buybackPrices || ''}</textarea>
          <label>最低利益（円）</label>
          <input id="mj-minprofit" type="number" value="${cfg.minProfit ?? 1000}">
          <div class="row mjown-row">
            <div><label>住所キーワード</label><input id="mj-address" value="${String(cfg.addressKeyword || '').replace(/"/g, '&quot;')}"></div>
            <div><label>カード下4桁</label><input id="mj-card" inputmode="numeric" maxlength="4" value="${String(cfg.cardLast4 || '').replace(/"/g, '&quot;')}"></div>
          </div>
          <button id="mj-hide">パネルを閉じる</button>
        </details>
      </div>
      <div id="mj-view-tower" style="display:none">
        <h2>司令塔</h2>
        <div class="mj-version">v${VERSION}</div>
        <div id="mjown-status"></div>
        <div>
          <button id="mj-change">キーワードを変える</button>
          <button id="mj-copylog">ログ</button>
        </div>
        <button id="mj-stop" class="danger">止める</button>
        <button id="mj-hide3">パネルを閉じる</button>
        <div id="mjown-eta-list"></div>
      </div>
    `;
    document.body.appendChild(panel);

    const readForm = () => {
      const next = {
        seats: Number(panel.querySelector('#mj-seats').value) || 8,
        startTime: panel.querySelector('#mj-start').value || '11:04',
        endTime: panel.querySelector('#mj-end').value || '11:17',
        releaseTime: panel.querySelector('#mj-release').value || '12:00',
        frameUrl: panel.querySelector('#mj-frame').value.trim(),
        keywords: panel.querySelector('#mj-keywords').value.trim(),
        excludeKeywords: panel.querySelector('#mj-exclude').value.trim(),
        quantity: Number((panel.querySelector('input[name="mj-qty-radio"]:checked') || {}).value) || 3,
        maxKinds: Number(panel.querySelector('#mj-kinds').value) || 4,
        refreshMinutes: Number(panel.querySelector('#mj-refresh').value) || 4,
        buybackPrices: panel.querySelector('#mj-buyback').value.trim(),
        minProfit: Number(panel.querySelector('#mj-minprofit').value) || 0,
        buyAll: panel.querySelector('#mj-buyall').checked,
        addressKeyword: panel.querySelector('#mj-address').value.trim(),
        cardLast4: panel.querySelector('#mj-card').value.trim(),
      };
      save('config', next);
      return next;
    };

    function renderEtaList() {
      const el = panel.querySelector('#mjown-eta-list');
      if (!el) return;
      const cfg2 = config();
      const run2 = load('run', null);
      const color = { queue: '#f59e0b', checkout: '#22c55e', cart: '#38bdf8', stock: '#ef4444', done: '#a78bfa', soldout: '#22c55e', closed: '#6b7280', captcha: '#ef4444' };
      const label = { queue: 'QUEUE', checkout: 'CHECKOUT', cart: 'CART', stock: 'STOCK', done: 'THANKS', soldout: 'CHECKOUT', closed: 'UNKNOWN', captcha: 'UNKNOWN', page: 'UNKNOWN' };
      let html = '<div style="font-weight:700;margin-top:10px">8席ETA監視</div>';
      for (let seat = 1; seat <= cfg2.seats; seat++) {
        const info = load('seat:' + seat, null);
        if (!info || (run2 && info.runId !== run2.id)) {
          html += `<div style="padding:6px 8px;border-left:5px solid #6b7280;margin-top:5px;background:rgba(255,255,255,.08)">席${seat} UNKNOWN / ETA未取得</div>`;
          continue;
        }
        const eta = info.eta;
        const etaText = eta && eta.etaSeconds != null
          ? `ETA約${Math.ceil(eta.etaSeconds/60)}分 → 通過予想 ${fmtTime(eta.predictedPassAt)}`
          : 'ETA未取得（予測なし）';
        let errorText = '';
        if (info.passedAt && eta && eta.predictedPassAt) {
          const errMin = Math.round((info.passedAt - eta.predictedPassAt) / 60000);
          errorText = ` / 予測誤差 ${errMin >= 0 ? '+' : ''}${errMin}分`;
        }
        const stale = Date.now() - info.at > 15000 ? ' / ⚠通信停止' : '';
        const sessionText = info.sessionSuspect ? ` / ⚠セッション切れ疑い: ${info.sessionSuspect}` : '';
        const timesText = ` / 最終正常 ${fmtTime(info.lastNormalAt)} / 最終確認 ${fmtTime(info.lastSeenAt || info.at)}`;
        html += `<div style="padding:6px 8px;border-left:5px solid ${color[info.state] || '#6b7280'};margin-top:5px;background:rgba(255,255,255,.08)">席${seat} ${label[info.state] || 'UNKNOWN'} / ${etaText}${errorText}${stale}${sessionText}${timesText}</div>`;
      }
      el.innerHTML = html;
    }

    const refreshStatus = () => {
      const el = panel.querySelector('#mjown-status');
      if (el) el.textContent = statusText();
      renderEtaList();
    };
    const showTower = () => { panel.querySelector('#mj-view-settings').style.display='none'; panel.querySelector('#mj-view-tower').style.display='block'; };
    const showSettings = () => { panel.querySelector('#mj-view-settings').style.display='block'; panel.querySelector('#mj-view-tower').style.display='none'; };
    panel.querySelector('#mj-change').addEventListener('click', showSettings);
    panel.querySelector('#mj-standby').addEventListener('click', async () => {
      readForm();
      if (panel.querySelector('#mj-autoframe').checked) {
        const auto = await autoFrameUrl();
        if (auto) { panel.querySelector('#mj-frame').value = auto.url; readForm(); }
      }
      startRun(false); startMonitor(); showTower(); refreshStatus();
      try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch (_) {}
    });
    panel.querySelector('#mj-now').addEventListener('click', async () => {
      readForm();
      if (panel.querySelector('#mj-autoframe').checked) {
        const auto = await autoFrameUrl();
        if (auto) { panel.querySelector('#mj-frame').value = auto.url; readForm(); }
      }
      startRun(true); startMonitor(); showTower(); refreshStatus(); });
    panel.querySelector('#mj-stop').addEventListener('click', () => {
      const run = load('run', {});
      save('run', Object.assign({}, run, { active: false, stoppedAt: Date.now() }));
      showSettings(); refreshStatus();
    });
    panel.querySelector('#mj-copylog').addEventListener('click', async () => {
      const cfg2 = config();
      const run2 = load('run', null);
      const rows = [['席','枠取り','通過','状態','カート'].join('\t')];
      for (let seat = 1; seat <= cfg2.seats; seat++) {
        const info = load('seat:' + seat, null);
        if (!info || (run2 && info.runId !== run2.id)) { rows.push([seat,'','','未開始',''].join('\t')); continue; }
        rows.push([seat, fmtTime(info.frameAt), fmtTime(info.passedAt), STATE_LABEL[info.state] || info.state, (info.cart || []).join('、')].join('\t'));
      }
      const text = rows.join('\n');
      try { await navigator.clipboard.writeText(text); alert('コピーしました'); }
      catch (_) { prompt('コピーしてください', text); }
    });
    const hidePanel = () => {
      panel.style.display = 'none';
      let fab = document.getElementById('mjown-fab');
      if (!fab) {
        fab = document.createElement('button');
        fab.id = 'mjown-fab';
        fab.textContent = 'メロジョイ v' + VERSION;
        fab.style.cssText = 'position:fixed;right:12px;bottom:90px;z-index:2147483647;background:#0b5ed7;color:#fff;border:0;border-radius:999px;padding:12px 16px;font:700 14px -apple-system,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.35)';
        fab.addEventListener('click', () => { panel.style.display = 'block'; fab.remove(); });
        document.body.appendChild(fab);
      }
    };
    ['#mj-hide','#mj-hide2','#mj-hide3'].forEach(sel=>{ const b=panel.querySelector(sel); if(b) b.addEventListener('click', hidePanel); });
    refreshStatus();
    // 更新チェック（Userscriptsが自動更新しない場合の案内）
    fetch('https://raw.githubusercontent.com/ringo350/mellojoy-iphone-bot/main/mellojoy_iphone_main.user.js?ts=' + Date.now())
      .then(r => r.text())
      .then(t => {
        const m = t.match(/@version\s+([0-9.]+)/);
        const el = panel.querySelector('#mj-update');
        if (m && el && m[1] !== VERSION) {
          el.innerHTML = '<a href="https://raw.githubusercontent.com/ringo350/mellojoy-iphone-bot/main/mellojoy_iphone_main.user.js" style="display:block;background:#f59e0b;color:#111;font-weight:800;border-radius:12px;padding:13px;margin-bottom:14px;text-decoration:none">新しい v' + m[1] + ' があります。タップして更新</a>';
        }
      }).catch(() => {});
    syncClock().then(refreshStatus);
    setInterval(refreshStatus, 2000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildPanel);
  else buildPanel();
})();
