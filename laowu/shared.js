// 老屋簡易評估｜問卷頁和後台共用的內容：內建問卷的題目、名單流程、資料庫連線。
(function () {
  var L = window.LAOWU = {};

  L.LEGACY_ID = 'laowu';
  L.LEGACY_NAME = '老屋簡易評估';

  // 名單流程：講座 → LINE → 問卷 → 自動簡易評估 → 對方要不要 → 往下談（看現場）→ 確定方案 → 簽約 → 開工
  L.STATUS_LIST = ['新進', '想往下談', '已約看現場', '已看現場', '方案確認中', '已簽約', '已開工', '暫不需要'];
  // 這兩種狀態不會出現在「今天要聯絡」
  L.STATUS_DONE = ['已開工', '暫不需要'];

  // 內建問卷每一題的代號 → 名單上的欄位名稱
  L.LEGACY_MAP = {
    city: '縣市', address: '地址', age: '屋齡', type: '房屋類型', size: '坪數', use: '目前使用', want: '想了解',
    relation: '與房子的關係', heard: '從哪裡知道', name: '稱呼', phone: '電話', lineId: 'LINE ID', talk: '想怎麼聊', time: '方便時段'
  };

  // 內建「老屋簡易評估」的預設內容（題目和文字與原本的 Google 版相同）
  L.defaultDef = function () {
    return {
      head: '包租翁｜老屋簡易評估',
      introTitle: '謝謝您來聽老屋創收講座！',
      introText: '先簡單告訴我們房子的狀況，我們再跟您約時間聊。',
      introHint: '共 {n} 題，大部分用點的就好，不確定的選「不確定」。',
      doneTitle: '收到了，謝謝您！',
      doneText: '我們會依您選的方式和時段，跟您約時間聊聊房子的狀況。',
      doneHint: '想先在 LINE 上聊聊，可以按下面的按鈕加入包租翁 LINE。',
      line: true,
      consentTitle: '最後，請確認個資同意',
      consent: '我同意包租翁為了回覆這次評估、安排諮詢和後續聯繫，使用我填的稱呼、電話、LINE ID 和房屋地址。我隨時可以請你們停止聯繫或刪除資料。',
      q: [
        { k: 'city', type: 'single', t: '房子在哪個縣市？', o: ['台北市', '新北市', '基隆市', '桃園市'], other: '其他縣市' },
        { k: 'address', type: 'text', t: '房子的地址（選填，可以只寫到路段）', opt: true, max: 100, ph: '例：樹林區中山路一段' },
        { k: 'age', type: 'single', t: '屋齡大約多久？', o: ['未滿 20 年', '20～29 年', '30～39 年', '40 年以上', '不確定'] },
        { k: 'type', type: 'single', t: '是哪一種房子？', o: ['公寓（沒電梯）', '華廈或大樓（有電梯）', '透天'], other: '其他' },
        { k: 'size', type: 'single', t: '大約幾坪？', o: ['20 坪以下', '21～30 坪', '31～40 坪', '41～50 坪', '51 坪以上', '不確定'], opt: true },
        { k: 'use', type: 'single', t: '房子現在怎麼使用？', o: ['自己或家人住', '整層出租中', '分租中', '空著沒用'], other: '其他' },
        { k: 'want', type: 'multi', t: '您最想了解什麼？', o: ['整理後繼續自住', '出租，增加收入', '能不能合法隔套', '老宅延壽等修繕補助', '空屋怎麼處理', '還不確定，想先聽建議'] },
        { k: 'relation', type: 'single', t: '您和這間房子的關係？', o: ['屋主本人', '屋主家人', '受屋主委託'], other: '其他' },
        { k: 'heard', type: 'multi', t: '您是從哪裡知道我們的？', o: ['講座', '親友介紹', 'Threads', 'Facebook', 'LINE', '官網', 'Google 搜尋'], other: '其他' },
        { k: 'name', type: 'text', t: '怎麼稱呼您？', ph: '例如：王先生、陳小姐' },
        { k: 'phone', type: 'tel', t: '聯絡電話', ph: '例如：0912345678' },
        { k: 'lineId', type: 'text', t: 'LINE ID', opt: true, ph: '方便用 LINE 聯絡的話可以留', hint: '不留也沒關係，按「下一題」就好。' },
        { k: 'talk', type: 'multi', t: '想怎麼聊？', o: ['電話', 'LINE', '線上視訊', '見面聊'] },
        { k: 'time', type: 'multi', t: '什麼時候比較方便？', o: ['平日上午', '平日下午', '平日晚上', '週末', '都可以'] }
      ]
    };
  };

  L.LIMIT = { QUESTIONS: 60, OPTIONS: 30, TITLE: 100, OPTION: 60, TEXT: 300, CONSENT: 500, NAME: 60, ANSWER: 100, LONG: 1000, OTHER: 30 };
  L.Q_TYPES = ['single', 'multi', 'text', 'long', 'tel', 'email', 'rating'];

  L.str = function (v, max) { return String(v === undefined || v === null ? '' : v).trim().slice(0, max); };

  // 整理選項：去空白、去重複、頓號換逗號（複選答案是用頓號接起來存的）
  L.cleanOptions = function (list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (x) {
      var s = L.str(x, L.LIMIT.OPTION).replace(/、/g, '，');
      if (!s || /^其他(縣市)?：/.test(s) || out.indexOf(s) !== -1 || out.length >= L.LIMIT.OPTIONS) return;
      out.push(s);
    });
    return out;
  };

  // 內建問卷的內容：以預設為底，只套用後台改過的「文字」。題目數量、順序、代號、題型、必填、「其他」的名稱都用預設的
  L.legacyDef = function (saved) {
    var def = L.defaultDef();
    if (!saved || typeof saved !== 'object') return def;
    ['head', 'introTitle', 'introText', 'introHint', 'doneTitle', 'doneText', 'doneHint', 'consentTitle'].forEach(function (key) {
      var max = key === 'head' ? L.LIMIT.NAME : (/Title$/.test(key) ? L.LIMIT.TITLE : L.LIMIT.TEXT);
      if (typeof saved[key] === 'string') def[key] = L.str(saved[key], max);
    });
    if (!def.head) def.head = L.defaultDef().head;
    if (!def.doneTitle) def.doneTitle = L.defaultDef().doneTitle;
    var consent = L.str(saved.consent, L.LIMIT.CONSENT);
    if (consent) def.consent = consent; // 個資同意不能清空
    if (typeof saved.line === 'boolean') def.line = saved.line;
    var by = {};
    (Array.isArray(saved.q) ? saved.q : []).forEach(function (q) { if (q && q.k) by[q.k] = q; });
    def.q.forEach(function (q) {
      var m = by[q.k];
      if (!m) return;
      var t = L.str(m.t, L.LIMIT.TITLE);
      if (t) q.t = t;
      if (q.o) {
        var o = L.cleanOptions(m.o).filter(function (x) { return x !== q.other; });
        if (o.length) q.o = o;
      } else {
        q.ph = L.str(m.ph, L.LIMIT.TITLE);
        if (!q.ph) delete q.ph;
      }
      q.hint = L.str(m.hint, L.LIMIT.TEXT);
      if (!q.hint) delete q.hint;
    });
    return def;
  };

  // 整理後台送來的問卷內容（自己新建的問卷）。不合規定會丟出錯誤。題目代號在這裡發，刪掉的代號不會再用
  L.sanitizeDef = function (input, prev) {
    if (!input || typeof input !== 'object') throw new Error('資料格式不對。');
    var known = {};
    var seq = 0;
    if (prev) {
      seq = Number(prev.seq) || 0;
      prev.q.forEach(function (q) { known[q.k] = true; });
    }
    var qs = Array.isArray(input.q) ? input.q : [];
    if (!qs.length) throw new Error('至少要有一題。');
    if (qs.length > L.LIMIT.QUESTIONS) throw new Error('題目太多了，最多 ' + L.LIMIT.QUESTIONS + ' 題。');
    var used = {};
    var out = qs.map(function (q, i) {
      q = q || {};
      var no = '第 ' + (i + 1) + ' 題';
      var type = String(q.type || '');
      if (L.Q_TYPES.indexOf(type) === -1) throw new Error(no + '的題型不對。');
      var t = L.str(q.t, L.LIMIT.TITLE);
      if (!t) throw new Error(no + '還沒寫題目。');
      var k = String(q.k || '');
      if (!/^q\d+$/.test(k) || !known[k] || used[k]) { seq++; k = 'q' + seq; }
      used[k] = true;
      var item = { k: k, type: type, t: t };
      if (q.opt) item.opt = true;
      if (type === 'single' || type === 'multi') {
        item.o = L.cleanOptions(q.o);
        if (q.other) item.other = '其他';
        if (item.o.indexOf('其他') !== -1) throw new Error(no + '的選項不要直接寫「其他」，請改勾「最後加上其他（可自填）」。');
        if (item.o.length < 1 && !item.other) throw new Error(no + '至少要有一個選項。');
      } else if (type !== 'rating') {
        var ph = L.str(q.ph, L.LIMIT.TITLE);
        if (ph) item.ph = ph;
        item.max = type === 'long' ? L.LIMIT.LONG : L.LIMIT.ANSWER;
      }
      var hint = L.str(q.hint, L.LIMIT.TEXT);
      if (hint) item.hint = hint;
      return item;
    });
    return {
      head: L.str(input.head, L.LIMIT.NAME), introTitle: L.str(input.introTitle, L.LIMIT.TITLE),
      introText: L.str(input.introText, L.LIMIT.TEXT), introHint: L.str(input.introHint, L.LIMIT.TEXT),
      doneTitle: L.str(input.doneTitle, L.LIMIT.TITLE) || '收到了，謝謝您！',
      doneText: L.str(input.doneText, L.LIMIT.TEXT), doneHint: L.str(input.doneHint, L.LIMIT.TEXT),
      line: input.line === true,
      consentTitle: L.str(input.consentTitle, L.LIMIT.TITLE) || '最後，請確認個資同意',
      consent: L.str(input.consent, L.LIMIT.CONSENT), seq: seq, q: out
    };
  };

  // 台北時間的今天（加 n 天），格式 yyyy-MM-dd
  L.taipeiDay = function (addDays) {
    var d = new Date(Date.now() + 8 * 3600000 + (addDays || 0) * 86400000);
    return d.toISOString().slice(0, 10);
  };
  // 時間戳記轉成台北時間的文字
  L.fmtTime = function (ms, withYear) {
    if (!ms) return '';
    var s = new Date(ms + 8 * 3600000).toISOString();
    return (withYear === false ? s.slice(5, 10) : s.slice(0, 10)).replace(/-/g, '/') + ' ' + s.slice(11, 16);
  };

  // 連上資料庫。還沒在 config.js 填 Firebase 設定時回傳 null
  L.db = function () {
    var cfg = window.LAOWU_FIREBASE || {};
    if (!cfg.apiKey || !cfg.projectId || !window.firebase) return null;
    if (!firebase.apps.length) {
      firebase.initializeApp(cfg);
      // 測試用：網址帶 ?emu=1 而且是在本機開的時候，連本機的模擬器
      if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /[?&]emu=1/.test(location.search)) {
        firebase.firestore().useEmulator('127.0.0.1', 8080);
        if (firebase.auth) firebase.auth().useEmulator('http://127.0.0.1:9099', { disableWarnings: true });
      }
    }
    return firebase.firestore();
  };
})();
