// ==UserScript==
// @name         Mellojoy iPhone 席取り補助（本体・8席）
// @namespace    https://www.mellojoyjapan.com/
// @version      1.28.0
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
  const VERSION = '1.28.0';
  // 動き出しは発売76分前（12:00発売なら10:44）。スタート目安はその少し前（10:35ごろ）。
  const MOVEMENT_LEAD_SEC = 4560;
  const START_GUIDE_LEAD_SEC = 5100;
  const params = new URLSearchParams(location.search);
  // Shopifyのリダイレクトで mjseat/mjrun が消えても、同じタブでは席タブのままにする。
  // これをしないと席タブが操作パネル化し、openerも増えて窓が増殖する。
  let seatMarker = null;
  try { seatMarker = JSON.parse(sessionStorage.getItem(PREFIX + 'seatTab') || 'null'); } catch (_) {}
  const paramSeatNo = Number(params.get('mjseat') || 0);
  const paramRunId = params.get('mjrun') || '';
  let seatNo = paramSeatNo >= 1 && paramSeatNo <= 12 && paramRunId
    ? paramSeatNo
    : (seatMarker && Number(seatMarker.seat) >= 1 && Number(seatMarker.seat) <= 12 ? Number(seatMarker.seat) : 0);
  let runId = paramRunId || (seatMarker && seatMarker.runId) || '';
  let isSeat = seatNo >= 1 && seatNo <= 12 && !!runId;
  if (isSeat) {
    try { sessionStorage.setItem(PREFIX + 'seatTab', JSON.stringify({ seat: seatNo, runId })); } catch (_) {}
  }

  const DEFAULTS = {
    seats: 8,
    startTime: '11:00',
    endTime: '11:10',
    releaseTime: '12:00',
    frameUrl: 'https://www.mellojoyjapan.com/cart/50407719010544:1',
    manualFrameUrl: '',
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
    // 席時刻は11:00〜11:10固定（旧設定が残っていても上書き）
    return Object.assign({}, DEFAULTS, load('config', {}), { startTime: '11:00', endTime: '11:10' });
  }

  // Shopifyのリダイレクトで mjseat/mjrun が消え、sessionStorageの印も無い席タブがある。
  // そのままでは設定パネルが出てしまうため、実行中（発売後2時間まで）に
  // チェックアウト／カート画面を開いたタブは、空いているウィンドウとして確定し必ず番号表示にする。
  // 設定パネルはメイン画面のタブ（トップ等の通常ページ）だけに出す。
  if (!isSeat && /^\/(checkouts|cart)(\/|$)/.test(location.pathname)) {
    const run0 = load('run', null);
    const inRunWindow = run0 && run0.id && (run0.active || Date.now() < (run0.releaseAt || 0) + 2 * 60 * 60 * 1000);
    if (inRunWindow) {
      let tabToken = '';
      try {
        tabToken = sessionStorage.getItem(PREFIX + 'tabToken') || Math.random().toString(36).slice(2, 10);
        sessionStorage.setItem(PREFIX + 'tabToken', tabToken);
      } catch (_) { tabToken = Math.random().toString(36).slice(2, 10); }
      const seatCount = Math.min(12, Math.max(1, Number(config().seats) || 8));
      const candidates = [];
      for (let seat = 1; seat <= seatCount; seat++) {
        const open = load('open:' + seat, null);
        if (!open || open.id !== run0.id) continue;
        const info = load('seat:' + seat, null);
        const claim = load('seatClaim:' + seat, null);
        candidates.push({
          seat,
          openAt: open.at || 0,
          infoFresh: !!(info && info.runId === run0.id && Date.now() - (info.at || 0) < 20000),
          hasInfo: !!(info && info.runId === run0.id),
          claimedByOther: !!(claim && claim.tab !== tabToken && Date.now() - (claim.at || 0) < 15000),
        });
      }
      candidates.sort((a, b) =>
        (a.claimedByOther - b.claimedByOther)
        || ((a.infoFresh ? 2 : a.hasInfo ? 1 : 0) - (b.infoFresh ? 2 : b.hasInfo ? 1 : 0))
        || (a.openAt - b.openAt));
      seatNo = candidates.length ? candidates[0].seat : 1;
      runId = run0.id;
      isSeat = true;
      try { sessionStorage.setItem(PREFIX + 'seatTab', JSON.stringify({ seat: seatNo, runId })); } catch (_) {}
      save('seatClaim:' + seatNo, { tab: tabToken, at: Date.now(), url: location.href });
    }
  }

  function clearRunState() {
    // ログは消さない。画面遷移・再読み込み・再スタート後もコピーできるようにする。
    ['run','monitor','schedule','frameStatus'].forEach(k => localStorage.removeItem(PREFIX + k));
    for (let seat = 1; seat <= 12; seat++) {
      ['seat:','open:','opened:','eta:','seatClaim:'].forEach(k => localStorage.removeItem(PREFIX + k + seat));
    }
  }
  // ログ形式: HH:MM:SS.mmm INFO    [席1] 内容
  // 日付×席ごとにlocalStorageへ保存し、同時書き込みで互いを消さない。
  // コピー時は日付で区切り、時刻順へ統合する。直近14日分を保持する。
  function fmtLogTime(ts) {
    const d = new Date(ts || Date.now());
    const p = (n, len) => String(n).padStart(len || 2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
  }
  function logDateKey(ts) {
    const d = new Date(ts || Date.now());
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function rememberLogDate(date) {
    const dates = load('logDates', []);
    const list = Array.isArray(dates) ? dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
    if (!list.includes(date)) list.push(date);
    list.sort();
    while (list.length > 14) {
      const old = list.shift();
      for (let seat = 0; seat <= 12; seat++) localStorage.removeItem(PREFIX + `log:${old}:${seat}`);
    }
    save('logDates', list);
    return list;
  }
  function migrateLegacyLog() {
    // 旧形式 log:席 を日付別キーへ移す。移行後は旧キーを消して二重表示を防ぐ。
    let migrated = false;
    for (let seat = 0; seat <= 12; seat++) {
      const entries = load('log:' + seat, null);
      if (!Array.isArray(entries) || !entries.length) continue;
      for (const entry of entries) {
        const date = logDateKey(entry.at);
        const key = `log:${date}:${seat}`;
        const current = load(key, []);
        const list = Array.isArray(current) ? current : [];
        list.push(entry);
        save(key, list.slice(-500));
        rememberLogDate(date);
      }
      localStorage.removeItem(PREFIX + 'log:' + seat);
      migrated = true;
    }
    return migrated;
  }
  function appendLog(level, seat, message) {
    migrateLegacyLog();
    const at = Date.now();
    const date = logDateKey(at);
    const key = `log:${date}:${seat || 0}`;
    const entries = load(key, []);
    const list = Array.isArray(entries) ? entries : [];
    list.push({ at, level: level || 'INFO', seat: seat || 0, msg: String(message || '').slice(0, 600) });
    save(key, list.slice(-500));
    rememberLogDate(date);
  }
  function formatLogLine(entry) {
    const seat = entry.seat ? ` [席${entry.seat}]` : '';
    return `${fmtLogTime(entry.at)} ${String(entry.level || 'INFO').padEnd(7)}${seat} ${entry.msg || ''}`;
  }
  function fullLogText() {
    migrateLegacyLog();
    const dates = load('logDates', []);
    const list = Array.isArray(dates) ? dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() : [];
    const sections = [];
    for (const date of list) {
      const all = [];
      for (let seat = 0; seat <= 12; seat++) {
        const entries = load(`log:${date}:${seat}`, []);
        if (Array.isArray(entries)) all.push(...entries);
      }
      if (!all.length) continue;
      all.sort((a, b) => (a.at - b.at) || ((a.seat || 0) - (b.seat || 0)));
      sections.push(`===== ${date} =====\n` + all.map(formatLogLine).join('\n'));
    }
    return sections.join('\n\n');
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
  function movementStartAt(cfg) { return nextReleaseAt(cfg.releaseTime) - MOVEMENT_LEAD_SEC * 1000; }
  function startGuideAt(cfg) { return nextReleaseAt(cfg.releaseTime) - START_GUIDE_LEAD_SEC * 1000; }
  function fmtTime(ts) {
    if (!ts) return '--:--:--';
    return new Date(ts).toLocaleTimeString('ja-JP', { hour12: false });
  }
  function fmtHM(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  // スタート時の進行表示（メイン画面・設定画面共通）。古い進行表示は出さない。
  function startProgressText() {
    const prog = load('startProgress', null);
    if (!prog || !prog.text) return '';
    if (prog.phase === 'done') {
      const run = load('run', null);
      return run && run.active ? prog.text : '';
    }
    if (prog.phase === 'error') return prog.text;
    return Date.now() - (prog.at || 0) < 120000 ? prog.text : '';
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
  // キュー（並び）画面の文言。URLが /checkouts/cn/... でも、並び中は決済OKにしない。
  const QUEUE_TEXT_RE = /まもなくチェックアウト|予想待ち時間|順番待ち|お待ちください|分程お待ち|チェックアウトまで|アクセスが集中|混雑しています|you are in line|in the queue|waiting room/i;
  // 決済フォームの実在確認（v1.28.0）。2027-01-02実機で、キュー中なのに
  // URLだけで全席「決済ページに入りました」と誤判定したため、住所・カード等の
  // 入力欄／支払いボタンが実際に画面にある場合だけ決済画面とする。
  // カード欄は外部iframeで読めないことがあるため、住所・メール欄も根拠にする。
  function checkoutEvidence() {
    const reasons = [];
    try {
      const q = (sel) => !!document.querySelector(sel);
      if (q('input[autocomplete="cc-number"],input[name*="card" i],input[id*="card" i]')) reasons.push('カード入力欄');
      if (q('input[autocomplete="email"],input[type="email"],input[name*="email" i]')) reasons.push('メール入力欄');
      if (q('input[autocomplete="street-address"],input[autocomplete="address-line1"],input[autocomplete="postal-code"],input[autocomplete="address-level1"],input[name*="address" i],input[name*="postal" i],input[name*="zip" i]')) reasons.push('住所入力欄');
      const btns = document.querySelectorAll('button,input[type="submit"]');
      for (const b of btns) {
        if (/今すぐ支払う|注文を確定|支払いを完了|pay now|complete order/i.test(b.innerText || b.value || '')) { reasons.push('支払いボタン'); break; }
      }
    } catch (_) {}
    // 入力欄系が1つ以上＋合計2つ以上の根拠で決済フォームありとする
    const hasField = reasons.some((r) => r.includes('入力欄'));
    return { ok: hasField && reasons.length >= 2, reasons };
  }
  function detectState() {
    const text = pageText();
    const url = location.href;
    if (!/\/thank-you|\/stock-problems/.test(location.pathname) && QUEUE_TEXT_RE.test(text)) return 'queue';
    const byUrl = urlState();
    if (byUrl === 'checkout') {
      // URLだけでは決済OKにしない。フォームが無ければ並び／遷移中として扱う
      return checkoutEvidence().ok ? 'checkout' : 'queue';
    }
    if (byUrl) return byUrl;
    if (/captcha|私はロボットではありません|確認が必要です/i.test(text)) return 'captcha';
    if (/This store will be right back|まもなくオープン|パスワード/i.test(text)) return 'closed';
    if (QUEUE_TEXT_RE.test(text) || /queue/i.test(text)) return 'queue';
    if (/売り切れました|在庫がありません|sold out/i.test(text)) return 'soldout';
    if (/\/checkouts?\//.test(url)) return checkoutEvidence().ok ? 'checkout' : 'queue';
    if (/\/cart/.test(url)) return 'cart';
    return 'page';
  }
  const STATE_LABEL = {
    queue: '順番待ち中',
    checkout: '決済画面',
    soldout: '売り切れ画面（通過候補）',
    closed: 'ストア準備中画面',
    captcha: 'CAPTCHAで停止',
    cart: 'カート画面',
    stock: '在庫エラー',
    done: '購入完了',
    page: 'ページ表示中',
  };

  function ensureStyle() {
    if (document.getElementById('mjown-style')) return;
    const style = document.createElement('style');
    style.id = 'mjown-style';
    style.textContent = `
      #mjown-panel,#mjown-seat,#mjown-fab{color-scheme:only light !important;forced-color-adjust:none !important}
      #mjown-panel{position:fixed !important;left:0 !important;right:0 !important;bottom:0 !important;top:auto !important;max-height:86dvh !important;border-radius:28px 28px 0 0 !important;box-shadow:0 -12px 36px rgba(67,38,95,.28) !important;z-index:2147483647 !important;background:radial-gradient(circle at 12% 8%,rgba(220,198,255,.50) 0 54px,rgba(220,198,255,0) 55px),radial-gradient(circle at 92% 18%,rgba(233,216,255,.65) 0 38px,rgba(233,216,255,0) 39px),linear-gradient(165deg,#FFFFFF 0%,#F6EEFF 38%,#E9D8FF 72%,#DCC6FF 100%) !important;background-color:#F6EEFF !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;padding:14px 18px 90px !important;font:16px/1.55 "Hiragino Maru Gothic ProN","Hiragino Sans",-apple-system,sans-serif !important;overflow:auto !important;box-sizing:border-box !important;text-align:left !important}
      #mjown-panel .mj-panelbar{position:sticky !important;top:0 !important;z-index:5 !important;display:flex !important;align-items:center !important;justify-content:space-between !important;gap:10px !important;padding:6px 2px 10px !important;background:rgba(246,238,255,.96) !important;background-color:rgba(246,238,255,.96) !important;border-radius:0 0 18px 18px !important}
      #mjown-panel .mj-panelbar span{font-size:13px !important;font-weight:800 !important;color:#7A5C99 !important;-webkit-text-fill-color:#7A5C99 !important}
      #mjown-panel .mj-minimize{flex:0 0 auto !important;min-width:132px !important;min-height:48px !important;margin-top:0 !important;padding:12px 18px !important;font-size:16px !important;background:linear-gradient(135deg,#C39BFA,#9B6FE0) !important;background-color:#A87FE8 !important;color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;border-color:#B388F5 !important}
      #mjown-panel #mj-view-settings,#mjown-panel #mj-view-tower{background:rgba(255,255,255,.94) !important;background-color:rgba(255,255,255,.94) !important;border:2px solid #EFE3FF !important;border-radius:30px !important;padding:22px 20px 24px !important;box-shadow:0 14px 34px rgba(155,111,224,.18) !important;box-sizing:border-box !important}
      #mjown-panel h2{font-size:27px !important;line-height:1.3 !important;margin:4px 0 4px !important;font-weight:800 !important;letter-spacing:.03em !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important}
      #mjown-panel .mj-version{display:inline-block !important;font-size:14px !important;font-weight:800 !important;color:#7A4FB5 !important;-webkit-text-fill-color:#7A4FB5 !important;background:#EFE3FF !important;background-color:#EFE3FF !important;border-radius:999px !important;padding:4px 13px !important;margin-bottom:18px !important;box-shadow:inset 0 0 0 1px #DCC6FF !important}
      #mjown-panel label{display:block !important;margin:16px 0 7px !important;color:#65467F !important;-webkit-text-fill-color:#65467F !important;font-size:15px !important;font-weight:700 !important;text-align:left !important}
      #mjown-panel input,#mjown-panel textarea{width:100% !important;box-sizing:border-box !important;border:2px solid #D8BFFF !important;border-radius:20px !important;padding:13px 15px !important;font-size:16px !important;font-family:"Hiragino Maru Gothic ProN","Hiragino Sans",-apple-system,sans-serif !important;background:#FFFFFF !important;background-color:#FFFFFF !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;caret-color:#9B6FE0 !important;box-shadow:0 5px 14px rgba(155,111,224,.13) !important;opacity:1 !important}
      #mjown-panel input::placeholder,#mjown-panel textarea::placeholder{color:#A58BC0 !important;-webkit-text-fill-color:#A58BC0 !important;opacity:1 !important}
      #mjown-panel textarea{min-height:96px !important}
      #mjown-panel .row{display:flex !important;gap:8px !important}.mjown-row>*{flex:1 !important}
      #mjown-panel button{border:2px solid #C9A8F5 !important;border-radius:999px !important;padding:13px 20px !important;margin-top:12px !important;font-family:"Hiragino Maru Gothic ProN","Hiragino Sans",-apple-system,sans-serif !important;font-weight:800 !important;font-size:16px !important;background:#FFFFFF !important;background-color:#FFFFFF !important;color:#5E3A8C !important;-webkit-text-fill-color:#5E3A8C !important;box-shadow:0 6px 16px rgba(155,111,224,.16) !important;opacity:1 !important}
      #mjown-panel button.primary{background:linear-gradient(135deg,#C39BFA,#9B6FE0) !important;background-color:#A87FE8 !important;color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;border-color:#B388F5 !important;width:100% !important;font-size:18px !important;padding:16px 20px !important;box-shadow:0 10px 22px rgba(155,111,224,.34) !important}
      #mjown-panel button.danger{background:#FFF4FA !important;background-color:#FFF4FA !important;color:#A63D6E !important;-webkit-text-fill-color:#A63D6E !important;border-color:#E8A9C6 !important}
      #mjown-panel button:disabled{opacity:.72 !important}
      #mjown-panel .mj-check{display:flex !important;align-items:center !important;gap:10px !important;font-size:16px !important}
      #mjown-panel .mj-check input{width:26px !important;height:26px !important;accent-color:#9B6FE0 !important;background:#FFFFFF !important;background-color:#FFFFFF !important;box-shadow:none !important}
      #mjown-panel .mj-qty{display:flex !important;justify-content:flex-start !important;gap:26px !important;font-size:17px !important;margin:8px 0 18px !important}
      #mjown-panel .mj-qty label{display:flex !important;align-items:center !important;gap:7px !important;margin:0 !important}
      #mjown-panel .mj-qty input{width:24px !important;height:24px !important;accent-color:#9B6FE0 !important;background:#FFFFFF !important;background-color:#FFFFFF !important;box-shadow:none !important}
      #mjown-panel .mj-head{display:flex !important;align-items:flex-start !important;justify-content:space-between !important;gap:10px !important}
      #mjown-panel .mj-head .mj-version{margin-bottom:0 !important}
      #mjown-panel .mj-updates{display:grid !important;grid-template-columns:1fr 1fr !important;gap:8px !important;margin:14px 0 4px !important}
      #mjown-panel .mj-updates a{font-size:13px !important;line-height:1.45 !important}
      #mjown-panel .mj-step{background:linear-gradient(160deg,#FFFFFF,#FBF7FF) !important;background-color:#FFFFFF !important;border:2px solid #EFE3FF !important;border-radius:26px !important;padding:16px 16px 18px !important;margin-top:16px !important;box-shadow:0 8px 20px rgba(155,111,224,.12) !important;text-align:left !important}
      #mjown-panel .mj-step-head{display:flex !important;align-items:center !important;gap:10px !important;margin-bottom:6px !important}
      #mjown-panel .mj-step-no{flex:0 0 auto !important;width:30px !important;height:30px !important;border-radius:50% !important;background:linear-gradient(135deg,#C39BFA,#9B6FE0) !important;background-color:#A87FE8 !important;color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;font-weight:900 !important;font-size:16px !important;display:flex !important;align-items:center !important;justify-content:center !important;box-shadow:0 5px 12px rgba(155,111,224,.35) !important}
      #mjown-panel .mj-step-title{font-size:18px !important;font-weight:900 !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important}
      #mjown-panel .mj-step-sub{font-size:13px !important;color:#7A5C99 !important;-webkit-text-fill-color:#7A5C99 !important;line-height:1.5 !important;margin:2px 0 10px 40px !important}
      #mjown-panel .mj-toggle{display:flex !important;align-items:center !important;justify-content:space-between !important;gap:12px !important;background:#F8F2FF !important;background-color:#F8F2FF !important;border-radius:20px !important;padding:13px 15px !important;margin:14px 0 0 !important;font-size:16px !important;font-weight:800 !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important}
      #mjown-panel .mj-toggle small{display:block !important;font-size:12px !important;font-weight:700 !important;color:#7A5C99 !important;-webkit-text-fill-color:#7A5C99 !important;margin-top:2px !important}
      #mjown-panel .mj-toggle input{appearance:none !important;-webkit-appearance:none !important;flex:0 0 auto !important;width:58px !important;height:34px !important;border-radius:999px !important;border:2px solid #D8BFFF !important;background:#EFE3FF !important;background-color:#EFE3FF !important;position:relative !important;box-shadow:none !important;padding:0 !important;transition:background .2s !important}
      #mjown-panel .mj-toggle input::after{content:'' !important;position:absolute !important;top:3px !important;left:4px !important;width:24px !important;height:24px !important;border-radius:50% !important;background:#FFFFFF !important;background-color:#FFFFFF !important;box-shadow:0 3px 8px rgba(67,38,95,.30) !important;transition:left .2s !important}
      #mjown-panel .mj-toggle input:checked{background:linear-gradient(135deg,#C39BFA,#9B6FE0) !important;background-color:#A87FE8 !important;border-color:#B388F5 !important}
      #mjown-panel .mj-toggle input:checked::after{left:26px !important}
      #mjown-panel .mj-qty{display:flex !important;gap:0 !important;background:#F1E8FF !important;background-color:#F1E8FF !important;border-radius:999px !important;padding:5px !important;margin:8px 0 2px !important}
      #mjown-panel .mj-qty label{flex:1 !important;display:flex !important;align-items:center !important;justify-content:center !important;margin:0 !important;padding:11px 0 !important;border-radius:999px !important;font-size:16px !important;font-weight:800 !important;color:#7A5C99 !important;-webkit-text-fill-color:#7A5C99 !important}
      #mjown-panel .mj-qty input{position:absolute !important;opacity:0 !important;width:1px !important;height:1px !important}
      #mjown-panel .mj-qty label:has(input:checked){background:linear-gradient(135deg,#C39BFA,#9B6FE0) !important;background-color:#A87FE8 !important;color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;box-shadow:0 6px 14px rgba(155,111,224,.35) !important}
      #mjown-panel .mj-startcard{background:linear-gradient(150deg,#F3EAFF,#E4CCFF) !important;background-color:#EFE3FF !important;border:2px solid #DCC6FF !important;border-radius:26px !important;padding:16px !important;margin-top:16px !important;box-shadow:0 10px 24px rgba(155,111,224,.20) !important}
      #mjown-panel .mj-startrow{display:flex !important;gap:10px !important}
      #mjown-panel .mj-startrow button{margin-top:0 !important}
      #mjown-panel .mj-startrow .primary{flex:1.5 !important;width:auto !important}
      #mjown-panel .mj-startrow #mj-now{flex:1 !important;width:auto !important}
      #mjown-panel .mj-subrow{display:flex !important;gap:10px !important}
      #mjown-panel .mj-subrow button{flex:1 !important;width:auto !important;padding:11px 8px !important;font-size:14px !important}
      #mjown-panel details{text-align:left !important;margin-top:22px !important;background:#F8F2FF !important;background-color:#F8F2FF !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;border-radius:20px !important;padding:12px !important}
      #mjown-panel summary{font-weight:700 !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important}
      #mjown-status{white-space:pre-wrap !important;text-align:left !important;font-size:16px !important;line-height:1.7 !important;margin:18px 0 !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important}
      #mjown-eta-list{text-align:left !important;font-size:13px !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important}
      #mjown-seat{position:fixed !important;inset:0 !important;z-index:2147483647 !important;background:radial-gradient(circle at 50% 34%,rgba(255,255,255,.55),rgba(255,255,255,0) 42%),linear-gradient(165deg,rgba(255,255,255,.62),rgba(246,238,255,.55) 42%,rgba(233,216,255,.50) 76%,rgba(220,198,255,.55)) !important;background-color:rgba(246,238,255,.55) !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;display:flex !important;flex-direction:column !important;align-items:center !important;justify-content:center !important;gap:16px !important;font:700 34px "Hiragino Maru Gothic ProN","Hiragino Sans",-apple-system,sans-serif !important;pointer-events:none !important;text-align:center !important;padding:20px !important;box-sizing:border-box !important}
      #mjown-seat.ready{background:linear-gradient(90deg,#D3B3FF,#B388F5) !important;background-color:#B388F5 !important;color:#35184F !important;-webkit-text-fill-color:#35184F !important;inset:auto !important;top:0 !important;left:0 !important;right:0 !important;height:76px !important;font-size:27px !important;flex-direction:column !important;justify-content:center !important;border-bottom:3px solid rgba(255,255,255,.85) !important;box-shadow:0 8px 22px rgba(139,92,196,.30) !important}
      #mjown-seat small{font-size:15px !important;font-weight:700 !important;opacity:.95 !important;color:inherit !important;-webkit-text-fill-color:inherit !important}
      body.mjown-ready{box-shadow:inset 0 0 0 8px #B388F5 !important}
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  // ---------- ウィンドウ側 ----------
  if (isSeat) {
    let cartDone = false;

    // ===== ETA監視（記録専用・追加通信なし） =====
    // 順番待ち通信の応答と画面表示を読むだけ。購入・カート・席時刻には使わない。
    // 既存のETAプローブ（メイン画面側・席時刻再計算）とは別に、予想と実績の誤差を残す。
    // 保存キーは etaMon: で分け、再スタートで消える eta: とは競合させない。
    const ETA_MON_STALE_SEC = 90;    // この秒数ETAが確認できなければ予想を表示しない
    const ETA_MON_ALERT_SEC = 60;    // ETAが取れない状態が続いたら通知として記録する
    const ETA_MON_GAP_SEC = 15;      // 計測が空いたら「止まっていた」と記録する
    const ETA_MON_RESUME_SEC = 60;   // 止まった直後の通過は時刻を確定させない
    let etaMonIncoming = null;       // 次の計測で記録するETA {at,lo,hi,src} / {none:true}
    let etaMonCommOk = 0;
    let etaMonCommError = null;
    let etaMonPollContinueAt = 0;

    function etaMonValidSeconds(n) { return Number.isFinite(n) && n >= 0 && n <= 86400; }
    function isQueuePoll(url) {
      return /queue\/poll|throttle|ThrottlePoll/i.test(String(url || ''));
    }
    // 画面表示「約○分」「○〜○分」を読む。上限のない表示（○分以上）は予想に使わない
    function readDisplayedEta(text) {
      const t = String(text || '').normalize('NFKC');
      if (/\d+\s*(分|時間)\s*以上/.test(t)) return null;
      let m = /(\d+)\s*[〜~\-–]\s*(\d+)\s*分/.exec(t);
      if (m) {
        const lo = Number(m[1]) * 60, hi = Number(m[2]) * 60;
        return etaMonValidSeconds(hi) && lo <= hi ? { lo, hi } : null;
      }
      m = /(\d+)\s*分\s*未満/.exec(t);
      if (m) return { lo: 0, hi: Number(m[1]) * 60 };
      m = /約\s*(\d+)\s*分/.exec(t) || /予想待ち時間[^0-9]{0,12}(\d+)\s*分/.exec(t);
      if (m && etaMonValidSeconds(Number(m[1]) * 60)) return { lo: Number(m[1]) * 60, hi: Number(m[1]) * 60 };
      return null;
    }
    function etaMonState(state) {
      // 順番待ち通信が続いている間は、画面判定が決済寄りでも監視上は待機中として扱う
      if ((state === 'checkout' || state === 'soldout') && Date.now() - etaMonPollContinueAt < 20000) return 'QUEUE';
      return { queue: 'QUEUE', checkout: 'CHECKOUT', cart: 'CART', stock: 'STOCK', soldout: 'STOCK', done: 'THANKS' }[state] || 'UNKNOWN';
    }
    function etaMonEvent(sess, now, type, message) {
      sess.events.push([now, type, message]);
      if (sess.events.length > 60) sess.events.splice(0, sess.events.length - 60);
    }
    function etaMonArchive(sess) {
      if (!sess || sess.archivedAt) return;
      sess.archivedAt = Date.now();
      const hist = load('etaMon:hist:' + seatNo, []);
      const list = (Array.isArray(hist) ? hist : []).filter((x) => x && x.id !== sess.id);
      list.push(sess);
      save('etaMon:hist:' + seatNo, list.slice(-40));
    }
    function etaMonNewSession(kind, now) {
      return {
        id: runId + ':' + seatNo + ':' + now.toString(36), runId, seat: seatNo, kind,
        startedAt: now, enteredAt: kind === 'queue' ? now : null,
        state: '', seenAt: now, lastQueueAt: null, gap: null,
        firstEta: null, latestEta: null, lastEta: null, preds: [],
        passCandidate: null, passedAt: null, passFrom: null, passExact: null,
        comm: { okAt: 0, error: null }, states: [], events: [],
        etaMissingSince: 0, etaAlerted: false, commAlerted: false, archivedAt: null,
      };
    }
    // 従来の eta:席（状態表示用）にも最新値を残す
    function recordLegacyEta(eta) {
      const seconds = Math.round((eta.lo + eta.hi) / 2);
      const prev = load('eta:' + seatNo, null);
      const entry = { etaSeconds: seconds, at: eta.at, predictedPassAt: eta.at + seconds * 1000, source: eta.src };
      const history = prev && prev.runId === runId && Array.isArray(prev.history) ? prev.history : [];
      history.push(entry);
      save('eta:' + seatNo, Object.assign({ runId, seat: seatNo, firstEtaAt: prev && prev.runId === runId && prev.firstEtaAt || entry.at }, entry, { history: history.slice(-100) }));
    }
    function etaMonRecordEta(sess, eta) {
      sess.latestEta = Object.assign({ seenAt: eta.at }, eta);
      sess.lastEta = sess.latestEta;
      if (!sess.firstEta) sess.firstEta = sess.latestEta;
      const mid = eta.at + (eta.lo + eta.hi) * 500;
      const last = sess.preds[sess.preds.length - 1];
      const moved = !last || Math.abs((last[0] + (last[1] + last[2]) * 500) - mid) >= 5000;
      if (moved || eta.at - last[0] >= 30000) sess.preds.push([eta.at, eta.lo, eta.hi, eta.src]);
      if (sess.preds.length > 200) {
        const half = sess.preds.length >> 1;
        sess.preds = sess.preds.filter((_, idx) => idx >= half || idx % 2 === 0);
      }
      recordLegacyEta(eta);
    }
    function etaMonApplyEta(sess, text, now) {
      if (etaMonIncoming) {
        if (etaMonIncoming.none) sess.latestEta = null;
        else etaMonRecordEta(sess, etaMonIncoming);
        etaMonIncoming = null;
        return;
      }
      const current = sess.latestEta;
      const fresh = current && now - current.seenAt <= ETA_MON_STALE_SEC * 1000;
      if (fresh && current.src !== 'display') return;
      if (sess.comm.okAt && now - sess.comm.okAt > ETA_MON_STALE_SEC * 1000) return;
      const shown = readDisplayedEta(text);
      if (!shown) { if (current && current.src === 'display') sess.latestEta = null; return; }
      if (fresh && current.lo === shown.lo && current.hi === shown.hi && now - current.at < 60000) { current.seenAt = now; return; }
      etaMonRecordEta(sess, { at: now, lo: shown.lo, hi: shown.hi, src: 'display' });
    }
    function etaMonCurrentEta(sess, now) {
      const e = sess && sess.state === 'QUEUE' && sess.latestEta;
      if (!e || now - e.seenAt > ETA_MON_STALE_SEC * 1000) return null;
      return e;
    }
    // 実通過は画面の切り替わりだけで判定し、ETAが0になっても通過とは扱わない
    function etaMonitorUpdate(state, text) {
      const run = load('run', null);
      if (!run || !run.active || run.id !== runId) return null;
      const now = Date.now();
      const monState = etaMonState(state);
      let sess = load('etaMon:seat:' + seatNo, null);
      if (sess && (sess.runId !== runId || now - sess.startedAt > 6 * 60 * 60 * 1000)) {
        etaMonArchive(sess);
        sess = null;
      }
      if (monState === 'QUEUE' && (!sess || sess.passedAt || sess.kind === 'direct')) {
        if (sess) etaMonArchive(sess);
        sess = etaMonNewSession('queue', now);
      }
      if (!sess && ['CHECKOUT', 'STOCK', 'CART', 'THANKS'].includes(monState)) {
        sess = etaMonNewSession('direct', now);
      }
      if (!sess) return null;
      if (now - sess.seenAt > ETA_MON_GAP_SEC * 1000 && sess.state) {
        sess.gap = { from: sess.seenAt, to: now };
        etaMonEvent(sess, now, 'info', '計測が止まっていました（裏のタブ・画面オフなど）');
      }
      sess.seenAt = now;
      if (etaMonCommOk > sess.comm.okAt) sess.comm.okAt = etaMonCommOk;
      sess.comm.error = etaMonCommError;
      if (monState !== sess.state) {
        sess.states.push([now, monState]);
        if (sess.states.length > 100) sess.states.shift();
        sess.state = monState;
      }
      if (monState === 'QUEUE') {
        sess.lastQueueAt = now;
        sess.passCandidate = null;
        etaMonApplyEta(sess, text, now);
      }
      let justPassed = false;
      if (sess.kind === 'queue' && !sess.passedAt && ['CHECKOUT', 'STOCK', 'THANKS'].includes(monState)) {
        if (!sess.passCandidate) sess.passCandidate = now;
        else if (now - sess.passCandidate >= 1500) {
          sess.passedAt = sess.passCandidate;
          const resumed = sess.gap && sess.passedAt - sess.gap.to <= ETA_MON_RESUME_SEC * 1000;
          sess.passFrom = resumed ? Math.min(sess.gap.from, sess.lastQueueAt || sess.passedAt) : (sess.lastQueueAt || sess.passedAt);
          sess.passExact = sess.passedAt - sess.passFrom <= ETA_MON_GAP_SEC * 1000;
          etaMonEvent(sess, now, 'pass', '順番待ちを通過しました');
          justPassed = true;
        }
      }
      if (monState === 'QUEUE' && !etaMonCurrentEta(sess, now)) {
        if (!sess.etaMissingSince) sess.etaMissingSince = now;
        if (!sess.etaAlerted && now - sess.etaMissingSince >= ETA_MON_ALERT_SEC * 1000) {
          sess.etaAlerted = true;
          etaMonEvent(sess, now, 'error', 'ETAを取得できません');
        }
      } else {
        if (sess.etaAlerted && monState === 'QUEUE') etaMonEvent(sess, now, 'info', 'ETAの取得が再開しました');
        sess.etaMissingSince = 0;
        sess.etaAlerted = false;
      }
      if (etaMonCommError && !sess.commAlerted) {
        sess.commAlerted = true;
        etaMonEvent(sess, now, 'error', '順番待ちの通信エラー（' + etaMonCommError.text + '）');
      }
      if (!etaMonCommError && sess.commAlerted) {
        sess.commAlerted = false;
        etaMonEvent(sess, now, 'info', '順番待ちの通信が回復しました');
      }
      save('etaMon:seat:' + seatNo, sess);
      if (justPassed) etaMonArchive(sess);
      return {
        state: sess.state, kind: sess.kind,
        firstEta: sess.firstEta, latestEta: sess.latestEta, lastEta: sess.lastEta,
        passedAt: sess.passedAt, passFrom: sess.passFrom, passExact: sess.passExact,
        commError: sess.comm.error, etaAlerted: sess.etaAlerted, seenAt: sess.seenAt,
      };
    }
    function etaMonReadQueueResponse(status, text) {
      const now = Date.now();
      if (status >= 400) {
        etaMonCommError = { at: now, text: 'HTTP ' + status };
      } else {
        etaMonCommOk = now;
        etaMonCommError = null;
        const body = String(text || '');
        if (/PollComplete/.test(body) && !/PollContinue/.test(body)) etaMonPollContinueAt = 0;
        const m = /queueEtaSeconds\\?"?\s*:\s*(null|-?\d+(?:\.\d+)?)/.exec(body);
        if (/PollContinue/.test(body) || m) etaMonPollContinueAt = now;
        if (m) {
          const sec = m[1] === 'null' ? NaN : Number(m[1]);
          etaMonIncoming = etaMonValidSeconds(sec) ? { at: now, lo: sec, hi: sec, src: 'poll' } : { none: true };
        }
      }
      try { etaMonitorUpdate(detectState(), pageText()); } catch (_) {}
    }
    function etaMonReadQueueFailure(message) {
      // 画面が切り替わる時の中断を通信エラーと数えないよう、少し待ってから記録する
      setTimeout(() => {
        if (etaMonCommOk && Date.now() - etaMonCommOk < 1500) return;
        etaMonCommError = { at: Date.now(), text: message };
        try { etaMonitorUpdate(detectState(), pageText()); } catch (_) {}
      }, 1500);
    }
    // fetch / XMLHttpRequest の応答を読むだけ（自分からは通信しない・元の応答はそのまま返す）
    const origFetch = window.fetch;
    if (origFetch && !window.__mjownFetchHooked) {
      window.__mjownFetchHooked = true;
      window.fetch = function (...args) {
        const result = origFetch.apply(this === undefined ? window : this, args);
        try {
          const url = typeof args[0] === 'string' ? args[0] : args[0] && args[0].url;
          if (isQueuePoll(url) && result && typeof result.then === 'function') {
            result.then((res) => {
              try {
                const status = res.status;
                res.clone().text().then((t) => etaMonReadQueueResponse(status, t), () => {});
              } catch (_) {}
            }, (err) => { if (!err || err.name !== 'AbortError') etaMonReadQueueFailure('つながりません'); });
          }
        } catch (_) {}
        return result;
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
            let text = '';
            try { text = this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText; } catch (_) {}
            etaMonReadQueueResponse(this.status, text);
          });
          this.addEventListener('error', () => etaMonReadQueueFailure('つながりません'));
          this.addEventListener('timeout', () => etaMonReadQueueFailure('時間切れ'));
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
      const displayedEta = readDisplayedEta(pageText());
      const waitMatch = displayedEta ? [null, String(Math.ceil(displayedEta.hi / 60))] : null;
      const prev = load('seat:' + seatNo, null);
      const frameAt = (load('open:' + seatNo, {}) || {}).at || null;
      const text = pageText();
      const authError = /セッションの有効期限|セッションが切れ|再度ログイン|認証エラー|ログインしてください|session (has )?expired|please log in/i.test(text);
      const unexpected = prev && prev.runId === runId && (prev.state === 'checkout' || prev.state === 'queue') && state === 'page';
      let sessionSuspect = /\/account\/login|\/login/.test(location.pathname)
        ? 'ログイン画面へ遷移'
        : authError ? '認証エラー文言を検知'
        : unexpected ? '予期しないURL遷移: ' + location.pathname
        : null;
      // 異常表示を維持: 一度疑いが出たら、チェックアウト画面に戻るまで解除しない
      if (!sessionSuspect && prev && prev.runId === runId && prev.sessionSuspect && state !== 'checkout') {
        sessionSuspect = prev.sessionSuspect;
      }
      const lastNormalAt = !sessionSuspect && state !== 'closed' && state !== 'captcha' ? Date.now() : (prev && prev.lastNormalAt || null);
      const lastCommOkAt = prev && prev.runId === runId ? (prev.lastCommOkAt || null) : null;
      const history = prev && prev.runId === runId && Array.isArray(prev.abnormalHistory) ? prev.abnormalHistory.slice() : [];
      if (sessionSuspect && !(prev && prev.sessionSuspect === sessionSuspect)) {
        history.push({ at: Date.now(), reason: sessionSuspect, url: location.href });
      }
      const health = sessionSuspect ? 'abnormal' : (prev && prev.sessionSuspect ? 'cleared-unconfirmed' : (lastCommOkAt ? 'comm-ok-unconfirmed' : 'unconfirmed'));
      const queueEnteredAt = prev && prev.runId === runId && prev.queueEnteredAt ? prev.queueEnteredAt : (state === 'queue' ? Date.now() : null);
      const passedAt = prev && prev.runId === runId && prev.passedAt
        ? prev.passedAt
        : (state === 'checkout' || state === 'soldout' ? Date.now() : null);
      const preserved = {};
      if (prev && prev.runId === runId) {
        ['readyLoggedAt','passedTransitionAt','cart','cartAt','cartResult','cartError','cartVerifiedAt','cartItems','removedSoldout','removedAt','assistedAt','notifiedAt','closedReloadAt','refreshedAt'].forEach((k) => {
          if (prev[k] !== undefined) preserved[k] = prev[k];
        });
      }
      const etaMon = etaMonitorUpdate(state, text);
      save('seat:' + seatNo, Object.assign({
        runId, seat: seatNo, state, url: location.href, at: Date.now(), frameAt, passedAt, queueEnteredAt, sessionSuspect, lastNormalAt, lastSeenAt: Date.now(), lastCommOkAt, abnormalHistory: history.slice(-20), health, commSuspect: prev && prev.runId === runId ? (prev.commSuspect || null) : null, lastCommAt: prev && prev.runId === runId ? (prev.lastCommAt || null) : null,
        waitMinutes: waitMatch ? Number(waitMatch[1]) : null,
        eta: load('eta:' + seatNo, null),
        etaMon,
      }, preserved, extra || {}));
      return state;
    }
    function payableSeats() {
      // 決済できるウィンドウの一覧。自分が該当する場合は必ず含める。
      const run = load('run', null);
      const cfg = config();
      const releaseAt = (run && run.releaseAt) || todayAt(cfg.releaseTime);
      const list = [];
      if (serverNow() >= releaseAt) {
        for (let seat = 1; seat <= cfg.seats; seat++) {
          const info = load('seat:' + seat, null);
          if (info && run && info.runId === run.id && info.state === 'checkout') list.push(seat);
        }
      }
      if (!list.includes(seatNo)) list.push(seatNo);
      return list.sort((a, b) => a - b);
    }
    let seatMinimized = false;
    try { seatMinimized = sessionStorage.getItem(PREFIX + 'seatMinimized') === '1'; } catch (_) {}
    function renderSeat(state, ready) {
      ensureStyle();
      let el = document.getElementById('mjown-seat');
      if (!el) {
        el = document.createElement('div');
        el.id = 'mjown-seat';
        document.documentElement.appendChild(el);
      }
      // 小さく／戻すボタン（待機表示だけ）。表示本体はタップを通すので、
      // ロゴなどページ側の操作を塞がない。ボタンだけタップを受ける。
      if (!el.__mjownBound) {
        el.__mjownBound = true;
        el.addEventListener('click', (event) => {
          const btn = event.target && event.target.closest ? event.target.closest('[data-mj-seat-toggle]') : null;
          if (!btn) return;
          seatMinimized = !seatMinimized;
          try { sessionStorage.setItem(PREFIX + 'seatMinimized', seatMinimized ? '1' : '0'); } catch (_) {}
          renderSeat(detectState(), serverNow() >= ((load('run', null) || {}).releaseAt || 0) && detectState() === 'checkout');
        });
      }
      const toggleBtn = `<button type="button" data-mj-seat-toggle="1" style="pointer-events:auto !important;position:absolute !important;top:12px !important;right:12px !important;min-width:104px !important;min-height:48px !important;border:2px solid #B388F5 !important;border-radius:999px !important;background:rgba(255,255,255,.96) !important;background-color:rgba(255,255,255,.96) !important;color:#5E3A8C !important;-webkit-text-fill-color:#5E3A8C !important;font:800 15px \"Hiragino Maru Gothic ProN\",\"Hiragino Sans\",-apple-system,sans-serif !important;box-shadow:0 8px 20px rgba(139,92,196,.26) !important">${seatMinimized ? '大きくする' : '小さくする'}</button>`;
      el.className = ready ? 'ready' : (seatMinimized ? 'minimized' : '');
      // 決済できるウィンドウは上部に帯だけ出し、下の決済画面が見えるようにする。
      // タブ一覧でも分かるようタイトルも決済OK表記にする。
      // それ以外（順番待ち等）は半透明の待機表示。どちらもタップはページへ通す。
      el.style.cssText = ready
        ? 'position:fixed !important;top:0 !important;left:0 !important;right:0 !important;height:76px !important;z-index:2147483647 !important;color-scheme:only light !important;background:linear-gradient(90deg,rgba(211,179,255,.96),rgba(179,136,245,.96)) !important;background-color:rgba(179,136,245,.96) !important;color:#35184F !important;-webkit-text-fill-color:#35184F !important;display:flex !important;flex-direction:column !important;align-items:center !important;justify-content:center !important;gap:2px !important;font:900 27px/1.2 "Hiragino Maru Gothic ProN","Hiragino Sans",-apple-system,sans-serif !important;pointer-events:none !important;text-align:center !important;padding:8px 12px !important;box-sizing:border-box !important;border-bottom:3px solid rgba(255,255,255,.85) !important;box-shadow:0 8px 22px rgba(139,92,196,.30) !important;visibility:visible !important;opacity:1 !important'
        : seatMinimized
          ? 'position:fixed !important;top:10px !important;right:10px !important;left:auto !important;bottom:auto !important;width:auto !important;height:auto !important;z-index:2147483647 !important;color-scheme:only light !important;background:rgba(255,255,255,.94) !important;background-color:rgba(255,255,255,.94) !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;display:flex !important;flex-direction:row !important;align-items:center !important;justify-content:center !important;gap:10px !important;font:800 17px/1.2 "Hiragino Maru Gothic ProN","Hiragino Sans",-apple-system,sans-serif !important;pointer-events:none !important;text-align:center !important;padding:10px 12px !important;box-sizing:border-box !important;border:2px solid #C9A8F5 !important;border-radius:999px !important;box-shadow:0 8px 20px rgba(139,92,196,.26) !important;visibility:visible !important;opacity:1 !important'
          : 'position:fixed !important;inset:0 !important;z-index:2147483647 !important;color-scheme:only light !important;background:radial-gradient(circle at 50% 34%,rgba(255,255,255,.55),rgba(255,255,255,0) 42%),linear-gradient(165deg,rgba(255,255,255,.62),rgba(246,238,255,.55) 42%,rgba(233,216,255,.50) 76%,rgba(220,198,255,.55)) !important;background-color:rgba(246,238,255,.55) !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;display:flex !important;flex-direction:column !important;align-items:center !important;justify-content:center !important;gap:14px !important;font:700 30px "Hiragino Maru Gothic ProN","Hiragino Sans",-apple-system,sans-serif !important;pointer-events:none !important;text-align:center !important;padding:20px !important;box-sizing:border-box !important;visibility:visible !important;opacity:1 !important';
      el.innerHTML = ready
        ? `<div>▶ 決済OK　No.${seatNo}</div><small style="font-size:15px;font-weight:800">決済OK: ${payableSeats().join('・')}</small>`
        : seatMinimized
          ? `<span>No.${seatNo} ${STATE_LABEL[state] || state}</span><button type="button" data-mj-seat-toggle="1" style="pointer-events:auto !important;min-width:92px !important;min-height:44px !important;border:2px solid #B388F5 !important;border-radius:999px !important;background:linear-gradient(135deg,#C39BFA,#9B6FE0) !important;background-color:#A87FE8 !important;color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important;font:800 14px \"Hiragino Maru Gothic ProN\",\"Hiragino Sans\",-apple-system,sans-serif !important">大きくする</button>`
          : `${toggleBtn}<div style="width:132px;height:132px;border:4px solid #B388F5;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;background:rgba(255,255,255,.88);background-color:rgba(255,255,255,.88);color:#43265F;-webkit-text-fill-color:#43265F;box-shadow:0 16px 34px rgba(139,92,196,.24)"><small style="font-size:14px;letter-spacing:.18em">WINDOW</small><div style="font-size:46px;line-height:1">No.${seatNo}</div></div><small>待機中 — このタブはそのままにしてください</small><small>${STATE_LABEL[state] || state}</small>`;
      document.body && document.body.classList.toggle('mjown-ready', !!ready);
      const title = ready ? `【決済OK】No.${seatNo}` : `No.${seatNo} ${STATE_LABEL[state] || state}`;
      if (document.title !== title) document.title = title;
    }

    function recordComm(kind, status, ok) {
      const prev = load('seat:' + seatNo, {}) || {};
      const patch = { lastCommAt: Date.now(), lastCommKind: kind, lastCommStatus: status };
      if (ok) patch.lastCommOkAt = Date.now();
      if (status === 401 || status === 403) patch.commSuspect = '認証・アクセス異常の疑い（HTTP ' + status + '）';
      else if (status >= 500) patch.commSuspect = 'サーバーエラー（HTTP ' + status + '）';
      else if (ok) patch.commSuspect = null;
      save('seat:' + seatNo, Object.assign({}, prev, patch));
    }
    async function seatFetch(kind, url, opts) {
      try {
        const res = await fetch(url, opts);
        recordComm(kind, res.status, res.ok);
        return res;
      } catch (e) {
        recordComm(kind, 'timeout/error', false);
        throw e;
      }
    }

    let cartBusy = false;
    let cartCooldownUntil = 0;
    // カートは全ウィンドウ共有。複数席が同時に入れ替えると重複・競合するので、
    // localStorageのロックで1席だけがカート操作し、全体でも短時間に繰り返さない。
    function acquireCartLock(minIntervalMs) {
      const now = Date.now();
      const lock = load('cartLock', null);
      if (lock && lock.runId === runId && lock.seat !== seatNo && now - (lock.at || 0) < 15000) return false;
      const last = load('cartLastCheck', null);
      if (last && last.runId === runId && now - (last.at || 0) < (minIntervalMs || 0)) return false;
      save('cartLock', { runId, seat: seatNo, at: now });
      save('cartLastCheck', { runId, seat: seatNo, at: now });
      return true;
    }
    function releaseCartLock() {
      const lock = load('cartLock', null);
      if (lock && lock.runId === runId && lock.seat === seatNo) localStorage.removeItem(PREFIX + 'cartLock');
    }
    let cartAttempts = 0;
    let lastCartAttemptAt = 0;
    let lastNoStockLogAt = 0;
    let lastCartPrepFailAt = 0;
    // 入場リンク（枠取り用直カート）のvariant ID一覧。
    // 設定のframeUrlだけでなく、スタート時に確定したframeStatusのURL・
    // 手動リンクも見る（自動選択で変わった場合に古いIDだけ見て残す事故防止）。
    // IDは文字列で比較する（cart.js側が文字列で返っても一致させる）。
    function frameVariantIds(cfg) {
      const ids = new Set();
      const urls = [cfg && cfg.frameUrl, cfg && cfg.manualFrameUrl];
      try { const fs = load('frameStatus', null); if (fs && fs.url) urls.push(fs.url); } catch (_) {}
      for (const u of urls) {
        const m = String(u || '').match(/\/cart\/([^?#]+)/);
        if (!m) continue;
        for (const part of m[1].split(',')) {
          const id = String(part).split(':')[0].trim();
          if (/^\d+$/.test(id)) ids.add(id);
        }
      }
      return ids;
    }
    function isFrameItem(item, frameIds) {
      return frameIds.has(String(item && item.variant_id));
    }
    // 枠取り・売り切れ商品を除去し、再取得して消えたことを確認する。
    // 消えていなければ variant_id 指定で1回だけ再試行し、それでも残れば
    // { ok:false } を返す（呼び出し側は追加しない）。成否は必ずログに出す。
    async function removeCartItems(bad, label) {
      if (!bad.length) return { ok: true, removed: [] };
      const names = bad.map((i) => i.product_title || i.title).join('、');
      for (const item of bad) {
        try {
          await seatFetch('cart-change', '/cart/change.js', {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: item.key || item.variant_id, quantity: 0 }),
          });
        } catch (_) {}
      }
      const stillThere = async () => {
        try {
          const res = await seatFetch('cart', '/cart.js', { credentials: 'include', cache: 'no-store' });
          if (!res.ok) return null;
          const cart = await res.json();
          const items = Array.isArray(cart.items) ? cart.items : [];
          const badKeys = new Set(bad.map((i) => String(i.key || i.variant_id)));
          const badVars = new Set(bad.map((i) => String(i.variant_id)));
          return items.filter((i) => badKeys.has(String(i.key || i.variant_id)) || badVars.has(String(i.variant_id)));
        } catch (_) { return null; }
      };
      let remain = await stillThere();
      if (remain && remain.length) {
        for (const item of remain) {
          try {
            await seatFetch('cart-change', '/cart/change.js', {
              method: 'POST', credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: item.variant_id, quantity: 0 }),
            });
          } catch (_) {}
        }
        remain = await stillThere();
      }
      if (remain === null) {
        appendLog('WARNING', seatNo, `${label}: 除去後のカート確認に失敗（${names}）`);
        return { ok: false, removed: [] };
      }
      if (remain.length) {
        appendLog('WARNING', seatNo, `${label}: 除去できず残っています（${remain.map((i) => i.product_title || i.title).join('、')}）`);
        return { ok: false, removed: [] };
      }
      appendLog('WARNING', seatNo, `${label}: 除去を確認しました（${names}）`);
      heartbeat({ removedSoldout: bad.map((i) => i.product_title || i.title), removedAt: Date.now() });
      return { ok: true, removed: bad };
    }
    // カート追加の前に、枠取り商品と売り切れ商品をカートから除去し、
    // 残っている種類数を数える。これをしないと枠取り商品が残ったまま
    // 最大種類数ぶん追加されて、合計が上限を超えてしまう。
    // 除去・確認に失敗したら null を返し、追加しない（次の周期で再試行）。
    async function prepareCart(cfg, products) {
      try {
        const cartRes = await seatFetch('cart', '/cart.js', { credentials: 'include', cache: 'no-store' });
        if (!cartRes.ok) return null;
        const cart = await cartRes.json();
        const items = Array.isArray(cart.items) ? cart.items : [];
        const available = new Map();
        for (const product of products || []) {
          for (const variant of product.variants || []) available.set(String(variant.id), !!variant.available);
        }
        const frameIds = frameVariantIds(cfg);
        const bad = items.filter((item) => isFrameItem(item, frameIds)
          || (available.has(String(item.variant_id)) && !available.get(String(item.variant_id))));
        // 枠取り商品が残ったまま対象を追加しない。除去を確認できなければ追加しない
        const removed = await removeCartItems(bad, 'カート追加前に除去');
        if (!removed.ok) return null;
        const badVars = new Set(bad.map((i) => String(i.variant_id)));
        const remainingIds = new Set(items.filter((i) => !badVars.has(String(i.variant_id))).map((i) => i.variant_id));
        const capacity = Math.max(0, (Number(cfg.maxKinds) || 4) - remainingIds.size);
        return { remainingIds, capacity };
      } catch (_) {
        return null;
      }
    }
    async function addToCart(picked, quantity) {
      // サイトへ戻らず、チェックアウト画面のままカートへ追加する（再キュー回避）
      const items = picked.map((x) => ({ id: x.id, quantity }));
      const res = await seatFetch('cart-add', '/cart/add.js', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      let detail = '';
      try {
        const text = await res.clone().text();
        try {
          const data = JSON.parse(text);
          detail = data.description || data.message || data.errors || '';
          if (detail && typeof detail !== 'string') detail = JSON.stringify(detail);
        } catch (_) { detail = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200); }
      } catch (_) {}
      return { ok: res.ok, status: res.status, detail };
    }
    async function finishPicked(picked, cfg, state) {
      if (!picked.length) {
        if (Date.now() - lastNoStockLogAt >= 30000) {
          lastNoStockLogAt = Date.now();
          appendLog('DEBUG', seatNo, '在庫確認: 対象なし（売り切れ／未発売）');
        }
        return;
      }
      cartAttempts++;
      lastCartAttemptAt = Date.now();
      appendLog('INFO', seatNo, `カート追加: ${picked.map((x) => `${x.title}×${cfg.quantity}`).join('、')}`);
      const result = await addToCart(picked, cfg.quantity);
      if (result.ok) {
        appendLog('INFO', seatNo, `✅ カート追加成功（${picked.length}種類×${cfg.quantity}個）${state === 'queue' ? '（順番待ち中・画面はそのまま）' : ''}`);
        heartbeat({ cart: picked.map((x) => x.title), cartAt: Date.now(), cartResult: 'ok' });
        if (state === 'queue') {
          // 順番待ち中は再読み込みしない（順番を壊さない）。
          // 売り切れが出たら入れ替えられるよう、監視は続ける。
          cartAttempts = 0;
          return;
        }
        cartDone = true;
        location.reload();
        return;
      }
      const soldout = /売り切れ|在庫|sold out|not available|unavailable/i.test(result.detail || '');
      appendLog('WARNING', seatNo, `${soldout ? '売り切れ' : 'カート追加失敗'}（HTTP ${result.status}${result.detail ? ' / ' + result.detail : ''}）`);
      heartbeat({ cartResult: soldout ? 'soldout' : 'error', cartError: result.detail || ('HTTP ' + result.status), cartAt: Date.now() });
      if (state === 'queue') {
        // 順番待ち中は失敗しても止め切らず、間隔を空けて入れ替えを続ける
        if (cartAttempts >= 3) { cartAttempts = 0; cartCooldownUntil = Date.now() + 30000; }
        else cartCooldownUntil = Date.now() + 10000;
      } else if (cartAttempts >= 3) cartDone = true;
    }

    async function tryCart(cfg, state) {
      if (cartDone || cartBusy || verifying) return;
      if (Date.now() < cartCooldownUntil) return;
      if (cartAttempts && Date.now() - lastCartAttemptAt < 5000) return;
      if (!cfg.buyAll && !splitWords(cfg.keywords).length) return;
      // 共有カートの競合防止: 全席で5秒に1回まで、操作は1席だけ
      if (!acquireCartLock(5000)) return;
      cartBusy = true;
      try { await tryCartInner(cfg, state); } finally { cartBusy = false; releaseCartLock(); }
    }
    async function tryCartInner(cfg, state) {
      const keywords = cfg.buyAll ? [] : splitWords(cfg.keywords);
      const excludes = splitWords(cfg.excludeKeywords);
      if (!cfg.buyAll && !keywords.length) return;
      let products;
      try {
        const res = await seatFetch('products','/products.json?limit=250', { credentials: 'include', cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        products = Array.isArray(data.products) ? data.products : [];
      } catch (e) {
        appendLog('WARNING', seatNo, '在庫確認／カート追加エラー: ' + String(e && e.message || e));
        return;
      }
      // 追加前に枠取り商品・売り切れを除去し、残り種類数から追加できる上限を出す
      const prep = await prepareCart(cfg, products);
      if (!prep) {
        if (Date.now() - lastCartPrepFailAt >= 10000) {
          lastCartPrepFailAt = Date.now();
          appendLog('WARNING', seatNo, 'カート確認・除去に失敗したため、今回は追加しません（再試行します）');
        }
        return;
      }
      if (prep.capacity <= 0) {
        if (state !== 'queue') {
          appendLog('INFO', seatNo, 'カートはすでに最大種類数のため追加しません');
          cartDone = true;
        }
        // 順番待ち中は、売り切れが出たときに入れ替えられるよう監視を続ける
        return;
      }
      const limit = prep.capacity;
      const picked = [];
      try {
        if (cfg.buyAll) {
          for (const product of products) {
            if (picked.length >= limit) break;
            const variant = (product.variants || []).find((v) => v.available && !prep.remainingIds.has(v.id));
            if (variant) picked.push({ id: variant.id, title: product.title });
          }
        } else {
          // キーワード1行でも、その語を含む商品を複数種類拾う。
          // （例: 「スフレ」1行でスフレ系を最大種類数まで）
          // 重複した行は無関係（同じ結果になる）。複数キーワードのときは
          // 1つ目の語で枠を埋め切らないよう、各語から順番に1件ずつ拾う。
          const uniqueKeywords = [...new Map(keywords.map((k) => [k.toLowerCase(), k])).values()];
          const candidatesByKeyword = uniqueKeywords.map((keyword) => {
            // 書式: Z072 / Z072-2（SKU完全一致） / Z072:シーソルト（味指定） / 商品名:味
            const [mainPart, variantPart] = keyword.split(/[:/]/).map((x) => (x || '').trim());
            const kw = mainPart.toLowerCase();
            const vw = (variantPart || '').toLowerCase();
            const candidates = [];
            for (const product of products) {
              const productHay = [product.title, product.handle, product.tags].join(' ').toLowerCase();
              if (excludes.some((x) => productHay.includes(x.toLowerCase()))) continue;
              for (const variant of product.variants || []) {
                if (!variant.available) continue;
                // すでにカートにある商品は種類数を増やさないので追加対象から外す
                if (prep.remainingIds.has(variant.id)) continue;
                const sku = String(variant.sku || '').toLowerCase();
                const variantHay = [variant.title, variant.option1, variant.option2, variant.option3, variant.sku]
                  .join(' ').toLowerCase();
                const mainMatch = sku === kw || productHay.includes(kw) || variantHay.includes(kw);
                const variantMatch = !vw || variantHay.includes(vw);
                if (mainMatch && variantMatch) {
                  candidates.push({
                    id: variant.id,
                    sku: variant.sku || '',
                    price: Number(variant.price) || 0,
                    title: product.title + ' ' + (variant.title || ''),
                    exact: sku === kw,
                  });
                  break; // 同じ商品からは1種類だけ（味違いで枠を埋めない）
                }
              }
            }
            // SKU完全一致を先に拾う
            candidates.sort((a, b) => (b.exact ? 1 : 0) - (a.exact ? 1 : 0));
            return candidates;
          });
          for (let round = 0; picked.length < limit; round++) {
            let addedInRound = false;
            for (const candidates of candidatesByKeyword) {
              if (picked.length >= limit) break;
              const item = candidates[round];
              if (!item || picked.some((x) => x.id === item.id)) continue;
              picked.push(item);
              addedInRound = true;
            }
            if (!addedInRound) break;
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
            picked.push(...filtered.slice(0, limit));
          }
        }
        if (picked.length) appendLog('INFO', seatNo, `在庫が出ました: 対象 ${picked.length} 件`);
        await finishPicked(picked, cfg, state);
      } catch (e) {
        appendLog('WARNING', seatNo, '在庫確認／カート追加エラー: ' + String(e && e.message || e));
        // 次の周期で再試行
      }
    }

    async function verifyCart(state) {
      if (verifying || cartBusy || Date.now() - lastVerify < 8000) return;
      if (!acquireCartLock(5000)) return;
      verifying = true;
      lastVerify = Date.now();
      try {
        const cartRes = await seatFetch('cart','/cart.js', { credentials: 'include', cache: 'no-store' });
        if (!cartRes.ok) return;
        const cart = await cartRes.json();
        const items = Array.isArray(cart.items) ? cart.items : [];
        if (!items.length) return;
        // 枠取り商品の除去は商品一覧の取得成否に依存させない（先に除去する）
        const frameIds = frameVariantIds(config());
        const frameItems = items.filter((item) => isFrameItem(item, frameIds));
        let removedAny = false;
        if (frameItems.length) {
          const r = await removeCartItems(frameItems, '枠取り商品を除去');
          removedAny = r.ok;
          if (!r.ok) return;
        }
        const rest = items.filter((item) => !isFrameItem(item, frameIds));
        if (!rest.length) {
          if (removedAny && state !== 'queue') location.reload();
          return;
        }
        const prodRes = await seatFetch('products','/products.json?limit=250', { credentials: 'include', cache: 'no-store' });
        if (!prodRes.ok) return;
        const data = await prodRes.json();
        const available = new Map();
        for (const product of data.products || []) {
          for (const variant of product.variants || []) available.set(String(variant.id), !!variant.available);
        }
        const bad = rest.filter((item) => available.has(String(item.variant_id)) && !available.get(String(item.variant_id)));
        if (!bad.length) {
          heartbeat({ cartVerifiedAt: Date.now(), cartItems: rest.map((i) => i.product_title || i.title) });
          if (removedAny && state !== 'queue') location.reload();
          return;
        }
        const r2 = await removeCartItems(bad, '売り切れ除去');
        if (!r2.ok) return;
        // 順番待ち画面は再読み込みしない（順番・遷移を壊さない）
        if (state !== 'queue') location.reload();
      } catch (_) {
      } finally {
        verifying = false;
        releaseCartLock();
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
      const releaseAt = (run && run.releaseAt) || todayAt(cfg.releaseTime);
      const now = serverNow();
      // 古いrunのタブが現在の状態を上書きしない。ただし決済できる画面なら
      // 12時以降は必ず上部帯＋決済OK表示にする（重複タブの中でも分かるように）。
      if (!run || !run.active || run.id !== runId) {
        const state = detectState();
        renderSeat(state, now >= releaseAt && state === 'checkout');
        return;
      }
      const prevInfo = load('seat:' + seatNo, null);
      const state = heartbeat();
      const curInfo = load('seat:' + seatNo, null);
      const stateName = { checkout: '決済画面', queue: '順番待ち', cart: 'カート', soldout: '売り切れ画面', stock: '在庫エラー', closed: 'ストア閉鎖画面', captcha: 'CAPTCHA', done: '注文完了', page: 'ページ表示中' };
      if (!prevInfo || prevInfo.runId !== runId) {
        appendLog('INFO', seatNo, `枠を取りました（開始 ${Math.max(0, Math.round((releaseAt - now) / 1000))} 秒前）`);
        appendLog('DEBUG', seatNo, stateName[state] || state);
      } else if (prevInfo.state !== state) {
        appendLog('DEBUG', seatNo, stateName[state] || state);
        if (prevInfo.state === 'queue' && state !== 'queue') {
          const waited = prevInfo.queueEnteredAt ? Math.max(0, Math.round((Date.now() - prevInfo.queueEnteredAt) / 1000)) : null;
          appendLog('INFO', seatNo, `順番待ちを通過しました${waited != null ? `（待ち ${waited} 秒）` : ''}`);
          heartbeat({ passedTransitionAt: Date.now() });
        }
      }
      if (curInfo && curInfo.sessionSuspect && !(prevInfo && prevInfo.runId === runId && prevInfo.sessionSuspect)) {
        appendLog('WARNING', seatNo, 'セッション異常の疑い: ' + curInfo.sessionSuspect);
      }
      const ready = now >= releaseAt && state === 'checkout';
      renderSeat(state, ready);
      if (ready) {
        notifyReady();
        if (!(prevInfo && prevInfo.runId === runId && prevInfo.readyLoggedAt)) {
          appendLog('INFO', seatNo, `✅ 決済ページに入りました（${fmtLogTime(Date.now())} / ${((now - releaseAt) / 1000).toFixed(1)} 秒 / 判定根拠: ${checkoutEvidence().reasons.join('・') || 'なし'}）`);
          heartbeat({ readyLoggedAt: Date.now() });
        }
      }

      if (state === 'captcha') return;

      // 黒画面（ストア閉鎖）からの自動復帰: 席ごとにずらして再読み込み
      if (state === 'closed') {
        if (!closedSince) closedSince = now;
        const interval = now >= releaseAt ? 5000 : 20000;
        if (now - lastClosedReload >= interval + seatNo * 700) {
          lastClosedReload = now;
          appendLog('DEBUG', seatNo, 'ストア閉鎖画面のため読み直します');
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
        appendLog('DEBUG', seatNo, `開始 ${Math.max(0, Math.round((releaseAt - now) / 1000))} 秒前に読み直しました`);
        heartbeat({ refreshedAt: now });
        location.reload();
        return;
      }

      // 発売時刻を過ぎたら在庫を見てカート投入（支払いは押さない）。
      // 順番待ち席でも続ける: キューが短いうちに売り切れ除去・対象追加で
      // カートを入れ替え、通過した瞬間に決済できる状態にしておく。
      // 順番待ち画面自体は再読み込み・遷移させない（カート操作は通信のみ）。
      if (now >= releaseAt - 2000 && now < releaseAt + 30 * 60000
        && state !== 'closed' && state !== 'captcha' && state !== 'done') {
        tryCart(cfg, state);
      }
      // 発売後、カート内の売り切れ商品を検知して除去する（順番待ち中も）
      if (now >= releaseAt && now < releaseAt + 30 * 60000
        && (state === 'checkout' || state === 'cart' || state === 'soldout' || state === 'queue')) {
        verifyCart(state);
      }
      if (now >= releaseAt && state === 'checkout') assistCheckout(cfg);
    }

    const start = () => {
      // 開いた時点のページ内にETAがあれば、最初の値として使う
      try {
        if (!etaMonIncoming && detectState() === 'queue') {
          const m = /queueEtaSeconds(?:\\?"|&quot;)?\s*:\s*(\d+(?:\.\d+)?)/.exec(document.documentElement.innerHTML);
          if (m && etaMonValidSeconds(Number(m[1]))) etaMonIncoming = { at: Date.now(), lo: Number(m[1]), hi: Number(m[1]), src: 'page' };
        }
      } catch (_) {}
      syncClock(); tick(); setInterval(tick, 2000);
      // 裏タブでタイマーが止まっていても、表に戻った瞬間に表示を切り替える
      document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
      window.addEventListener('focus', tick);
      window.addEventListener('pageshow', tick);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
    return;
  }

  // ---------- メイン画面側 ----------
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
    let products;
    try {
      const res = await fetch('/products.json?limit=250', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) return { error: `商品一覧を取得できませんでした（HTTP ${res.status}）` };
      const data = await res.json();
      products = data.products || [];
    } catch (_) {
      return { error: '商品一覧を取得できませんでした（通信エラー）' };
    }
    // トップページに出ている商品を優先する（handleの出現順）
    let topOrder = new Map();
    try {
      const res = await fetch('/', { credentials: 'same-origin', cache: 'no-store' });
      const html = await res.text();
      const handles = [...html.matchAll(/\/products\/([a-z0-9][a-z0-9\-]*)/gi)].map(m => m[1]);
      handles.forEach((h, i) => { if (!topOrder.has(h)) topOrder.set(h, i); });
    } catch (_) {}
    const candidates = [];
    const seen = new Set();
    for (const product of products) {
      if (!product || !product.handle) continue;
      for (const variant of product.variants || []) {
        if (variant.available) continue;
        const id = String(variant.id || '');
        if (!/^\d+$/.test(id) || seen.has(id)) continue;
        seen.add(id);
        candidates.push({ url: location.origin + '/cart/' + id + ':1', name: product.title || product.handle, handle: product.handle, variantId: id, top: topOrder.has(product.handle) ? topOrder.get(product.handle) : 9999 });
      }
    }
    candidates.sort((a, b) => a.top - b.top);
    if (!candidates.length) return { error: '入場リンクに使える売り切れ商品が商品一覧にありませんでした' };
    let invalid = 0;
    for (const candidate of candidates.slice(0, 12)) {
      // まず商品ページJSONでvariant実在を確認（直カート確認が403等で落ちても拾える）
      try {
        const res = await fetch('/products/' + encodeURIComponent(candidate.handle) + '.js', { credentials: 'same-origin', cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          const variants = data.variants || [];
          if (variants.some(v => String(v.id) === candidate.variantId)) {
            return Object.assign({}, candidate, { checked: invalid + 1, invalid });
          }
          invalid++; continue;
        }
      } catch (_) {}
      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
        const res = await fetch(candidate.url, {
          credentials: 'omit', cache: 'no-store', redirect: 'follow',
          signal: controller ? controller.signal : undefined,
        });
        if (timer) clearTimeout(timer);
        const text = await res.text();
        const dead = /リンクはもう存在しておりません|リンクはもう存在しません|Something went wrong/i.test(text);
        const queue = /お待ちください|順番待ち|予想待ち時間|まもなくチェックアウト|queue/i.test(text);
        if (!dead && (res.status < 400 || queue)) {
          return Object.assign({}, candidate, { checked: invalid + 1, invalid });
        }
        invalid++;
      } catch (_) {
        invalid++;
      }
    }
    return { error: `入場リンク候補${Math.min(candidates.length, 12)}件を確認しましたが、すべて無効でした。トップページの商品がまだ出ていないか、リンク切れです。数分おいてもう一度スタートを押してください`, invalid };
  }

  // スタート時にカートを空にする。昨日の商品が残っていると、そのまま
  // 購入対象に混ざってしまう。ウィンドウを開く前（順番待ちに入る前）に
  // メイン画面タブから行うので、順番・セッションには影響しない。
  // すでに待機中の再押しではここを通らない（beginRunの冒頭で戻る）。
  async function clearCart() {
    let items = [];
    try {
      const res = await fetch('/cart.js', { credentials: 'include', cache: 'no-store' });
      if (res.ok) {
        const cart = await res.json();
        items = Array.isArray(cart.items) ? cart.items : [];
      }
    } catch (_) {}
    if (!items.length) return { ok: true, removed: [] };
    try {
      const res = await fetch('/cart/clear.js', { method: 'POST', credentials: 'include' });
      if (res.ok) return { ok: true, removed: items };
    } catch (_) {}
    // clear.jsが使えない場合は1件ずつ数量0にする
    for (const item of items) {
      try {
        const res = await fetch('/cart/change.js', {
          method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: item.key || item.variant_id, quantity: 0 }),
        });
        if (!res.ok) return { ok: false, removed: items };
      } catch (_) {
        return { ok: false, removed: items };
      }
    }
    return { ok: true, removed: items };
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

  function rescheduleSeats(etaMinutes) {
    const cfg = config();
    const run = load('run', null);
    if (!run || !run.active || !Number.isFinite(etaMinutes)) return;
    const releaseAt = run.releaseAt || nextReleaseAt(cfg.releaseTime);
    const spread = 10 * 60000;
    const seats = Math.min(12, Math.max(1, Number(cfg.seats) || 8));
    // ETA再計算でも11:00〜11:10の帯を出ない
    const floorAt = todayAt(cfg.startTime) + (releaseAt - todayAt(cfg.releaseTime)) - clockOffset();
    const ceilAt = todayAt(cfg.endTime) + (releaseAt - todayAt(cfg.releaseTime)) - clockOffset();
    const center = Math.min(Math.max(releaseAt - etaMinutes * 60000, seats === 1 ? floorAt : floorAt + spread / 2), seats === 1 ? ceilAt : ceilAt - spread / 2);
    for (let seat = 1; seat <= seats; seat++) {
      const opened = load('opened:' + seat, null);
      if (opened && opened.id === run.id && opened.state === 'ok') continue;
      const open = load('open:' + seat, null);
      if (!open || open.id !== run.id) continue;
      let at = seats === 1 ? center : Math.round(center - spread/2 + spread * (seat-1)/(seats-1));
      if (at < floorAt) at = floorAt;
      if (at > ceilAt) at = ceilAt;
      if (at < Date.now() + 5000) at = Math.min(ceilAt, Math.max(floorAt, Date.now() + 5000 + (seat-1)*10000));
      save('open:' + seat, Object.assign({}, open, { at, etaMinutes, rescheduledAt: Date.now() }));
    }
    save('schedule', { etaMinutes, center, at: Date.now() });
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
      const etaMatch = html.match(/queueEtaSeconds"?\s*[:=]\s*(\d+(?:\.\d+)?)/);
      let state = 'page';
      if (/お待ちください|順番待ち|予想待ち時間|まもなくチェックアウト|queue/i.test(text)) state = 'queue';
      else if (/売り切れました|在庫がありません|sold out/i.test(text)) state = 'soldout';
      else if (/支払い|お支払い|カード番号|今すぐ支払う/.test(text)) state = 'checkout';
      else if (/This store will be right back/i.test(text)) state = 'closed';
      const waitMinutes = etaMatch ? Math.ceil(Number(etaMatch[1])/60) : (waitMatch ? Number(waitMatch[1]) : null);
      save('monitor', { at: Date.now(), state, waitMinutes, url: res.url, sharedCommOkAt: Date.now(), sharedCommStatus: res.status });
      if (state === 'queue' && waitMinutes != null) rescheduleSeats(waitMinutes);
    } catch (error) {
      save('monitor', { at: Date.now(), state: 'error', err: String(error && error.message || error) });
    }
  }
  function startMonitor(immediate) {
    if (monitorTimer) return;
    const cfg = config();
    const moveAt = movementStartAt(cfg);
    const begin = () => {
      appendLog('INFO', 0, `動き出し: ${fmtTime(Date.now())}（発売${MOVEMENT_LEAD_SEC / 60}分前から監視・ETA再計算）`);
      probeQueue();
      monitorTimer = setInterval(probeQueue, 60000);
    };
    if (immediate || serverNow() >= moveAt) begin();
    else {
      appendLog('INFO', 0, `動き出しは ${fmtTime(moveAt)} から（それまでは監視通信をしません）`);
      monitorTimer = setTimeout(begin, Math.max(0, moveAt - serverNow()));
    }
  }

  function statusText() {
    const cfg = config();
    const run = load('run', null);
    const opener = load('opener', null);
    const lines = [];
    const progText = startProgressText();
    if (progText) lines.push(progText);
    const run0 = load('run', null);
    if (run0 && run0.active) {
      let openedCount = 0;
      for (let seat = 1; seat <= cfg.seats; seat++) {
        const opened = load('opened:' + seat, null);
        if (opened && opened.id === run0.id && opened.state === 'ok') openedCount++;
      }
      const remainSec = Math.max(0, Math.floor((nextReleaseAt(cfg.releaseTime) - serverNow()) / 1000));
      lines.push('準備OK');
      lines.push(`開いたウィンドウ ${openedCount} / ${cfg.seats}`);
      lines.push(`${cfg.releaseTime.split(':')[0]}時まで あと ${Math.floor(remainSec/3600)}:${String(Math.floor(remainSec%3600/60)).padStart(2,'0')}:${String(remainSec%60).padStart(2,'0')}`);
      lines.push(`キーワード: ${cfg.buyAll ? '絞り込まない' : cfg.keywords} / 1商品 ${cfg.quantity}個`);
      const frameStatus = load('frameStatus', null);
      if (frameStatus && frameStatus.ok) lines.push(frameStatus.source === 'manual' ? `入場リンク: 手動 ${cfg.frameUrl}` : `入場リンク: 自動 ${frameStatus.name || ''} ${cfg.frameUrl}（有効確認済み）`);
      else lines.push(`入場リンク: ${cfg.frameUrl}`);
      // ウィンドウの時刻などの仕様が分かる表示は画面に出さない（ログには残る）
      lines.push('このタブを表に出したまま、画面を消さないでください');
    }
    const frameStatus0 = load('frameStatus', null);
    if (frameStatus0 && !frameStatus0.ok) lines.push(`⚠ 入場リンク: ${frameStatus0.error}。ウィンドウは開いていません。もう一度スタートを押すか、時間をおいて試してください`);
    lines.push(`時計補正: ${clockOffset() >= 0 ? '+' : ''}${(clockOffset()/1000).toFixed(1)}秒（店舗時刻 ${fmtTime(serverNow())}）`);
    lines.push(opener && Date.now() - opener.at < 10000
      ? `タブを開く係: 動作中（${opener.gm || '不明'}）`
      : 'タブを開く係: 未検出（openerもONにしてください）');
    if (!run || !run.active) {
      lines.push('状態: 停止中');
      return lines.join('\n');
    }
    lines.push(`状態: 待機中 / 発売 ${cfg.releaseTime}`);
    const monitor = load('monitor', null);
    if (monitor) {
      const label = monitor.state === 'queue'
        ? (monitor.waitMinutes ? `待ち約${monitor.waitMinutes}分` : '順番待ち中（数字なし）')
        : monitor.state === 'checkout' || monitor.state === 'soldout' ? '即通過' : STATE_LABEL[monitor.state] || monitor.state;
      lines.push(`🚦 ${fmtTime(monitor.at)} 監視: ${label}`);
    }
    const waits = [];
    for (let seat = 1; seat <= cfg.seats; seat++) {
      const info = load('seat:' + seat, null);
      if (info && info.runId === run.id && info.frameAt && info.passedAt) waits.push((info.passedAt - info.frameAt) / 60000);
      if (info && info.runId === run.id && info.waitMinutes) lines.push(`🚦 公式表示 No.${seat}: 約${info.waitMinutes}分`);
    }
    if (waits.length) {
      waits.sort((a,b)=>a-b);
      const median = waits[Math.floor(waits.length/2)];
      lines.push(`🚦 通過実績: ${waits.length}ウィンドウ / 待ち中央値 約${median.toFixed(0)}分 → 今並ぶと通過予定 ${fmtTime(Date.now() + median*60000)}（推定）`);
    } else {
      lines.push('🚦 通過実績: まだなし（予測は通過したウィンドウが出てから）');
    }
    for (let seat = 1; seat <= cfg.seats; seat++) {
      const open = load('open:' + seat, null);
      const opened = load('opened:' + seat, null);
      const info = load('seat:' + seat, null);
      let text;
      if (info && info.runId === run.id) {
        text = STATE_LABEL[info.state] || info.state;
        if (info.state === 'queue' && info.eta && info.eta.etaSeconds != null && Date.now() - (info.eta.at || 0) <= 90000) text += ` / ETA約${Math.ceil(info.eta.etaSeconds/60)}分`;
        if (Date.now() - info.at > 15000) text += ` / 未確認（${Math.round((Date.now()-info.at)/1000)}秒更新なし）`;
        if (info.cart) text += ` / カート: ${info.cart.join('、')}`;
        if (info.removedSoldout) text += ` / 売り切れ除去: ${info.removedSoldout.join('、')}`;
      } else if (opened && opened.id === run.id) {
        text = opened.state === 'ok' ? 'タブを開きました' : `開始エラー: ${opened.err || opened.state}`;
      } else if (open && open.id === run.id) {
        text = '開く準備中';
      } else {
        text = '未設定';
      }
      lines.push(`No.${seat}: ${text}`);
    }
    return lines.join('\n');
  }


  // ===== ETA監視の表示・記録コピー（メイン画面側・記録専用） =====
  const ETA_MON_SOURCE = { poll: '順番待ちの通信', page: 'ページ内の値', display: '画面表示（分単位）' };
  function etaMonSpan(sec) {
    const v = Math.max(0, Math.round(Math.abs(sec)));
    const h = Math.floor(v / 3600), m = Math.floor(v % 3600 / 60), r = v % 60;
    if (h) return h + '時間' + m + '分';
    if (m) return m + '分' + String(r).padStart(2, '0') + '秒';
    return r + '秒';
  }
  function etaMonPredMid(eta) { return eta.at + (eta.lo + eta.hi) * 500; }
  function etaMonPredText(eta) {
    const lo = eta.at + eta.lo * 1000, hi = eta.at + eta.hi * 1000;
    if (eta.src === 'display') return fmtHM(lo) + (eta.lo === eta.hi ? 'ごろ' : '〜' + fmtHM(hi));
    return fmtTime(lo);
  }
  function etaMonEtaText(eta) {
    if (eta.lo !== eta.hi) return Math.round(eta.lo / 60) + '〜' + Math.round(eta.hi / 60) + '分';
    return eta.src === 'display' ? '約' + Math.round(eta.lo / 60) + '分' : etaMonSpan(eta.lo);
  }
  function etaMonResult(sess) {
    if (!sess || sess.kind !== 'queue' || !sess.passedAt) return null;
    return {
      wait: (sess.passedAt - sess.enteredAt) / 1000,
      exact: !!sess.passExact,
      first: sess.firstEta ? (sess.passedAt - etaMonPredMid(sess.firstEta)) / 1000 : null,
      last: sess.lastEta ? (sess.passedAt - etaMonPredMid(sess.lastEta)) / 1000 : null,
    };
  }
  function etaMonAllSessions() {
    const cfg = config();
    const byId = new Map();
    for (let seat = 1; seat <= Math.max(cfg.seats, 8); seat++) {
      const hist = load('etaMon:hist:' + seat, []);
      if (Array.isArray(hist)) for (const sess of hist) if (sess && sess.id) byId.set(sess.id, sess);
      const cur = load('etaMon:seat:' + seat, null);
      if (cur && cur.id) byId.set(cur.id, cur);
    }
    return [...byId.values()].sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
  }
  function etaMonExportText() {
    const day = (ts) => ts ? logDateKey(ts) : '';
    const rows = [['日付', 'ウィンドウ', '種別', '列に入った時刻', 'ETA初回取得', '初回ETA秒', '初回予想', '最終予想', '実際の通過', '通過時刻の確度', '実際の待ち秒', '初回予想の誤差秒', '最終予想の誤差秒']];
    const preds = [['日付', 'ウィンドウ', '列に入った時刻', '取得時刻', 'ETA秒', '予想時刻', '取得元']];
    for (const sess of etaMonAllSessions()) {
      const r = etaMonResult(sess);
      const etaSec = (e) => e.lo === e.hi ? e.lo : e.lo + '-' + e.hi;
      rows.push([
        day(sess.startedAt), 'No.' + sess.seat, sess.kind === 'queue' ? '順番待ちあり' : '順番待ちなし',
        sess.enteredAt ? fmtTime(sess.enteredAt) : fmtTime(sess.startedAt),
        sess.firstEta ? fmtTime(sess.firstEta.at) : '', sess.firstEta ? etaSec(sess.firstEta) : '',
        sess.firstEta ? fmtTime(etaMonPredMid(sess.firstEta)) : '', sess.lastEta ? fmtTime(etaMonPredMid(sess.lastEta)) : '',
        sess.passedAt ? fmtTime(sess.passedAt) : '', r ? (r.exact ? '確定' : fmtTime(sess.passFrom) + '以降') : '',
        r ? Math.round(r.wait) : '', r && r.first != null ? Math.round(r.first) : '', r && r.last != null ? Math.round(r.last) : '',
      ]);
      for (const pr of sess.preds || []) {
        const e = { at: pr[0], lo: pr[1], hi: pr[2] };
        preds.push([day(pr[0]), 'No.' + sess.seat, sess.enteredAt ? fmtTime(sess.enteredAt) : '', fmtTime(pr[0]), etaSec(e), fmtTime(etaMonPredMid(e)), ETA_MON_SOURCE[pr[3]] || pr[3]]);
      }
    }
    const tsv = (table) => table.map((r) => r.join('\t')).join('\n');
    return 'ETA監視記録 v' + VERSION + '（' + logDateKey(Date.now()) + ' ' + fmtTime(Date.now()) + '）\n\n' + tsv(rows) + '\n\n[予測履歴]\n' + tsv(preds);
  }

  function buildPanel() {
    if (!document.body || document.getElementById('mjown-panel')) return;
    ensureStyle();
    const cfg = config();
    const panel = document.createElement('div');
    panel.id = 'mjown-panel';
    panel.style.setProperty('color-scheme', 'only light', 'important');
    panel.style.setProperty('background', 'radial-gradient(circle at 12% 8%,rgba(220,198,255,.50) 0 54px,rgba(220,198,255,0) 55px),radial-gradient(circle at 92% 18%,rgba(233,216,255,.65) 0 38px,rgba(233,216,255,0) 39px),linear-gradient(165deg,#FFFFFF 0%,#F6EEFF 38%,#E9D8FF 72%,#DCC6FF 100%)', 'important');
    panel.style.setProperty('background-color', '#F6EEFF', 'important');
    panel.style.setProperty('color', '#43265F', 'important');
    panel.style.setProperty('-webkit-text-fill-color', '#43265F', 'important');
    // 全画面を覆わず下側シートにする（上部のロゴ等を押せるように）
    panel.style.setProperty('position', 'fixed', 'important');
    panel.style.setProperty('left', '0', 'important');
    panel.style.setProperty('right', '0', 'important');
    panel.style.setProperty('bottom', '0', 'important');
    panel.style.setProperty('top', 'auto', 'important');
    panel.style.setProperty('max-height', '86dvh', 'important');
    panel.style.setProperty('overflow', 'auto', 'important');
    panel.style.setProperty('border-radius', '28px 28px 0 0', 'important');
    panel.innerHTML = `
      <div class="mj-panelbar"><span>上のページはそのまま操作できます</span><button id="mj-hide" class="mj-minimize" type="button">✕ 小さくする</button></div>
      <div id="mj-view-settings">
        <div class="mj-head">
          <h2>購入サポート（iPhone）</h2>
          <div class="mj-version">v${VERSION}</div>
        </div>
        <div class="mj-updates">
          <div id="mj-update"></div>
          <div id="mj-update-opener"></div>
        </div>

        <div class="mj-step">
          <div class="mj-step-head"><span class="mj-step-no">1</span><span class="mj-step-title">ほしいものメモ</span></div>
          <div class="mj-step-sub">名前や型番の一部でOK。改行か「、」で区切ると、どれか1つでも含む商品を買います。</div>
          <textarea id="mj-keywords" rows="3" placeholder="例：スフレ&#10;例：Z072">${cfg.keywords}</textarea>
          <label class="mj-toggle"><span>全部おまかせ<small>絞り込まず、出た商品を買う</small></span><input id="mj-buyall" type="checkbox" ${cfg.buyAll ? 'checked' : ''}></label>
          <label style="margin-top:16px">1商品あたりの個数</label>
          <div class="mj-qty">
            ${[1,2,3].map(n=>`<label><input type="radio" name="mj-qty-radio" value="${n}" ${cfg.quantity===n?'checked':''}> ${n}個</label>`).join('')}
          </div>
          <div id="mj-save-status" style="text-align:left;font-size:13px;min-height:20px;margin-top:10px"></div>
        </div>

        <div class="mj-step">
          <div class="mj-step-head"><span class="mj-step-no">2</span><span class="mj-step-title">入場リンク</span></div>
          <div class="mj-step-sub">空のままでOK（自動で探します）。自分で入れた場合はそちらを使います。</div>
          <input id="mj-frameurl" type="url" inputmode="url" placeholder="https://www.mellojoyjapan.com/cart/○○:1" value="${String(cfg.manualFrameUrl || '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;')}" style="width:100%;box-sizing:border-box;padding:13px 15px;border-radius:20px;border:2px solid #D8BFFF;background:#FFFFFF !important;background-color:#FFFFFF !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;font-size:15px">
          <div id="mj-keyword-note" style="text-align:left;font-size:13px;line-height:1.6;color:#7A5C99 !important;-webkit-text-fill-color:#7A5C99 !important;margin-top:12px">メモ・おまかせ・個数の変更は自動保存されます。再スタートは不要です（ウィンドウはそのまま）。入場リンクを変えた場合だけ再スタートが必要です。</div>
        </div>

        <div class="mj-startcard">
          <div id="mj-start-status" style="display:none;text-align:center;font-weight:800;font-size:20px;line-height:1.4;background:#FFFFFF !important;background-color:#FFFFFF !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;border-radius:999px;padding:14px 12px;margin-bottom:12px"></div>
          <div class="mj-startrow">
            <button id="mj-standby" class="primary">待機をスタート</button>
            <button id="mj-now">いますぐスタート</button>
          </div>
          <div style="text-align:center;font-size:13px;line-height:1.6;color:#65467F !important;-webkit-text-fill-color:#65467F !important;margin-top:12px">発売前にスタートして、この画面を開いたまま待ってください。</div>
        </div>
        <div class="mj-subrow">
          <button id="mj-return-tower">メイン画面へ</button>
          <button id="mj-hide2">閉じる</button>
        </div>

      </div>
      <div id="mj-view-tower" style="display:none">
        <div id="mj-banner" style="background:rgba(255,255,255,.96) !important;background-color:rgba(255,255,255,.96) !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;border-radius:999px;padding:14px 12px;text-align:center;font-weight:800;font-size:21px;margin-bottom:10px;box-shadow:0 8px 20px rgba(139,92,196,.18)">決済OKのウィンドウは12時以降に表示</div>
        <div id="mj-start-progress" style="display:none;background:#E4CCFF !important;background-color:#E4CCFF !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;border-radius:999px;padding:16px 12px;text-align:center;font-weight:900;font-size:23px;line-height:1.4;margin-bottom:10px;box-shadow:0 8px 20px rgba(139,92,196,.18)"></div>
        <h2>メイン画面</h2>
        <div class="mj-version">v${VERSION}</div>
        <div id="mjown-status"></div>
        <div>
          <button id="mj-change">設定を変える</button>
          <button id="mj-copylog">ログをコピー</button>
          <button id="mj-copyeta">ETA記録をコピー</button>
        </div>
        <button id="mj-stop" class="danger">停止する</button>
        <button id="mj-hide3">閉じる</button>
        <div id="mjown-eta-list"></div>
      </div>
    `;
    document.body.appendChild(panel);

    const readForm = () => {
      const next = {
        seats: config().seats || 8,
        startTime: '11:00',
        endTime: '11:10',
        releaseTime: config().releaseTime || '12:00',
        frameUrl: config().frameUrl,
        manualFrameUrl: panel.querySelector('#mj-frameurl').value.trim(),
        keywords: panel.querySelector('#mj-keywords').value.trim(),
        excludeKeywords: config().excludeKeywords || '',
        quantity: Number((panel.querySelector('input[name="mj-qty-radio"]:checked') || {}).value) || 3,
        maxKinds: config().maxKinds || 4,
        refreshMinutes: config().refreshMinutes || 4,
        buybackPrices: config().buybackPrices || '',
        minProfit: config().minProfit ?? 1000,
        buyAll: panel.querySelector('#mj-buyall').checked,
        addressKeyword: config().addressKeyword || '',
        cardLast4: config().cardLast4 || '',
      };
      save('config', next);
      return next;
    };

    function renderEtaList() {
      const el = panel.querySelector('#mjown-eta-list');
      if (!el) return;
      const cfg2 = config();
      const run2 = load('run', null);
      const releaseAt = (run2 && run2.releaseAt) || todayAt(cfg2.releaseTime);
      const color = { QUEUE: '#B388F5', CHECKOUT: '#7A4FB5', CART: '#9B6FE0', STOCK: '#C65D8F', THANKS: '#5E3A8C', UNKNOWN: '#B8A6CC' };
      const now = Date.now();
      let html = '<div style="font-weight:800;margin-top:10px">ETA監視（通過予想と実績）</div>';
      for (let seat = 1; seat <= cfg2.seats; seat++) {
        const sess = load('etaMon:seat:' + seat, null);
        const info = load('seat:' + seat, null);
        const usable = sess && (!run2 || sess.runId === run2.id);
        if (!usable) {
          html += `<div style="border-left:5px solid #B8A6CC;border-radius:16px;margin-top:6px;background:rgba(255,255,255,.96);background-color:rgba(255,255,255,.96);color:#43265F;-webkit-text-fill-color:#43265F;padding:8px 10px">No.${seat} UNKNOWN / ETA未取得（予測なし）</div>`;
          continue;
        }
        const staleSeat = now - (sess.seenAt || 0) > 15000;
        const freshEta = sess.state === 'QUEUE' && sess.latestEta && !staleSeat
          && now - sess.latestEta.seenAt <= 90000 ? sess.latestEta : null;
        let detail = '';
        if (sess.passedAt) {
          const r = etaMonResult(sess);
          detail = `実際の通過 ${sess.passExact ? fmtTime(sess.passedAt) : fmtTime(sess.passFrom) + '〜' + fmtTime(sess.passedAt)}`;
          if (r && r.exact) {
            detail += ` / 待ち ${etaMonSpan(r.wait)}`;
            if (r.first != null) detail += ` / 初回予想との差 ${r.first >= 0 ? '+' : '-'}${etaMonSpan(r.first)}`;
            if (r.last != null) detail += ` / 最終予想との差 ${r.last >= 0 ? '+' : '-'}${etaMonSpan(r.last)}`;
          } else if (r) detail += ' / 通過時刻が確定できないため誤差は計算しません';
        } else if (sess.kind === 'direct') {
          detail = '順番待ちなし';
        } else if (freshEta) {
          const diffSec = (etaMonPredMid(freshEta) - releaseAt) / 1000;
          detail = `通過予想 ${etaMonPredText(freshEta)}（ETA ${etaMonEtaText(freshEta)} / ${cfg2.releaseTime}より${etaMonSpan(diffSec)}${diffSec > 0 ? '遅い' : diffSec < 0 ? '早い' : 'ぴったり'}）`;
        } else if (staleSeat) {
          detail = 'ETA未取得（予測なし）/ 未確認（裏タブ停止の可能性）';
        } else {
          detail = 'ETA未取得（予測なし）' + (sess.lastEta ? ` / 最後に取れたのは ${fmtTime(sess.lastEta.seenAt)}` : '');
        }
        const notices = [];
        if (!staleSeat && sess.comm && sess.comm.error) notices.push(`⚠順番待ちの通信エラー（${sess.comm.error.text}）`);
        if (!staleSeat && sess.state === 'QUEUE' && !freshEta) notices.push('⚠ETAを取得できないため予想時刻は表示していません');
        if (info && info.runId === (run2 && run2.id) && info.sessionSuspect) notices.push(`⚠異常疑い: ${info.sessionSuspect}`);
        html += `<div style="border-left:5px solid ${color[sess.state] || '#B8A6CC'};border-radius:16px;margin-top:6px;background:rgba(255,255,255,.96);background-color:rgba(255,255,255,.96);color:#43265F;-webkit-text-fill-color:#43265F;padding:8px 10px">No.${seat} ${sess.state || 'UNKNOWN'} / ${detail}${notices.length ? ' / ' + notices.join(' / ') : ''}</div>`;
      }
      // 予想の精度（確定した記録だけ）
      const results = etaMonAllSessions().map(etaMonResult).filter((r) => r && r.exact);
      const median = (list) => {
        const a = list.slice().sort((x, y) => x - y);
        const h = a.length >> 1;
        return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
      };
      let stats = `確定した記録 ${results.length}件`;
      if (results.length) {
        stats += ` / 待ち時間（中央値） ${etaMonSpan(median(results.map((r) => r.wait)))}`;
        const firsts = results.filter((r) => r.first != null).map((r) => r.first);
        if (firsts.length) stats += ` / 初回予想の誤差（中央値） ${etaMonSpan(median(firsts.map(Math.abs)))}（実際は${median(firsts) >= 0 ? '遅い' : '早い'}傾向）`;
      }
      html += `<div style="border-radius:16px;margin-top:6px;background:rgba(255,255,255,.96);background-color:rgba(255,255,255,.96);color:#43265F;-webkit-text-fill-color:#43265F;padding:8px 10px">予想の精度: ${stats}</div>`;
      el.innerHTML = html;
    }

    const refreshStatus = () => {
      const el = panel.querySelector('#mjown-status');
      if (el) el.textContent = statusText();
      const progText = startProgressText();
      const prog = load('startProgress', null);
      [['#mj-start-progress', true], ['#mj-start-status', false]].forEach(([sel, big]) => {
        const box = panel.querySelector(sel);
        if (!box) return;
        box.textContent = progText;
        box.style.display = progText ? 'block' : 'none';
        if (big && progText) {
          box.style.setProperty('background', prog && prog.phase === 'done' ? 'linear-gradient(135deg,#C39BFA,#9B6FE0)' : prog && prog.phase === 'error' ? '#C65D8F' : '#EFE3FF', 'important');
          box.style.setProperty('background-color', prog && prog.phase === 'done' ? '#A87FE8' : prog && prog.phase === 'error' ? '#C65D8F' : '#EFE3FF', 'important');
          const progColor = prog && (prog.phase === 'done' || prog.phase === 'error') ? '#FFFFFF' : '#43265F';
          box.style.setProperty('color', progColor, 'important');
          box.style.setProperty('-webkit-text-fill-color', progColor, 'important');
        }
      });
      const runNow = load('run', null);
      const ret = panel.querySelector('#mj-return-tower');
      if (ret) ret.style.display = runNow && runNow.active ? 'block' : 'none';
      const banner = panel.querySelector('#mj-banner');
      if (banner) {
        const cfgNow = config();
        const releaseAt = (runNow && runNow.releaseAt) || todayAt(cfgNow.releaseTime);
        const payable = [];
        if (runNow && serverNow() >= releaseAt) {
          for (let seat = 1; seat <= cfgNow.seats; seat++) {
            const info = load('seat:' + seat, null);
            if (info && info.runId === runNow.id && info.state === 'checkout') payable.push(seat);
          }
        }
        if (payable.length) {
          // メイン画面の上部に決済OKのウィンドウ番号を大きく出す
          banner.textContent = `▶ 決済OK: ${payable.join('・')}`;
          banner.style.cssText = 'background:linear-gradient(90deg,#D3B3FF,#B388F5) !important;background-color:#B388F5 !important;color:#35184F !important;-webkit-text-fill-color:#35184F !important;border-radius:999px;padding:12px 12px;text-align:center;font-weight:900;font-size:24px;line-height:1.35;margin-bottom:10px;box-shadow:0 8px 20px rgba(139,92,196,.24)';
        } else if (runNow && serverNow() >= releaseAt) {
          banner.textContent = '決済OKのウィンドウ: まだありません';
          banner.style.cssText = 'background:rgba(255,255,255,.96) !important;background-color:rgba(255,255,255,.96) !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;border-radius:999px;padding:16px 12px;text-align:center;font-weight:900;font-size:26px;line-height:1.35;margin-bottom:10px;box-shadow:0 8px 20px rgba(139,92,196,.18)';
        } else {
          banner.textContent = '決済OKのウィンドウは12時以降に表示';
          banner.style.cssText = 'background:rgba(255,255,255,.96) !important;background-color:rgba(255,255,255,.96) !important;color:#43265F !important;-webkit-text-fill-color:#43265F !important;border-radius:999px;padding:14px 12px;text-align:center;font-weight:800;font-size:21px;line-height:1.35;margin-bottom:10px;box-shadow:0 8px 20px rgba(139,92,196,.18)';
        }
      }
      renderEtaList();
    };
    const showTower = () => {
      // メイン画面も設定画面と同じ明るいペールパープルにする。
      panel.style.setProperty('background', 'radial-gradient(circle at 12% 8%,rgba(220,198,255,.50) 0 54px,rgba(220,198,255,0) 55px),radial-gradient(circle at 92% 18%,rgba(233,216,255,.65) 0 38px,rgba(233,216,255,0) 39px),linear-gradient(165deg,#FFFFFF 0%,#F6EEFF 38%,#E9D8FF 72%,#DCC6FF 100%)', 'important');
      panel.style.setProperty('background-color', '#F6EEFF', 'important');
      panel.style.setProperty('color', '#43265F', 'important');
      panel.style.setProperty('-webkit-text-fill-color', '#43265F', 'important');
      panel.style.setProperty('color-scheme', 'only light', 'important');
      panel.querySelector('#mj-view-settings').style.display='none';
      panel.querySelector('#mj-view-tower').style.display='block';
      refreshStatus();
    };
    const showSettings = () => {
      const c = config();
      panel.querySelector('#mj-keywords').value = c.keywords || '';
      panel.querySelector('#mj-buyall').checked = !!c.buyAll;
      panel.querySelector('#mj-frameurl').value = c.manualFrameUrl || '';
      panel.querySelectorAll('input[name="mj-qty-radio"]').forEach((r) => { r.checked = Number(r.value) === Number(c.quantity); });
      panel.style.removeProperty('background');
      panel.style.removeProperty('background-color');
      panel.style.removeProperty('color');
      panel.style.removeProperty('-webkit-text-fill-color');
      panel.style.removeProperty('color-scheme');
      panel.querySelector('#mj-view-settings').style.display='block';
      panel.querySelector('#mj-view-tower').style.display='none';
      refreshStatus();
    };
    panel.querySelector('#mj-change').addEventListener('click', showSettings);
    panel.querySelector('#mj-return-tower').addEventListener('click', showTower);
    const autoSave = () => {
      readForm();
      const el = panel.querySelector('#mj-save-status');
      if (el) el.textContent = `保存しました ${fmtTime(Date.now())}（再スタート不要）`;
    };
    ['#mj-keywords', '#mj-frameurl'].forEach((sel) => panel.querySelector(sel).addEventListener('input', autoSave));
    panel.querySelector('#mj-buyall').addEventListener('change', autoSave);
    panel.querySelectorAll('input[name="mj-qty-radio"]').forEach((r) => r.addEventListener('change', autoSave));
    let beginning = false;
    let panelTabId = '';
    try {
      panelTabId = sessionStorage.getItem(PREFIX + 'panelTab') || Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem(PREFIX + 'panelTab', panelTabId);
    } catch (_) { panelTabId = Math.random().toString(36).slice(2, 10); }
    const paintOnce = () => new Promise((resolve) => {
      // 押した反応を実際に画面へ描いてから次へ進む（反応なしに見せない）
      if (window.requestAnimationFrame) requestAnimationFrame(() => setTimeout(resolve, 0));
      else setTimeout(resolve, 30);
    });
    const beginRun = async (immediate) => {
      if (beginning) return false;
      beginning = true;
      let lockAcquired = false;
      const btns = [panel.querySelector('#mj-standby'), panel.querySelector('#mj-now')].filter(Boolean);
      const orig = ['待機をスタート', 'いますぐスタート'];
      const restoreButtons = () => btns.forEach((b, i) => { b.disabled = false; b.textContent = orig[i]; b.style.opacity = ''; });
      const setProgress = (phase, text) => {
        save('startProgress', { phase, text, immediate: !!immediate, at: Date.now() });
        refreshStatus();
      };
      const fail = (reason) => {
        appendLog('WARNING', 0, '開始できませんでした: ' + reason);
        setProgress('error', '⚠ スタートできませんでした: ' + reason);
        restoreButtons();
        beginning = false;
        if (lockAcquired) localStorage.removeItem(PREFIX + 'beginLock');
        showSettings(); refreshStatus();
        return false;
      };
      // 押した瞬間の反応: 判定や通信より先にボタンを変え、メイン画面へ切り替える
      btns.forEach((b) => { b.disabled = true; b.style.opacity = '0.65'; });
      const clicked = panel.querySelector(immediate ? '#mj-now' : '#mj-standby');
      if (clicked) clicked.textContent = 'スタートしています…';
      setProgress('starting', 'スタートしています…');
      showTower(); refreshStatus();
      await paintOnce();
      try {
        const formBefore = readForm();
        const manualBefore = (formBefore.manualFrameUrl || '').trim();
        const activeRun = load('run', null);
        const frameStatusBefore = load('frameStatus', null);
        // 既にウィンドウがある状態での再スタートは窓増殖のもと。入場リンクを変えた場合だけ許可する。
        if (activeRun && activeRun.active && (!manualBefore || manualBefore === (frameStatusBefore && frameStatusBefore.url) || manualBefore === formBefore.frameUrl)) {
          appendLog('WARNING', 0, '既にスタンバイ中のため、再開始しませんでした（席はそのまま）');
          const seatsNow = Math.min(12, Math.max(1, Number(formBefore.seats) || 8));
          setProgress('done', `✅ 待機中 ${seatsNow}ウィンドウ（開始済み・ウィンドウはそのまま）`);
          restoreButtons();
          beginning = false;
          showTower(); refreshStatus();
          return false;
        }
        const lock = load('beginLock', null);
        if (lock && lock.tab !== panelTabId && Date.now() - lock.at < 30000) {
          return fail('別のタブでスタート処理中です。少し待ってからもう一度押してください');
        }
        save('beginLock', { tab: panelTabId, at: Date.now() });
        lockAcquired = true;
        clearRunState();
        const form = readForm();
        const manual = (form.manualFrameUrl || '').trim();
        setProgress('frame', manual ? '入場リンクを確認中…（手動リンクを使います）' : '入場リンクを確認中…');
        await paintOnce();
        const auto = manual ? { url: manual, source: 'manual' } : await autoFrameUrl();
        if (!auto || !auto.url) {
          save('frameStatus', { ok: false, error: (auto && auto.error) || '入場リンクを取得できませんでした', at: Date.now() });
          return fail((auto && auto.error) || '入場リンクを取得できませんでした');
        }
        setProgress('opening', 'カートを空にしています…');
        await paintOnce();
        const cleared = await clearCart();
        if (!cleared.ok) {
          return fail('カートを空にできませんでした。カートを手動で空にしてから、もう一度スタートしてください');
        }
        appendLog('INFO', 0, cleared.removed.length
          ? `カートを空にしました（${cleared.removed.length}種類: ${cleared.removed.map((i) => i.product_title || i.title).join('、')}）`
          : 'カートはすでに空でした');
        setProgress('opening', immediate ? 'ウィンドウを開いています…' : 'ウィンドウを開く予約をしています…');
        await paintOnce();
        const c = config(); c.frameUrl = auto.url; save('config', c);
        save('frameStatus', { ok: true, url: auto.url, name: auto.name, source: auto.source || 'auto', checked: auto.checked, invalid: auto.invalid, at: Date.now() });
        const started = startRun(immediate);
        const releaseAt = nextReleaseAt(c.releaseTime);
        const rel = new Date(releaseAt);
        const beforeText = (ts) => {
          const sec = Math.max(0, Math.round((releaseAt - ts) / 1000));
          return `${Math.floor(sec / 60)} 分 ${String(sec % 60).padStart(2, '0')} 秒前`;
        };
        appendLog('INFO', 0, immediate ? '今すぐ開始' : 'スタンバイ開始');
        if (Math.abs(clockOffset()) >= 1000) appendLog('WARNING', 0, `時計補正 ${(clockOffset() / 1000).toFixed(1)} 秒。ボットはお店の時刻に合わせて動きます`);
        appendLog('INFO', 0, `動き出し: ${fmtTime(movementStartAt(c))}（発売${MOVEMENT_LEAD_SEC / 60}分前）/ スタート目安: ${fmtHM(startGuideAt(c))}ごろ`);
        appendLog('INFO', 0, `並び始め: ${fmtTime(started.times[0])} 〜 ${fmtTime(started.times[started.times.length - 1])}（${beforeText(started.times[0])} 〜 ${beforeText(started.times[started.times.length - 1])}）`);
        appendLog('INFO', 0, `販売開始: ${rel.getMonth() + 1}/${rel.getDate()} ${c.releaseTime} / タブ ${started.times.length} 個 / 1 商品 ${c.quantity} 個・最大 ${c.maxKinds} 種類`);
        appendLog('INFO', 0, `購入リストのキーワード: ${c.buyAll ? '絞り込まない（出た商品を全部買う）' : splitWords(c.keywords).join('、')}`);
        appendLog('INFO', 0, `枠取り用の商品: ${auto.name || auto.url}（${auto.source === 'manual' ? '手動' : '自動'}）`);
        setProgress('done', `✅ 待機中 ${started.times.length}ウィンドウ`);
        restoreButtons();
        beginning = false;
        localStorage.removeItem(PREFIX + 'beginLock');
        startMonitor(immediate); showTower(); refreshStatus();
        return true;
      } catch (error) {
        return fail(String(error && error.message || error || '不明なエラー'));
      }
    };
    panel.querySelector('#mj-standby').addEventListener('click', async () => {
      if (await beginRun(false)) {
        try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch (_) {}
      }
    });
    panel.querySelector('#mj-now').addEventListener('click', async () => { await beginRun(true); });
    panel.querySelector('#mj-copyeta').addEventListener('click', async () => {
      const text = etaMonExportText();
      try { await navigator.clipboard.writeText(text); alert('ETA記録をコピーしました'); }
      catch (_) { prompt('コピーしてください', text); }
    });
    panel.querySelector('#mj-stop').addEventListener('click', () => {
      const run = load('run', {});
      appendLog('INFO', 0, '止めました');
      save('run', Object.assign({}, run, { active: false, stoppedAt: Date.now() }));
      showSettings(); refreshStatus();
    });
    panel.querySelector('#mj-copylog').addEventListener('click', async () => {
      const text = fullLogText() || 'ログはまだありません';
      try { await navigator.clipboard.writeText(text); alert('ログをコピーしました'); }
      catch (_) { prompt('コピーしてください', text); }
    });
    const hidePanel = () => {
      panel.style.display = 'none';
      let fab = document.getElementById('mjown-fab');
      if (!fab) {
        fab = document.createElement('button');
        fab.id = 'mjown-fab';
        fab.textContent = 'メイン画面 v' + VERSION;
        fab.style.cssText = 'position:fixed !important;right:12px !important;bottom:90px !important;z-index:2147483647 !important;color-scheme:only light !important;background:rgba(255,255,255,.92) !important;background-color:rgba(255,255,255,.92) !important;color:#5E3A8C !important;-webkit-text-fill-color:#5E3A8C !important;border:2px solid #C9A8F5 !important;border-radius:999px !important;padding:14px 18px !important;min-height:52px !important;font:800 15px "Hiragino Maru Gothic ProN","Hiragino Sans",-apple-system,sans-serif !important;box-shadow:0 8px 20px rgba(139,92,196,.26) !important';
        fab.addEventListener('click', () => { panel.style.display = 'block'; fab.remove(); });
        document.body.appendChild(fab);
      }
    };
    ['#mj-hide','#mj-hide2','#mj-hide3'].forEach(sel=>{ const b=panel.querySelector(sel); if(b) b.addEventListener('click', hidePanel); });
    const oldRun = load('run', null);
    if (oldRun && oldRun.releaseAt && oldRun.releaseAt < Date.now() - 3600000) clearRunState();
    refreshStatus();
    // 更新チェック: 本体とタブを開く係の両方をワンタップ更新できるようにする
    const UPDATE_URLS = {
      main: 'https://raw.githubusercontent.com/ringo350/mellojoy-iphone-bot/main/mellojoy_iphone_main.user.js',
      opener: 'https://raw.githubusercontent.com/ringo350/mellojoy-iphone-bot/main/mellojoy_iphone_opener.user.js',
    };
    const openerInfo = () => {
      const info = load('openerVersion', null) || load('opener', null);
      return info && info.version ? info : null;
    };
    const renderUpdate = (sel, label, current, latest, url) => {
      const el = panel.querySelector(sel);
      if (!el) return;
      const hasUpdate = latest && current && latest !== current;
      const unknown = !current;
      const status = unknown ? '現在版は未確認' : hasUpdate ? '新しい v' + latest + ' があります' : latest ? '最新です' : '確認できませんでした';
      const bg = hasUpdate || unknown
        ? 'background:linear-gradient(135deg,#C39BFA,#9B6FE0) !important;background-color:#A87FE8 !important;color:#FFFFFF !important;-webkit-text-fill-color:#FFFFFF !important'
        : 'background:#FFFFFF !important;background-color:#FFFFFF !important;color:#7A4FB5 !important;-webkit-text-fill-color:#7A4FB5 !important;border:2px solid #DCC6FF';
      el.innerHTML = '<a href="' + url + '" style="display:block;' + bg + ';font-weight:800;border-radius:999px;padding:12px 16px;margin-bottom:10px;text-decoration:none;text-align:center;box-shadow:0 8px 20px rgba(139,92,196,.20)">' + label + ' ' + (current ? 'v' + current : '') + '（' + status + '）タップして更新</a>';
    };
    const checkUpdate = (kind) => fetch(UPDATE_URLS[kind] + '?ts=' + Date.now())
      .then(r => r.text())
      .then(t => { const m = t.match(/@version\s+([0-9.]+)/); return m ? m[1] : null; })
      .catch(() => null);
    const oi = openerInfo();
    renderUpdate('#mj-update', '本体', VERSION, null, UPDATE_URLS.main);
    renderUpdate('#mj-update-opener', 'タブを開く係', oi ? oi.version : null, null, UPDATE_URLS.opener);
    checkUpdate('main').then(latest => renderUpdate('#mj-update', '本体', VERSION, latest, UPDATE_URLS.main));
    checkUpdate('opener').then(latest => {
      const info = openerInfo();
      renderUpdate('#mj-update-opener', 'タブを開く係', info ? info.version : null, latest, UPDATE_URLS.opener);
    });
    syncClock().then(refreshStatus);
    setInterval(refreshStatus, 2000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildPanel);
  else buildPanel();
})();
