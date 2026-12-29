// 老屋簡易評估｜Apps Script v2（Code.gs）
// 搭配同一個資料夾的 index.html（問卷）、query.html（查詢進度）、admin.html（後台）。
// 這支程式負責五件事：收問卷、產生案號、接 LINE Webhook、提供查詢和後台 API、每月刪除超過保存期間的資料（要自己啟用）。
//
// ⚠️ 請貼在「新的試算表」的 Apps Script 裡，不要貼進現有 v1.6 問卷的專案，否則舊的 QR code 會失效。
// ⚠️ 改版只能用「管理部署作業 → 編輯 → 新版本」，不要用「新增部署作業」，否則網址會變。
//
// 金鑰都存在「專案設定 → 指令碼屬性」，不寫在程式碼和網頁裡：
//   ADMIN_TOKEN         後台金鑰，請自己手動新增，至少 16 個字
//   LINE_CHANNEL_TOKEN  LINE Channel access token（可在後台填）
//   LIFF_ID             LIFF ID（可在後台填，選用）
//   LINE_LOGIN_CHANNEL_ID  選用。LIFF 所屬 LINE Login 頻道的 Channel ID，有設就用它驗證 ID token
//   WEBHOOK_KEY         LINE Webhook 網址用的金鑰，程式自動產生
//   CASE_COUNTER        案號計數，程式自動維護

var SHEET_NAME = '名單';
var CONSENT_VERSION = 'v2026-12-10';
// 上面這個版本號必須和 index.html 裡的 CONSENT_VERSION 一模一樣。

var MIN_FILL_SECONDS = 8;
var MAX_BODY_CHARS = 20000;
var CASE_COUNTER_KEY = 'CASE_COUNTER';
var CASE_START = 100000; // 第一個案號是 100000，之後遞增，6 位數字。
var ADMIN_TOKEN_MIN = 16;
// 後台登入防亂試：Apps Script 拿不到對方 IP，只能全站一起算。
//   10 分鐘內輸錯 20 次 → 後台鎖 15 分鐘，這段時間連對的金鑰也不收（不然亂試的人還是能一直試）。
//   代價：有人故意一直猜錯，你和 Max 也會被鎖在外面 15 分鐘。急著用的話，
//   在 Apps Script 編輯器上方的函式選單選 unlockAdmin，按「執行」就會馬上解鎖。
//   正常打錯幾次不會碰到上限。問卷送出、查詢頁不受影響。
var ADMIN_FAIL_MAX = 20;
var ADMIN_FAIL_WINDOW_SECONDS = 600;
var ADMIN_LOCK_SECONDS = 900;
var ADMIN_FAIL_KEY = 'ADM_FAIL';
var ADMIN_LOCK_KEY = 'ADM_LOCK';
// 查詢頁網址：LINE 自動回覆的訊息裡會附上。網站搬家時這裡要一起改。
var QUERY_URL = 'https://aihong-lab.github.io/maxhouseindex2/pinggu/query.html';
// 頻率限制（用 CacheService 計數，不是精確值，擋的是大量亂試）。
var MAX_SUBMITS_PER_MINUTE = 60;      // 全站每分鐘最多新增幾筆問卷，超過回 busy


// 查詢防亂試：案號是連號，知道別人電話的人可以從 100000 一路試上去。
// 所以查錯太多次就先一律回「試太多次」，查對也不給。
var QUERY_MAX_FAIL_CASE = 5;          // 同一個案號查錯幾次就鎖
var QUERY_CASE_LOCK_SECONDS = 3600;   // 案號鎖多久（1 小時）
var QUERY_MAX_FAIL_PHONE = 5;         // 同一支電話查錯幾次就鎖
var QUERY_PHONE_LOCK_SECONDS = 600;   // 電話鎖多久（10 分鐘）
var QUERY_MAX_FAIL_PER_MINUTE = 30;   // 全站每分鐘最多查錯幾次

// 資料保存期間：和同意文字寫的「保存 1 年」一致。改同意文字的保存期間時這裡要一起改。
var KEEP_DAYS = 365;


// 案件狀態：前 10 個是包租翁老屋案件的 10 步（12/21 Rick 和 Max 定），順序就是步驟順序，
// 後面兩個是結束狀態。屋主在查詢頁和 LINE 也看得到狀態，所以字眼要對外看得懂，不寫「免費」。
// admin.html 裡的 STATUS_LIST 要跟這裡一模一樣。
var STATUS_STEPS = ['進件', '簡易評估', '諮詢', '實際評估中', '看現場', '報告', '報價及方案', '定案討論', '已簽約', '執行中'];
var STATUS_LIST = STATUS_STEPS.concat(['完成', '暫不需要']);
// 已結束的狀態：不會出現在「今天要聯絡」清單。
var STATUS_DONE = ['完成', '暫不需要'];
// 舊狀態（12/21 以前）對應到新的步驟。試算表裡的舊字不用改，讀出來時自動換；下次在後台儲存就會寫成新的字。
var STATUS_LEGACY = {
  '新進': '簡易評估', '想往下談': '簡易評估', '已約看現場': '看現場', '已看現場': '看現場',
  '方案確認中': '報告', '已開工': '執行中', '完整立案': '完成'
};

function normalizeStatus_(s) {
  var v = String(s || '').trim();
  return Object.prototype.hasOwnProperty.call(STATUS_LEGACY, v) ? STATUS_LEGACY[v] : v;
}

// ===== 12/22 新功能：總表、預約諮詢、諮詢紀錄、現場照片、報價 =====
// 這些功能預設是關的。部署新版之後，在 Apps Script 編輯器上方的函式選單選 setupCaseTools，按「執行」一次：
//   會新增 3 個分頁（預約、諮詢紀錄、報價）、在「名單」AB 欄加上「公共空間或室內」標題、
//   在雲端硬碟開一個不公開的資料夾放現場照片、把預約通知信箱設成這個 Apps Script 擁有者的 Gmail。
//   第一次執行會跳 Google 授權（寄信、存雲端硬碟），要擁有者本人按。
// 執行之前：預約頁回「還沒開放」，後台的預約、諮詢紀錄、照片、報價顯示「還沒啟用」，不會動到試算表。
// 要整個關掉：執行 turnOffCaseTools，分頁和照片都會留著，只是不再寫入。
var CASE_TOOLS_KEY = 'CASE_TOOLS_ON';
var AREA_HEADER = '公共空間或室內';
// 第 2 題：進件多問一題。index.html 的 ASK_AREA 改成 false 就不問，這裡收不到也沒關係。
var AREA_OPTIONS = ['公共空間（外牆、樓梯間、屋頂）', '室內', '兩個都有', '不確定'];
var BOOK_SHEET = '預約', CONSULT_SHEET = '諮詢紀錄', QUOTE_SHEET = '報價';
var BOOK_HEADERS = ['送出時間', '案號', '時段', '時段代碼', '狀態'];
var CONSULT_HEADERS = ['時間', '案號', '誰出錢', '內容'];
var QUOTE_HEADERS = ['案號', '報價金額', '報價備註', '照片張數', '更新時間'];
// 誰出錢：只給後台看，不會出現在對外的頁面。
var PAYER_OPTIONS = ['自費自住', '自費出租', '包租翁出資', '還沒談到'];
// 預約時段：暫定，等 Max 給辦公室可以約的時間再換。key 是星期幾（0 週日、1 週一…6 週六），值是開始時間。
var BOOKING_TENTATIVE = true;
// 線上預約開關：Max 給辦公室時段、換掉上面的暫定時段後，才改成 true。關著時預約頁只會顯示「還沒開放」。
var BOOKING_OPEN = false;
var BOOKING_WEEKLY = { 1: ['14:00', '19:00'], 2: ['14:00', '19:00'], 3: ['14:00', '19:00'], 4: ['14:00', '19:00'], 5: ['14:00'], 6: ['10:00', '14:00'] };
var BOOKING_DAYS_AHEAD = 14;     // 開放未來幾天
var BOOKING_MIN_HOURS = 24;      // 至少提前幾小時
var BOOKING_MAX_PER_CASE_DAY = 5; // 同一案一天最多約或改幾次
var BOOKING_MAX_PER_MINUTE = 20;  // 全站每分鐘最多幾筆預約
// 第 3 題：對外名稱。後台照 10 步，查詢頁和 LINE 看到的換成右邊的字。要關掉就改成 false。
var PUBLIC_NAMES_ON = true;
var PUBLIC_STATUS_NAME = { '諮詢': '預約諮詢', '實際評估中': '正式評估' };
// 照片：只收 JPEG、PNG（看檔案內容判斷，不看檔名），每張最多 5 MB，每案最多 30 張，存在不公開的雲端資料夾。
var PHOTO_MAX_BYTES = 5 * 1024 * 1024;
var PHOTO_MAX_PER_CASE = 30;
var MAX_UPLOAD_CHARS = 7200000;  // 上傳照片那一個動作允許的最大請求大小（其他動作照舊 20000 字）
var QUOTE_MAX = 100000000;

function toolsOn_() {
  return props_().getProperty(CASE_TOOLS_KEY) === '1';
}

// 名單的欄位：啟用新功能後多一欄「公共空間或室內」。
function headers_() {
  return toolsOn_() ? HEADERS.concat([AREA_HEADER]) : HEADERS;
}

function publicStatus_(s) {
  if (!PUBLIC_NAMES_ON) return s;
  return Object.prototype.hasOwnProperty.call(PUBLIC_STATUS_NAME, s) ? PUBLIC_STATUS_NAME[s] : s;
}

var LIMITS = {
  submissionId: 64, src: 50, intent: 10, consentVersion: 20,
  // city 和 type 要放得下「其他縣市：」「其他：」加 30 個字的補充說明。
  city: 40, address: 100, age: 30, type: 40, size: 30, use: 60,
  want: 200, relation: 60, heard: 200, name: 60, phone: 20,
  lineId: 50, talk: 100, time: 100, notes: 500, nextContact: 20
};

var ALLOWED = {
  city: ['台北市', '新北市', '基隆市', '桃園市'],
  age: ['未滿 20 年', '20～29 年', '30～39 年', '40 年以上', '不確定'],
  type: ['公寓（沒電梯）', '華廈或大樓（有電梯）', '透天'],
  size: ['20 坪以下', '21～30 坪', '31～40 坪', '41～50 坪', '51 坪以上', '不確定'],
  use: ['自己或家人住', '整層出租中', '分租中', '空著沒用'],
  // 前四個是現在的「房屋創收」選項（第三個 12/22 改字：Gemini 審過的 A、原本的 A、B 三種寫法都收，換字只要改 index.html）；
  // 後面七個是舊選項，留著讓還開著舊頁面的人送得出去。
  want: ['老宅延壽：申請政府補助，修房子外面', '一房養三房：想諮詢自己房子，是否也能創造一房養三房', '一房養三房：想咨詢自己房子，是否也能創造一房養三房',
    '交給包租翁：整理、出租和管理都交給我們處理，先評估適不適合', '交給包租翁：整理和出租都交給我們處理，先評估適不適合', '交給包租翁：整理和出租都交給我們，先評估適不適合',
    '整理後交給包租翁出租：先看屋況和地點，評估適不適合',
    '還沒想好，先聽包租翁建議',
    '零成本包租：交給包租翁，房產活化天使投資人（50～200 萬）',
    '整理後繼續自住', '出租，增加收入', '能不能合法隔套', '老宅延壽等修繕補助', '空屋怎麼處理', '還不確定，想先聽建議'],
  relation: ['屋主本人', '屋主家人', '受屋主委託'],
  heard: ['講座', '親友介紹', 'Threads', 'Facebook', 'LINE', '官網', 'Google 搜尋'],
  talk: ['電話', 'LINE', '線上視訊', '見面聊'],
  time: ['平日上午', '平日下午', '平日晚上', '週末', '都可以']
};

// 有「其他」選項的題目。size、want、talk、time 沒有「其他」。
var OTHER_LABEL = { city: '其他縣市', type: '其他', use: '其他', relation: '其他', heard: '其他' };

var HEADERS = ['送出時間', '填寫ID', '來源', '意願', '同意版本', '填寫秒數',
  '縣市', '地址', '屋齡', '房屋類型', '坪數', '目前使用', '想了解',
  '與房子的關係', '從哪裡知道', '稱呼', '電話', 'LINE ID', '想怎麼聊',
  '方便時段', '評估摘要',
  '案號', 'LINE userId', '狀態', '下次聯絡', '備註', '更新時間'];

function props_() {
  return PropertiesService.getScriptProperties();
}

function taipeiNow_() {
  return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm');
}

function reply_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ===== 查詢 API（公開，doGet）=====
// 用法：網址?action=query&caseNo=100001&phone=0912345678
// 案號和電話兩個都要對才查得到，只回傳案號和狀態。
// 不開放只用電話查：不然任何人都能拿別人的電話試出「這個人是不是客戶、談到哪一步」。
function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (String(p.action || '') === 'query') {
      var q = queryCase_(p.caseNo, p.phone);
      if (q.locked) return reply_({ ok: false, error: 'too_many' });
      if (!q.found) return reply_({ ok: false, error: 'not_found' });
      return reply_({ ok: true, caseNo: q.found.caseNo, status: publicStatus_(q.found.status) });
    }
    return reply_({ ok: true, message: '老屋簡易評估接收端已啟用' });
  } catch (err) {
    console.error(err);
    return reply_({ ok: false, error: 'error' });
  }
}

// ===== 送出入口（doPost）：問卷、LINE Webhook、後台 API 共用 =====
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) return reply_({ ok: false, error: 'no_data' });
    var body = e.postData.contents;
    if (body.length > MAX_UPLOAD_CHARS) return reply_({ ok: false, error: 'too_large' });
    var d = JSON.parse(body);
    if (!d || typeof d !== 'object') return reply_({ ok: false, error: 'no_data' });
    // 只有後台上傳照片可以送大一點的資料，其他照舊 20000 字。
    if (body.length > MAX_BODY_CHARS && d.action !== 'admin_photo_upload') return reply_({ ok: false, error: 'too_large' });
    // LINE 來的事件有 events 陣列。
    if (Array.isArray(d.events)) return handleLineWebhook_(e, d);
    // 後台 API：action 開頭是 admin_ 或 settings_。
    if (typeof d.action === 'string' && /^(admin_|settings_)/.test(d.action)) return handleAdmin_(d);
    // 其他就是問卷送出。
    // 預約諮詢頁（公開，要案號和電話都對）。
    if (d.action === 'book_slots' || d.action === 'book') return handleBooking_(d);
    return handleQuestionnaire_(d);
  } catch (err) {
    // 內部錯誤只記在執行紀錄，不回給對方。
    console.error(err);
    return reply_({ ok: false, error: 'error' });
  }
}

// ===== 問卷送出 =====
// 問卷頁等這裡回傳案號，才顯示「感謝您的填寫，您的案號為 XXXXXX」。
function handleQuestionnaire_(d) {
  // 防亂填：隱藏欄位被填了，就當作機器送的。
  if (String(d.website || '').trim() !== '') return reply_({ ok: false, error: 'spam' });
  if (d.consent !== true || String(d.consentVersion || '') !== CONSENT_VERSION) {
    return reply_({ ok: false, error: 'consent_required' });
  }
  var fillSeconds = Number(d.fillSeconds);
  if (!isFinite(fillSeconds) || fillSeconds < MIN_FILL_SECONDS) {
    return reply_({ ok: false, error: 'too_fast' });
  }
  var submissionId = clean_(d.submissionId, LIMITS.submissionId);
  if (!/^[A-Za-z0-9\-]{8,64}$/.test(submissionId)) {
    return reply_({ ok: false, error: 'bad_submission_id' });
  }
  if (d.intent !== '想往下談' && d.intent !== '先不用') {
    return reply_({ ok: false, error: 'bad_intent' });
  }
  // 來源：只留英數、底線、減號，其他字元直接去掉，不因為來源寫錯就退回整筆。
  var src = (typeof d.src === 'string' ? d.src : '').replace(/[^A-Za-z0-9_\-]/g, '').slice(0, LIMITS.src);

  var err = checkFields_(d);
  if (err) return reply_({ ok: false, error: err });

  // LINE userId 不收前端自己報的（可以冒用別人的），只收 LINE 驗證過的 LIFF ID token。
  var lineUserId = verifyLiffToken_(d.lineIdToken);
  // 送出評估頁就是做完第 2 步「簡易評估」；選「先不用」的直接標暫不需要。
  var status = d.intent === '想往下談' ? '簡易評估' : '暫不需要';
  var now = taipeiNow_();

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err2) {
    return reply_({ ok: false, error: 'busy' });
  }
  var caseNo = '';
  try {
    var sheet = getSheet_();
    // 防重複：同一筆填寫編號已經寫過，就回傳原本的案號，不再產生新案號。
    var existing = findRowBySubmissionId_(sheet, submissionId);
    if (existing) return reply_({ ok: true, duplicate: true, caseNo: existing.caseNo });

    // 頻率限制：全站每分鐘新增太多筆就先擋，前端會顯示可以再送一次。重送（上面已回傳）不算在內。
    if (bump_(minuteKey_('sub_'), 120) > MAX_SUBMITS_PER_MINUTE) return reply_({ ok: false, error: 'busy' });

    caseNo = nextCaseNo_(sheet);
    var row = [
      now, submissionId, src, d.intent, CONSENT_VERSION, String(Math.round(fillSeconds)),
      clean_(d.city, LIMITS.city), clean_(d.address, LIMITS.address),
      clean_(d.age, LIMITS.age), clean_(d.type, LIMITS.type),
      clean_(d.size, LIMITS.size), clean_(d.use, LIMITS.use),
      clean_(d.want, LIMITS.want), clean_(d.relation, LIMITS.relation),
      clean_(d.heard, LIMITS.heard), clean_(d.name, LIMITS.name),
      normalizePhone_(d.phone), clean_(d.lineId, LIMITS.lineId),
      clean_(d.talk, LIMITS.talk), clean_(d.time, LIMITS.time),
      evalSummary_(d),
      caseNo, lineUserId, status, '', '', now
    ];
    if (toolsOn_()) row.push(clean_(d.area, 40));
    // 先把這一列設成純文字再寫入，電話開頭的 0 才不會被試算表吃掉，地址也不會被當成日期。
    var r = sheet.getLastRow() + 1;
    var range = sheet.getRange(r, 1, 1, row.length);
    range.setNumberFormat('@');
    range.setValues([row.map(guard_)]);
  } finally {
    // 放開鎖之前先確定寫進試算表，下一筆才讀得到這一列。
    SpreadsheetApp.flush();
    lock.releaseLock();
  }

  // 推播感謝：有驗證過的 LINE userId 且已設定 Token 才推，失敗不影響送出成功。
  if (lineUserId) {
    try {
      pushLine_(lineUserId, caseMessage_(d.name, caseNo, d.phone, ''));
    } catch (err3) {
      console.error('push failed: ' + err3);
    }
  }
  return reply_({ ok: true, duplicate: false, caseNo: caseNo });
}

// 案號：6 位數字，遞增且唯一。呼叫的地方已經拿到 Lock。
// 防呆：取「計數器」和「表中最大案號」兩者較大的再加 1，計數器被誤刪也不會發出重複的案號。
function nextCaseNo_(sheet) {
  var p = props_();
  var current = Number(p.getProperty(CASE_COUNTER_KEY) || 0);
  var last = sheet.getLastRow();
  if (last >= 2) {
    var nos = sheet.getRange(2, colIndex_('案號'), last - 1, 1).getDisplayValues();
    for (var i = 0; i < nos.length; i++) {
      var n = Number(nos[i][0]);
      if (/^\d{6}$/.test(String(nos[i][0])) && n > current) current = n;
    }
  }
  var next = current < CASE_START ? CASE_START : current + 1;
  if (next > 999999) throw new Error('case_no_exhausted');
  p.setProperty(CASE_COUNTER_KEY, String(next));
  return String(next);
}

// ⚠️ 未實測：向 LINE 驗證 LIFF ID token，成功回傳 userId，失敗或沒設定 LIFF 回傳空字串。
// client_id 是 LIFF 所屬 LINE Login 頻道的 Channel ID：有設 LINE_LOGIN_CHANNEL_ID 就用它，沒設就用 LIFF ID 減號前面那一段。
// LIFF 的 Scope 要勾 openid 才拿得到 ID token。
function verifyLiffToken_(idToken) {
  if (typeof idToken !== 'string' || !idToken || idToken.length > 4000) return '';
  var liffId = props_().getProperty('LIFF_ID') || '';
  if (!liffId) return '';
  try {
    var res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
      method: 'post',
      payload: { id_token: idToken, client_id: props_().getProperty('LINE_LOGIN_CHANNEL_ID') || liffId.split('-')[0] },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) return '';
    var sub = String(JSON.parse(res.getContentText()).sub || '');
    return /^U[0-9a-f]{32}$/.test(sub) ? sub : '';
  } catch (err) {
    console.error('liff verify failed: ' + err);
    return '';
  }
}

// ===== 欄位檢查（前端有檢查，這裡再檢查一次）=====
function checkFields_(d) {
  // 每個答案欄位都必須是文字（選填的可以不帶）。
  var all = ['city', 'address', 'age', 'type', 'size', 'use', 'want', 'relation', 'heard',
    'name', 'phone', 'lineId', 'talk', 'time'];
  for (var a = 0; a < all.length; a++) {
    var val = d[all[a]];
    if (val !== undefined && val !== null && typeof val !== 'string') return 'bad_type_' + all[a];
  }
  var keys = ['city', 'age', 'type', 'use', 'relation', 'want', 'heard', 'talk', 'time'];
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var raw = String(d[k] || '');
    if (raw.trim() === '') return 'missing_' + k;
    if (raw.length > LIMITS[k]) return 'too_long_' + k;
  }
  var singles = ['city', 'age', 'type', 'use', 'relation'];
  for (var j = 0; j < singles.length; j++) {
    var sk = singles[j];
    var sv = clean_(d[sk], LIMITS[sk]);
    if (ALLOWED[sk].indexOf(sv) === -1 && !isOtherValue_(sk, sv)) return 'bad_' + sk;
  }
  var size = clean_(d.size, LIMITS.size);
  if (size && ALLOWED.size.indexOf(size) === -1) return 'bad_size';
  var multis = ['want', 'heard', 'talk', 'time'];
  for (var m = 0; m < multis.length; m++) {
    var mk = multis[m];
    if (!isAllowedMulti_(mk, clean_(d[mk], LIMITS[mk]))) return 'bad_' + mk;
  }
  if (String(d.address || '').trim() === '') return 'missing_address';
  if (String(d.address || '').length > LIMITS.address) return 'too_long_address';
  // 和前端同一條規則：要寫到幾號（阿拉伯數字或國字都可以）。
  if (!/[0-9０-９一二三四五六七八九十百]+\s*(之\s*[0-9０-９一二三四五六七八九十]+\s*)?號/.test(String(d.address))) return 'bad_address';
  if (String(d.name || '').trim() === '') return 'missing_name';
  if (String(d.name || '').length > LIMITS.name) return 'too_long_name';
  if (!isValidPhone_(d.phone)) return 'bad_phone';
  if (String(d.lineId || '').length > LIMITS.lineId) return 'too_long_lineId';
  // 第 2 題「公共空間或室內」是選填，有填就要在清單裡。
  if (d.area !== undefined && d.area !== null && d.area !== '') {
    if (typeof d.area !== 'string' || AREA_OPTIONS.indexOf(d.area) === -1) return 'bad_area';
  }
  return null;
}

// 複選題：頓號分隔，每一段都要在清單裡，或是「其他」「其他：自填文字」。
// 前端會把自填文字裡的頓號換成逗號，所以這裡直接用頓號切。
function isAllowedMulti_(key, value) {
  // 複選用「、」串起來，但選項本身也可能有「、」（例如「整理、出租和管理」），
  // 所以先從最長的組合往短的比對選項；都對不上，才看是不是單一段的「其他：…」。
  var parts = String(value).split('、');
  var i = 0;
  while (i < parts.length) {
    var matched = false;
    for (var j = parts.length; j > i; j--) {
      if (ALLOWED[key].indexOf(parts.slice(i, j).join('、').trim()) !== -1) { i = j; matched = true; break; }
    }
    if (matched) continue;
    if (isOtherValue_(key, parts[i].trim())) { i++; continue; }
    return false;
  }
  return true;
}

// 可以只選「其他」不補充，也可以是「其他：自填文字」（自填最多 30 字）。
function isOtherValue_(key, value) {
  var label = OTHER_LABEL[key];
  if (!label) return false;
  var v = String(value);
  if (v === label) return true;
  if (v.indexOf(label + '：') !== 0) return false;
  var text = v.slice(label.length + 1).trim();
  return text.length > 0 && text.length <= 30;
}

// 電話規則和前端同一套：開頭 0，只能有數字、空白、減號；手機（09 開頭）剛好 10 碼，市話 9 到 10 碼。
// 試算表裡只存數字。
function isValidPhone_(v) {
  var s = String(v || '').trim();
  if (s.length > LIMITS.phone) return false;
  if (!/^0[0-9\-\s]*$/.test(s)) return false;
  return isPhoneDigits_(normalizePhone_(s));
}

function normalizePhone_(v) {
  return toHalfDigits_(v).replace(/[^0-9]/g, '');
}

// 全形數字轉半形（手機輸入法常打出全形）。
function toHalfDigits_(v) {
  return String(v === undefined || v === null ? '' : v).replace(/[０-９]/g, function (ch) {
    return String.fromCharCode(ch.charCodeAt(0) - 65248);
  });
}

// 評估摘要：依答案整理出評估項目的標題，條件和 index.html 的 EVAL_RULES 相同。
// 不收前端送來的摘要文字。index.html 的評估規則有增減時，這裡要一起改。
function evalSummary_(d) {
  var want = String(d.want || ''), use = String(d.use || '');
  var age = String(d.age || ''), relation = String(d.relation || '');
  var out = [];
  if (want.indexOf('老宅延壽') >= 0) out.push('老宅延壽');
  if (want.indexOf('一房養三房') >= 0) out.push('一房養三房');
  if (want.indexOf('交給包租翁') >= 0 || want.indexOf('零成本包租') >= 0) out.push('交給包租翁');
  if (use.indexOf('空著') >= 0) out.push('空屋活化');
  if (want.indexOf('還沒想好') >= 0 || want.indexOf('還不確定') >= 0) out.push('先了解也很好');
  if (age.indexOf('30') >= 0 || age.indexOf('40') >= 0) out.push('屋齡提醒');
  if (relation && relation !== '屋主本人') out.push('屋主同意提醒');
  return out.join('／');
}

// ===== 試算表 =====
function getSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers_().length).setNumberFormat('@').setValues([headers_()]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function colIndex_(name) {
  return HEADERS.indexOf(name) + 1; // 1 起算
}

// 一次讀完整張表（批次讀取）。
function readAllRows_() {
  var sheet = getSheet_();
  var last = sheet.getLastRow();
  if (last < 2) return { sheet: sheet, rows: [] };
  var hs = headers_();
  var values = sheet.getRange(2, 1, last - 1, hs.length).getDisplayValues();
  // 「下次聯絡」如果被人在試算表裡手動改成日期格式，轉回 yyyy-MM-dd 文字，比較才不會錯。
  var nextCol = colIndex_('下次聯絡');
  var nextRaw = sheet.getRange(2, nextCol, last - 1, 1).getValues();
  var rows = [];
  for (var i = 0; i < values.length; i++) {
    var obj = {};
    for (var c = 0; c < hs.length; c++) obj[hs[c]] = String(values[i][c]);
    var nv = nextRaw[i][0];
    if (Object.prototype.toString.call(nv) === '[object Date]' && !isNaN(nv.getTime())) {
      obj['下次聯絡'] = Utilities.formatDate(nv, 'Asia/Taipei', 'yyyy-MM-dd');
    }
    obj.caseNo = obj['案號'];
    obj.status = normalizeStatus_(obj['狀態']);
    obj._row = i + 2; // 試算表列號，第一列是標題
    rows.push(obj);
  }
  return { sheet: sheet, rows: rows };
}

function findRowBySubmissionId_(sheet, submissionId) {
  var last = sheet.getLastRow();
  if (last < 2) return null;
  // 只讀「填寫ID」這一欄，不讀整張表。
  var ids = sheet.getRange(2, 2, last - 1, 1).getDisplayValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(submissionId)) {
      return { caseNo: String(sheet.getRange(i + 2, colIndex_('案號')).getDisplayValue()) };
    }
  }
  return null;
}

// 計數器：回傳加一之後的數字。
function bump_(key, seconds) {
  var cache = CacheService.getScriptCache();
  var n = (Number(cache.get(key)) || 0) + 1;
  cache.put(key, String(n), seconds);
  return n;
}

function minuteKey_(prefix) {
  return prefix + Math.floor(new Date().getTime() / 60000);
}

// 查詢加上次數限制（查詢頁和 LINE 共用）。查錯才計次，任何一項超過就先擋，查對也不給：
//   同一個案號查錯 5 次 → 鎖 1 小時；同一支電話查錯 5 次 → 鎖 10 分鐘；全站每分鐘查錯 30 次。
// 回傳 { locked: true } 代表試太多次；{ found: 列 } 代表查到；{ found: null } 代表查不到。
// 格式不對的（少填一個、不是 6 位數字）直接算查不到，不計次。
function queryCase_(caseNo, phone) {
  var c = String(caseNo || '').trim();
  var p = normalizePhone_(phone);
  if (!/^\d{6}$/.test(c) || !isPhoneDigits_(p)) return { found: null };
  var cache = CacheService.getScriptCache();
  var caseKey = 'QF_C_' + c, phoneKey = 'QF_P_' + p, allKey = minuteKey_('QF_A_');
  if ((Number(cache.get(caseKey)) || 0) >= QUERY_MAX_FAIL_CASE) return { locked: true };
  if ((Number(cache.get(phoneKey)) || 0) >= QUERY_MAX_FAIL_PHONE) return { locked: true };
  if ((Number(cache.get(allKey)) || 0) >= QUERY_MAX_FAIL_PER_MINUTE) return { locked: true };
  var found = findCase_(c, p);
  if (!found) {
    bump_(caseKey, QUERY_CASE_LOCK_SECONDS);
    bump_(phoneKey, QUERY_PHONE_LOCK_SECONDS);
    bump_(allKey, 120);
  }
  return { found: found };
}

// 手機（09 開頭）必須剛好 10 碼；市話 9 到 10 碼。傳入的是只有數字的字串。
function isPhoneDigits_(p) {
  if (!/^0\d{8,9}$/.test(p)) return false;
  if (p.indexOf('09') === 0) return p.length === 10;
  return true;
}

// 案號和電話都要對才算找到。
function findCase_(caseNo, phone) {
  var c = String(caseNo || '').trim();
  var p = normalizePhone_(phone);
  if (!/^\d{6}$/.test(c) || !isPhoneDigits_(p)) return null;
  var rows = readAllRows_().rows;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].caseNo === c && normalizePhone_(rows[i]['電話']) === p) return rows[i];
  }
  return null;
}

// 用驗證過的 LINE userId 找最新的一筆。
function findByLineUserId_(userId) {
  if (!userId) return null;
  var rows = readAllRows_().rows;
  for (var i = rows.length - 1; i >= 0; i--) {
    if (rows[i]['LINE userId'] === userId) return rows[i];
  }
  return null;
}

function clean_(v, max) {
  return String(v === undefined || v === null ? '' : v).trim().slice(0, max);
}

// 防公式注入：開頭是 = + - @、Tab 或換行的值，前面加單引號。
function guard_(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r\n]/.test(v) ? "'" + v : v;
}

// ===== LINE Webhook =====
// Apps Script 的 doPost 讀不到 HTTP 標頭，所以沒辦法驗 X-Line-Signature。
// 改用網址上的金鑰：Webhook URL 要填「/exec?k=金鑰」，金鑰在後台「部署資訊」可以看到。
// 金鑰不對的請求一律不處理。
// 只回覆「查進度」相關的訊息，其他訊息不回，才不會打斷真人客服的對話。
function handleLineWebhook_(e, d) {
  var key = props_().getProperty('WEBHOOK_KEY') || '';
  var given = e && e.parameter ? String(e.parameter.k || '') : '';
  if (!key || given !== key) return reply_({ ok: false, error: 'bad_key' });

  var events = d.events || [];
  for (var i = 0; i < events.length; i++) {
    var ev = events[i];
    if (!ev || ev.type !== 'message' || !ev.message || ev.message.type !== 'text') continue;
    // 只處理一對一聊天，群組和多人聊天室裡的訊息不回。
    if (!ev.source || ev.source.type !== 'user') continue;
    if (!ev.replyToken) continue;
    var userId = ev.source && ev.source.userId ? String(ev.source.userId) : '';
    var answer = answerLineText_(String(ev.message.text || '').trim(), userId);
    if (!answer) continue;
    try {
      replyLine_(ev.replyToken, answer);
    } catch (err) {
      console.error('line reply failed: ' + err);
    }
  }
  return reply_({ ok: true });
}

// 回傳空字串代表不回覆。
function answerLineText_(text, userId) {
  text = toHalfDigits_(text).replace(/　/g, ' ').trim();
  if (/^(查詢|進度|查進度|查詢進度)$/.test(text)) {
    var mine = findByLineUserId_(userId);
    if (mine) return '您的案號為 ' + mine.caseNo + '，目前狀態為：' + publicStatus_(mine.status) + '。';
    return '請輸入 6 位案號和填寫時留的電話，中間空一格。例如：100001 0912345678';
  }
  var m = text.match(/^(\d{6})[\s,，]+(0[0-9\-\s]{8,14})$/);
  if (m) {
    var q = queryCase_(m[1], m[2]);
    if (q.locked) return '查詢次數太多，請稍後再試。';
    if (!q.found) return '查不到，請確認案號和電話後再試。';
    return caseMessage_(q.found['稱呼'], q.found.caseNo, q.found['電話'], q.found.status);
  }
  return '';
}

// LINE 上回給填寫人的確認訊息。status 有值才多列一行目前狀態。
function caseMessage_(name, caseNo, phone, status) {
  var n = String(name || '').replace(/^'/, '').replace(/[\r\n]/g, ' ').trim().slice(0, 60);
  var lines = [
    (n ? n + ' ' : '') + '您好，感謝您填寫老屋簡易評估。',
    '您的案號：' + caseNo,
    '您填寫的電話：' + normalizePhone_(phone)
  ];
  if (status) lines.push('目前狀態：' + publicStatus_(status));
  lines.push('');
  lines.push('之後可以用案號和電話查詢進度：');
  lines.push(QUERY_URL);
  return lines.join('\n');
}

function lineToken_() {
  return props_().getProperty('LINE_CHANNEL_TOKEN') || '';
}

function replyLine_(replyToken, text) {
  var token = lineToken_();
  if (!token) throw new Error('line token not set');
  var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ replyToken: replyToken, messages: [{ type: 'text', text: text }] }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) console.error('line reply ' + res.getResponseCode() + ': ' + res.getContentText());
}

function pushLine_(userId, text) {
  var token = lineToken_();
  if (!token) throw new Error('line token not set');
  var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ to: userId, messages: [{ type: 'text', text: text }] }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) console.error('line push ' + res.getResponseCode() + ': ' + res.getContentText());
}

// ===== 後台 API =====
// 全部都要驗 adminToken。ADMIN_TOKEN 只能在「專案設定 → 指令碼屬性」手動設定，不能用 API 改。
// 太短的金鑰不接受，避免被猜中。
function handleAdmin_(d) {
  var adminToken = props_().getProperty('ADMIN_TOKEN') || '';
  if (adminToken.length < ADMIN_TOKEN_MIN) return reply_({ ok: false, error: 'admin_token_not_set' });
  var cache = CacheService.getScriptCache();
  if (cache.get(ADMIN_LOCK_KEY)) return reply_({ ok: false, error: 'admin_locked' });
  if (typeof d.adminToken !== 'string' || d.adminToken !== adminToken) {
    var fails = bump_(ADMIN_FAIL_KEY, ADMIN_FAIL_WINDOW_SECONDS);
    if (fails >= ADMIN_FAIL_MAX) {
      cache.put(ADMIN_LOCK_KEY, '1', ADMIN_LOCK_SECONDS);
      cache.remove(ADMIN_FAIL_KEY);
      console.warn('後台輸錯金鑰太多次，已鎖 ' + ADMIN_LOCK_SECONDS + ' 秒');
      return reply_({ ok: false, error: 'admin_locked' });
    }
    return reply_({ ok: false, error: 'bad_admin_token' });
  }
  if (d.action === 'admin_list') return adminList_(d);
  if (d.action === 'admin_update') return adminUpdate_(d);
  if (d.action === 'admin_delete') return adminDelete_(d);
  if (d.action === 'settings_get') return settingsGet_();
  if (d.action === 'settings_set') return settingsSet_(d);
  if (/^admin_(case_extra|consult_add|quote_set|photo_upload|photo_get|photo_delete)$/.test(d.action)) return adminCaseTools_(d);
  return reply_({ ok: false, error: 'bad_action' });
}

// 案件列表：分頁，可用案號、電話、稱呼搜尋，可依狀態篩選。最新送出的排在最前面。
// due 為 true 時只列「今天要聯絡」：下次聯絡日是今天或已經過了，而且案件還沒結束；日期早的排前面。
// dueCount 是今天要聯絡的總筆數，不受搜尋和篩選影響。
function adminList_(d) {
  var page = Math.max(1, Math.floor(Number(d.page)) || 1);
  var pageSize = Math.min(50, Math.max(1, Math.floor(Number(d.pageSize)) || 20));
  var search = String(d.search || '').trim();
  var statusFilter = String(d.status || '').trim();
  if (statusFilter && STATUS_LIST.indexOf(statusFilter) === -1) return reply_({ ok: false, error: 'bad_status' });
  var today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  var isDue = function (r) {
    var n = r['下次聯絡'];
    return /^\d{4}-\d{2}-\d{2}$/.test(n) && n <= today && STATUS_DONE.indexOf(r.status) === -1;
  };
  var rows = readAllRows_().rows.reverse();
  var dueCount = rows.filter(isDue).length;
  if (d.due === true) {
    rows = rows.filter(isDue).sort(function (a, b) {
      return a['下次聯絡'] < b['下次聯絡'] ? -1 : (a['下次聯絡'] > b['下次聯絡'] ? 1 : 0);
    });
  }
  if (statusFilter) rows = rows.filter(function (r) { return r.status === statusFilter; });
  if (search) {
    var searchDigits = normalizePhone_(search);
    rows = rows.filter(function (r) {
      if (r.caseNo === search) return true;
      if (searchDigits.length >= 3 && normalizePhone_(r['電話']).indexOf(searchDigits) !== -1) return true;
      if (r['稱呼'].indexOf(search) !== -1) return true;
      if (String(r['地址']).indexOf(search) !== -1) return true;
      if (String(r['來源']) === search) return true;
      return false;
    });
  }
  var total = rows.length;
  var extra = listExtra_();
  var start = (page - 1) * pageSize;
  var pageRows = rows.slice(start, start + pageSize).map(function (r) {
    return {
      caseNo: r.caseNo, submittedAt: r['送出時間'], src: r['來源'], intent: r['意願'],
      status: r.status, nextContact: r['下次聯絡'], notes: r['備註'], updatedAt: r['更新時間'],
      name: r['稱呼'], phone: r['電話'], lineId: r['LINE ID'], city: r['縣市'],
      address: r['地址'], age: r['屋齡'], type: r['房屋類型'], size: r['坪數'],
      use: r['目前使用'], want: r['想了解'], relation: r['與房子的關係'],
      heard: r['從哪裡知道'], talk: r['想怎麼聊'], time: r['方便時段'],
      evalSummary: r['評估摘要'], hasLineUser: !!r['LINE userId'],
      area: r[AREA_HEADER] || '', booking: extra.booking[r.caseNo] || '',
      quoteAmount: extra.quote[r.caseNo] ? extra.quote[r.caseNo].amount : '',
      photoCount: extra.quote[r.caseNo] ? extra.quote[r.caseNo].photos : 0,
      overdue: isDue(r) && r['下次聯絡'] < today
    };
  });
  return reply_({ ok: true, total: total, page: page, pageSize: pageSize, dueCount: dueCount, today: today, rows: pageRows, toolsOn: toolsOn_() });
}

// 依案號改狀態、下次聯絡、備註。狀態一定要在清單裡。
function adminUpdate_(d) {
  var caseNo = String(d.caseNo || '').trim();
  if (!/^\d{6}$/.test(caseNo)) return reply_({ ok: false, error: 'bad_case_no' });
  var status = String(d.status || '').trim();
  if (STATUS_LIST.indexOf(status) === -1) return reply_({ ok: false, error: 'bad_status' });
  var nextContact = clean_(d.nextContact, LIMITS.nextContact);
  if (nextContact && !/^\d{4}-\d{2}-\d{2}$/.test(nextContact)) {
    return reply_({ ok: false, error: 'bad_next_contact' });
  }
  var notes = clean_(d.notes, LIMITS.notes);

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return reply_({ ok: false, error: 'busy' });
  }
  try {
    var data = readAllRows_();
    var target = null;
    for (var i = 0; i < data.rows.length; i++) {
      if (data.rows[i].caseNo === caseNo) target = data.rows[i];
    }
    if (!target) return reply_({ ok: false, error: 'not_found' });
    // 狀態、下次聯絡、備註、更新時間是連續的四欄，一次寫入。
    var range = data.sheet.getRange(target._row, colIndex_('狀態'), 1, 4);
    range.setNumberFormat('@');
    range.setValues([[status, nextContact, guard_(notes), taipeiNow_()]]);
    return reply_({ ok: true, caseNo: caseNo, status: status });
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

// 設定查詢：金鑰只回傳「有沒有設定」。Webhook 金鑰第一次查詢時自動產生。
function settingsGet_() {
  var p = props_();
  var key = p.getProperty('WEBHOOK_KEY') || '';
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '');
    p.setProperty('WEBHOOK_KEY', key);
  }
  return reply_({
    ok: true,
    hasLineToken: !!p.getProperty('LINE_CHANNEL_TOKEN'),
    liffId: p.getProperty('LIFF_ID') || '',
    webhookKey: key
  });
}

// 設定儲存：只能存 LINE Token 和 LIFF ID。
function settingsSet_(d) {
  var key = String(d.key || '');
  if (key !== 'LINE_CHANNEL_TOKEN' && key !== 'LIFF_ID') return reply_({ ok: false, error: 'bad_key' });
  var value = String(d.value || '').trim();
  if (!value || value.length > 500) return reply_({ ok: false, error: 'bad_value' });
  if (key === 'LIFF_ID' && !/^\d+-[A-Za-z0-9]+$/.test(value)) return reply_({ ok: false, error: 'bad_value' });
  props_().setProperty(key, value);
  return settingsGet_();
}

// ===== 資料保存 1 年：每月自動刪除 =====
// 預設不會自己跑。要啟用，請在 Apps Script 編輯器上方的函式選單選 installPurgeTrigger，按「執行」一次。
// 之後每個月 1 號凌晨會執行 purgeOldRows：「送出時間」超過 KEEP_DAYS 天的列整列刪除，刪了救不回來。
// ⚠️ 只看送出時間，不看狀態：談了超過一年、還在進行中的案件也會被刪。這類案件請先另外存檔。
// 想先看會刪幾筆、不要真的刪：選 previewPurge 執行，結果在「執行紀錄」。
function purgeOldRows() {
  return purge_(false);
}

function previewPurge() {
  return purge_(true);
}

// 刪除一筆案件：整列從試算表刪掉，刪了就救不回來（試算表的「版本記錄」還找得到舊版）。
// 案號不會重複使用：下一個案號看的是計數器，不是試算表裡最大的那一筆。
// confirm 要再帶一次同樣的案號，避免送錯。
function adminDelete_(d) {
  var caseNo = String(d.caseNo || '').trim();
  if (!/^\d{6}$/.test(caseNo)) return reply_({ ok: false, error: 'bad_case_no' });
  if (String(d.confirm || '') !== caseNo) return reply_({ ok: false, error: 'confirm_required' });
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return reply_({ ok: false, error: 'busy' });
  }
  try {
    var data = readAllRows_();
    var rowsToDelete = [];
    for (var i = 0; i < data.rows.length; i++) {
      if (data.rows[i].caseNo === caseNo) rowsToDelete.push(data.rows[i]._row);
    }
    if (!rowsToDelete.length) return reply_({ ok: false, error: 'not_found' });
    // 從下面往上刪，上面的列號才不會跑掉。
    rowsToDelete.sort(function (a, b) { return b - a; });
    for (var j = 0; j < rowsToDelete.length; j++) data.sheet.deleteRow(rowsToDelete[j]);
    return reply_({ ok: true, caseNo: caseNo });
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

function purge_(dryRun) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = getSheet_();
    var last = sheet.getLastRow();
    if (last < 2) { console.log('沒有資料'); return 0; }
    var times = sheet.getRange(2, 1, last - 1, 1).getDisplayValues();
    var limit = new Date().getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000;
    var rows = [];
    for (var i = 0; i < times.length; i++) {
      var t = parseTaipei_(times[i][0]);
      // 送出時間看不懂的列不刪，留給人工處理。
      if (t !== null && t < limit) rows.push(i + 2);
    }
    if (!dryRun) {
      // 從下面往上刪，上面的列號才不會跑掉。
      for (var j = rows.length - 1; j >= 0; j--) sheet.deleteRow(rows[j]);
    }
    console.log((dryRun ? '預覽：會刪除 ' : '已刪除 ') + rows.length + ' 列（送出超過 ' + KEEP_DAYS + ' 天）');
    return rows.length;
  } finally {
    lock.releaseLock();
  }
}

// 把「yyyy/MM/dd HH:mm」（台北時間）轉成毫秒；格式不對回傳 null。
function parseTaipei_(s) {
  var m = String(s || '').match(/^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})$/);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5]);
}

// 只需要執行一次。重複執行不會多裝，舊的會先拿掉。
function installPurgeTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'purgeOldRows') ScriptApp.deleteTrigger(triggers[i]);
  }
  ScriptApp.newTrigger('purgeOldRows').timeBased().onMonthDay(1).atHour(3).create();
  console.log('已設定：每月 1 號凌晨執行 purgeOldRows');
}

// 後台被鎖住時手動解鎖：在 Apps Script 編輯器上方的函式選單選 unlockAdmin，再按「執行」。
function unlockAdmin() {
  var cache = CacheService.getScriptCache();
  cache.remove(ADMIN_LOCK_KEY);
  cache.remove(ADMIN_FAIL_KEY);
  Logger.log('後台已解鎖。');
}

// 手動測試用：在 Apps Script 編輯器上方的函式選單選 testWrite，再按「執行」。
// 試算表「名單」分頁應該多一列，請確認三件事：
//   電話是 0912345678（開頭的 0 還在）；地址是「…3-1號」（沒有變成日期）；
//   稱呼是「-測試」（看前面有沒有多顯示一個單引號，有的話請回報）。
// 每次執行都會用掉一個案號。測完請把測試列刪掉，並在正式收件前刪掉指令碼屬性 CASE_COUNTER。
function testWrite() {
  var payload = {
    submissionId: 'test-' + new Date().getTime(),
    src: 'test',
    intent: '想往下談',
    consent: true,
    consentVersion: CONSENT_VERSION,
    fillSeconds: 60,
    website: '',
    city: '新北市', address: '樹林區中山路一段3-1號', age: '30～39 年',
    type: '公寓（沒電梯）', size: '21～30 坪', use: '空著沒用',
    want: '出租，增加收入、空屋怎麼處理', relation: '屋主本人',
    heard: '講座', name: '-測試', phone: '0912345678', lineId: '',
    talk: 'LINE', time: '平日晚上'
  };
  Logger.log(doPost({ postData: { contents: JSON.stringify(payload) } }).getContent());
}

// ===================================================================
// 12/22 新功能：預約諮詢、諮詢紀錄、現場照片、報價
// ===================================================================

// 第一次啟用：執行一次就好，重複執行不會重複建立。
function setupCaseTools() {
  ensureSheet_(BOOK_SHEET, BOOK_HEADERS);
  ensureSheet_(CONSULT_SHEET, CONSULT_HEADERS);
  ensureSheet_(QUOTE_SHEET, QUOTE_HEADERS);
  var main = getSheet_();
  var areaCol = HEADERS.length + 1;
  if (main.getMaxColumns() < areaCol) main.insertColumnsAfter(main.getMaxColumns(), areaCol - main.getMaxColumns());
  var head = main.getRange(1, areaCol);
  if (String(head.getValue()) === '') head.setNumberFormat('@').setValue(AREA_HEADER);
  var p = props_();
  if (!p.getProperty('PHOTO_FOLDER_ID')) {
    // 新資料夾預設只有擁有者看得到，這裡不改任何分享設定。
    var folder = DriveApp.createFolder('包租翁老屋案件照片（不公開）');
    p.setProperty('PHOTO_FOLDER_ID', folder.getId());
  }
  if (!p.getProperty('NOTIFY_EMAIL')) {
    var me = Session.getEffectiveUser().getEmail();
    if (me) p.setProperty('NOTIFY_EMAIL', me);
  }
  p.setProperty(CASE_TOOLS_KEY, '1');
  Logger.log('新功能已啟用：預約、諮詢紀錄、照片、報價。預約通知會寄到指令碼屬性 NOTIFY_EMAIL。');
}

// 關掉新功能：分頁、照片、資料都留著，只是不再寫入，預約頁回「還沒開放」。
function turnOffCaseTools() {
  props_().deleteProperty(CASE_TOOLS_KEY);
  Logger.log('新功能已關閉。要再開就執行 setupCaseTools。');
}

function ensureSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setNumberFormat('@').setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// 讀整個分頁，回傳物件陣列（_row 是試算表列號）。分頁不存在回空陣列，不會自己建立。
function readSheet_(name, headers) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) return { sheet: null, rows: [] };
  var last = sheet.getLastRow();
  if (last < 2) return { sheet: sheet, rows: [] };
  var values = sheet.getRange(2, 1, last - 1, headers.length).getDisplayValues();
  var rows = [];
  for (var i = 0; i < values.length; i++) {
    var o = { _row: i + 2 };
    for (var c = 0; c < headers.length; c++) o[headers[c]] = String(values[i][c]);
    rows.push(o);
  }
  return { sheet: sheet, rows: rows };
}

function appendRow_(sheet, values) {
  var r = sheet.getLastRow() + 1;
  var range = sheet.getRange(r, 1, 1, values.length);
  range.setNumberFormat('@');
  range.setValues([values.map(guard_)]);
}

// ----- 時段 -----
var WEEK_ZH = ['日', '一', '二', '三', '四', '五', '六'];

// 時段代碼是「yyyy-MM-dd HH:mm」（台北時間）。
function slotLabel_(id) {
  var m = String(id).match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);
  if (!m) return String(id);
  var w = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
  return Number(m[2]) + '/' + Number(m[3]) + '（' + WEEK_ZH[w] + '）' + m[4] + ':' + m[5];
}

function slotMs_(id) {
  var m = String(id).match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5]);
}

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

// 所有開放的時段（還沒扣掉被約走的）。
function allSlots_(nowMs) {
  var out = [];
  var earliest = nowMs + BOOKING_MIN_HOURS * 3600000;
  for (var day = 0; day <= BOOKING_DAYS_AHEAD; day++) {
    var t = new Date(nowMs + 8 * 3600000 + day * 86400000); // 台北時間的那一天
    var times = BOOKING_WEEKLY[t.getUTCDay()] || [];
    for (var i = 0; i < times.length; i++) {
      var id = t.getUTCFullYear() + '-' + pad2_(t.getUTCMonth() + 1) + '-' + pad2_(t.getUTCDate()) + ' ' + times[i];
      var ms = slotMs_(id);
      if (ms !== null && ms >= earliest) out.push(id);
    }
  }
  return out;
}

function activeBookings_() {
  return readSheet_(BOOK_SHEET, BOOK_HEADERS).rows.filter(function (b) { return b['狀態'] === '已預約'; });
}

function freeSlots_(nowMs, bookings) {
  var taken = {};
  bookings.forEach(function (b) { taken[b['時段代碼']] = true; });
  return allSlots_(nowMs).filter(function (id) { return !taken[id]; });
}

// ----- 預約諮詢（公開）-----
// 案號和電話都要對，查錯次數跟查詢頁共用同一套限制。回給屋主的只有時段，不會看到別人的資料。
function handleBooking_(d) {
  if (!toolsOn_() || !BOOKING_OPEN) return reply_({ ok: false, error: 'not_open' });
  var q = queryCase_(d.caseNo, d.phone);
  if (q.locked) return reply_({ ok: false, error: 'too_many' });
  if (!q.found) return reply_({ ok: false, error: 'not_found' });
  var c = q.found;
  var now = new Date().getTime();
  if (d.action === 'book_slots') {
    var bookings = activeBookings_();
    var mine = bookings.filter(function (b) { return b['案號'] === c.caseNo && slotMs_(b['時段代碼']) > now; })[0];
    return reply_({
      ok: true, caseNo: c.caseNo, tentative: BOOKING_TENTATIVE,
      current: mine ? slotLabel_(mine['時段代碼']) : '',
      slots: freeSlots_(now, bookings).map(function (id) { return { id: id, label: slotLabel_(id) }; })
    });
  }
  var slot = String(d.slot || '');
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(slot)) return reply_({ ok: false, error: 'bad_slot' });
  if (bump_('BK_C_' + c.caseNo, 86400) > BOOKING_MAX_PER_CASE_DAY) return reply_({ ok: false, error: 'too_many' });
  if (bump_(minuteKey_('BK_A_'), 120) > BOOKING_MAX_PER_MINUTE) return reply_({ ok: false, error: 'busy' });
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return reply_({ ok: false, error: 'busy' });
  }
  var rebooked = false;
  try {
    var data = readSheet_(BOOK_SHEET, BOOK_HEADERS);
    if (!data.sheet) return reply_({ ok: false, error: 'not_open' });
    var active = data.rows.filter(function (b) { return b['狀態'] === '已預約'; });
    if (freeSlots_(now, active).indexOf(slot) === -1) return reply_({ ok: false, error: 'slot_taken' });
    // 同一案只留一個有效預約：之前約的改成「已改期」。
    active.forEach(function (b) {
      if (b['案號'] === c.caseNo) {
        data.sheet.getRange(b._row, BOOK_HEADERS.indexOf('狀態') + 1).setValue('已改期');
        rebooked = true;
      }
    });
    appendRow_(data.sheet, [taipeiNow_(), c.caseNo, slotLabel_(slot), slot, '已預約']);
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
  notifyBooking_(c, slotLabel_(slot), rebooked);
  return reply_({ ok: true, caseNo: c.caseNo, slot: slotLabel_(slot), tentative: BOOKING_TENTATIVE });
}

// 預約通知：寄到指令碼屬性 NOTIFY_EMAIL（setupCaseTools 會設成擁有者的 Gmail）。信裡不放電話和地址。
function notifyBooking_(c, label, rebooked) {
  var to = props_().getProperty('NOTIFY_EMAIL') || '';
  if (!to) return;
  var name = String(c['稱呼'] || '').replace(/^'/, '').replace(/[\r\n]/g, ' ').slice(0, 60);
  var body = [
    (rebooked ? '屋主改了預約時間。' : '有新的預約諮詢。'),
    '',
    '案號：' + c.caseNo,
    '稱呼：' + name,
    '時段：' + label + (BOOKING_TENTATIVE ? '（時段是暫定的，請跟屋主確認）' : ''),
    '',
    '電話和其他資料請到後台看：https://aihong-lab.github.io/maxhouseindex2/pinggu/admin.html'
  ].join('\n');
  try {
    MailApp.sendEmail({ to: to, subject: '老屋預約諮詢：案號 ' + c.caseNo + '，' + label, body: body });
  } catch (err) {
    console.error('booking mail failed: ' + err);
  }
}

// ----- 後台：總表要用的附加資料 -----
function listExtra_() {
  var out = { booking: {}, quote: {} };
  if (!toolsOn_()) return out;
  var now = new Date().getTime();
  activeBookings_().forEach(function (b) {
    var ms = slotMs_(b['時段代碼']);
    if (ms !== null && ms > now - 86400000) out.booking[b['案號']] = b['時段'];
  });
  readSheet_(QUOTE_SHEET, QUOTE_HEADERS).rows.forEach(function (r) {
    out.quote[r['案號']] = { amount: r['報價金額'], photos: Number(r['照片張數']) || 0 };
  });
  return out;
}

function caseExists_(caseNo) {
  var rows = readAllRows_().rows;
  for (var i = 0; i < rows.length; i++) if (rows[i].caseNo === caseNo) return true;
  return false;
}

// ----- 後台：預約、諮詢紀錄、報價、照片 -----
function adminCaseTools_(d) {
  if (!toolsOn_()) return reply_({ ok: false, error: 'not_set_up' });
  var caseNo = String(d.caseNo || '').trim();
  if (!/^\d{6}$/.test(caseNo)) return reply_({ ok: false, error: 'bad_case_no' });
  if (!caseExists_(caseNo)) return reply_({ ok: false, error: 'not_found' });
  if (d.action === 'admin_case_extra') return caseExtra_(caseNo);
  if (d.action === 'admin_photo_get') return photoGet_(caseNo, d.id);
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return reply_({ ok: false, error: 'busy' });
  }
  try {
    if (d.action === 'admin_consult_add') return consultAdd_(caseNo, d);
    if (d.action === 'admin_quote_set') return quoteSet_(caseNo, d);
    if (d.action === 'admin_photo_upload') return photoUpload_(caseNo, d);
    if (d.action === 'admin_photo_delete') return photoDelete_(caseNo, d.id);
    return reply_({ ok: false, error: 'bad_action' });
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

function caseExtra_(caseNo) {
  var bookings = readSheet_(BOOK_SHEET, BOOK_HEADERS).rows
    .filter(function (b) { return b['案號'] === caseNo; })
    .map(function (b) { return { slot: b['時段'], status: b['狀態'], at: b['送出時間'] }; }).reverse();
  var consults = readSheet_(CONSULT_SHEET, CONSULT_HEADERS).rows
    .filter(function (r) { return r['案號'] === caseNo; })
    .map(function (r) { return { at: r['時間'], payer: r['誰出錢'], text: String(r['內容']).replace(/^'/, '') }; }).reverse();
  var q = readSheet_(QUOTE_SHEET, QUOTE_HEADERS).rows.filter(function (r) { return r['案號'] === caseNo; })[0];
  return reply_({
    ok: true, caseNo: caseNo, payerOptions: PAYER_OPTIONS, bookings: bookings, consults: consults,
    quote: q ? { amount: q['報價金額'], note: String(q['報價備註']).replace(/^'/, ''), updatedAt: q['更新時間'] } : null,
    photos: listPhotos_(caseNo)
  });
}

function consultAdd_(caseNo, d) {
  var payer = String(d.payer || '');
  if (PAYER_OPTIONS.indexOf(payer) === -1) return reply_({ ok: false, error: 'bad_payer' });
  var text = clean_(d.text, 1000);
  if (!text) return reply_({ ok: false, error: 'missing_text' });
  appendRow_(ensureSheet_(CONSULT_SHEET, CONSULT_HEADERS), [taipeiNow_(), caseNo, payer, text]);
  return caseExtra_(caseNo);
}

// 報價：一案一列，改報價就覆蓋那一列。金額只收整數元。
function quoteSet_(caseNo, d) {
  var raw = String(d.amount === undefined || d.amount === null ? '' : d.amount).replace(/[,\s]/g, '');
  if (raw !== '' && !/^\d{1,9}$/.test(raw)) return reply_({ ok: false, error: 'bad_amount' });
  var amount = raw === '' ? '' : Number(raw);
  if (amount !== '' && (amount < 0 || amount > QUOTE_MAX)) return reply_({ ok: false, error: 'bad_amount' });
  var note = clean_(d.note, 500);
  setQuoteRow_(caseNo, { amount: amount === '' ? '' : String(amount), note: note });
  return caseExtra_(caseNo);
}

function setQuoteRow_(caseNo, patch) {
  var data = readSheet_(QUOTE_SHEET, QUOTE_HEADERS);
  var sheet = data.sheet || ensureSheet_(QUOTE_SHEET, QUOTE_HEADERS);
  var row = data.rows.filter(function (r) { return r['案號'] === caseNo; })[0];
  var cur = row ? [row['案號'], row['報價金額'], row['報價備註'], row['照片張數'], row['更新時間']] : [caseNo, '', '', '0', ''];
  if (patch.amount !== undefined) cur[1] = patch.amount;
  if (patch.note !== undefined) cur[2] = patch.note;
  if (patch.photos !== undefined) cur[3] = String(patch.photos);
  cur[4] = taipeiNow_();
  if (row) {
    var range = sheet.getRange(row._row, 1, 1, QUOTE_HEADERS.length);
    range.setNumberFormat('@');
    range.setValues([cur.map(guard_)]);
  } else {
    appendRow_(sheet, cur);
  }
}

// ----- 照片 -----
function photoRoot_() {
  var id = props_().getProperty('PHOTO_FOLDER_ID') || '';
  if (!id) throw new Error('photo folder not set');
  return DriveApp.getFolderById(id);
}

function caseFolder_(caseNo, create) {
  var root = photoRoot_();
  var it = root.getFoldersByName(caseNo);
  if (it.hasNext()) return it.next();
  return create ? root.createFolder(caseNo) : null;
}

function listPhotos_(caseNo) {
  var folder = caseFolder_(caseNo, false);
  if (!folder) return [];
  var out = [];
  var it = folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (f.isTrashed()) continue;
    out.push({ id: f.getId(), name: f.getName(), at: Utilities.formatDate(f.getDateCreated(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm') });
  }
  out.sort(function (a, b) { return a.name < b.name ? -1 : 1; });
  return out;
}

// 看檔案前幾個位元組判斷是不是 JPEG 或 PNG，不信任前端說的檔名和類型。
function imageType_(bytes) {
  if (bytes.length > 3 && (bytes[0] & 255) === 0xFF && (bytes[1] & 255) === 0xD8 && (bytes[2] & 255) === 0xFF) return 'jpg';
  var png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
  if (bytes.length > 8) {
    for (var i = 0; i < 8; i++) if ((bytes[i] & 255) !== png[i]) return '';
    return 'png';
  }
  return '';
}

function photoUpload_(caseNo, d) {
  var b64 = String(d.data || '');
  if (!b64 || b64.length > MAX_UPLOAD_CHARS || !/^[A-Za-z0-9+\/=]+$/.test(b64)) return reply_({ ok: false, error: 'bad_file' });
  var bytes;
  try {
    bytes = Utilities.base64Decode(b64);
  } catch (err) {
    return reply_({ ok: false, error: 'bad_file' });
  }
  if (bytes.length > PHOTO_MAX_BYTES) return reply_({ ok: false, error: 'too_large' });
  var type = imageType_(bytes);
  if (!type) return reply_({ ok: false, error: 'bad_file_type' });
  var folder = caseFolder_(caseNo, true);
  var count = listPhotos_(caseNo).length;
  if (count >= PHOTO_MAX_PER_CASE) return reply_({ ok: false, error: 'too_many_photos' });
  // 檔名由這裡產生，不用前端送來的檔名。
  var name = caseNo + '_' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd-HHmmss') + '_' + Utilities.getUuid().slice(0, 6) + '.' + type;
  folder.createFile(Utilities.newBlob(bytes, type === 'png' ? 'image/png' : 'image/jpeg', name));
  setQuoteRow_(caseNo, { photos: count + 1 });
  return caseExtra_(caseNo);
}

// 照片一定要在這一案的資料夾裡才給看、才給刪，不能用來讀雲端硬碟其他檔案。
function caseFile_(caseNo, id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_\-]{10,100}$/.test(id)) return null;
  var folder = caseFolder_(caseNo, false);
  if (!folder) return null;
  var file;
  try {
    file = DriveApp.getFileById(id);
  } catch (err) {
    return null;
  }
  var parents = file.getParents();
  while (parents.hasNext()) {
    if (parents.next().getId() === folder.getId()) return file.isTrashed() ? null : file;
  }
  return null;
}

function photoGet_(caseNo, id) {
  var file = caseFile_(caseNo, id);
  if (!file) return reply_({ ok: false, error: 'not_found' });
  var blob = file.getBlob();
  return reply_({ ok: true, mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) });
}

// 刪照片是丟到雲端硬碟的垃圾桶，30 天內還救得回來。
function photoDelete_(caseNo, id) {
  var file = caseFile_(caseNo, id);
  if (!file) return reply_({ ok: false, error: 'not_found' });
  file.setTrashed(true);
  setQuoteRow_(caseNo, { photos: listPhotos_(caseNo).length });
  return caseExtra_(caseNo);
}
