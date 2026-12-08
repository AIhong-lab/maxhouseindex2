// ===== 檔名：Code.gs =====
// v1 — 老屋簡易評估：自製問卷頁（前端 Index.html）＋寫入 Google 試算表（後端）
//
// 用法：先執行 setup() 一次建好試算表，再部署成「網頁應用程式」。
//
// v1.1 修正（檢查用草稿，原檔 Code.gs 未動）：
// 1. 下次聯絡日改用 Asia/Taipei 算隔天；setup 把試算表時區設成 Asia/Taipei。
// 2. 通知信收件人改成固定設定 NOTIFY_EMAIL（Rick：rickex.hong@gmail.com）。
// 3. setup／testSubmit／resetSetup 加上「只能由擁有者在編輯器執行」的檢查，避免公開問卷頁被呼叫。
// 4. 同一支電話短時間內重複送出，不再多寫一列、不再重複寄信。
// 5. 電話改成檢查數字位數；「其他：」後面沒填字會被擋下。
// 6. 找不到「名單」分頁時給清楚的錯誤訊息。
//
// v1.2 — 新增：「縣市」後面加「地址」欄（選填），名單從 A–Q 變成 A–R 共 18 欄。
// 1. HEADERS／FIELD_KEYS／OPTIONAL_KEYS 加入地址；COL_STATUS、COL_NEXT 各往右一欄。
// 2. 「今天要聯絡」的公式改成由欄位常數自動算出欄位字母（formatListSheet_、setupTodaySheet_ 共用）。
// 3. 新增 migrateAddAddress()：幫已經存在的名單試算表插入「地址」欄，只有擁有者能執行，可重複執行。

var SHEET_FILE_NAME = '老屋簡易評估｜名單';
var LIST_SHEET = '名單';
var TODAY_SHEET = '今天要聯絡';
var INFO_SHEET = '說明';

// 名單分頁的欄位順序。前 15 欄是問卷資料，後 3 欄是名單管理用。
// 這個順序和下面 FIELD_KEYS 一一對應，要改請兩邊一起改。
var HEADERS = [
  '填寫時間', '縣市', '地址', '屋齡', '房屋類型', '坪數', '目前使用', '想了解',
  '與房子的關係', '稱呼', '電話', 'LINE ID', '想怎麼聊', '方便時段', '個資同意',
  '狀態', '下次聯絡日', '聯絡紀錄'
];
var FIELD_KEYS = [
  'city', 'address', 'age', 'type', 'size', 'use', 'want',
  'relation', 'name', 'phone', 'lineId', 'talk', 'time'
];
// 選填的欄位，其他都必填
var OPTIONAL_KEYS = ['address', 'size', 'lineId'];

var STATUS_LIST = ['新進', '已聯絡，待約時間', '已約諮詢', '已諮詢', '已約看房', '已交報告書', '暫不需要'];
// 這兩種狀態不會出現在「今天要聯絡」
var STATUS_DONE = ['已交報告書', '暫不需要'];

var COL_STATUS = 16; // P 欄
var TZ = 'Asia/Taipei'; // 日期一律用台北時間
var NOTIFY_EMAIL = 'rickex.hong@gmail.com'; // 通知信收件人。系統放在 Rick 的帳號
var DUP_SECONDS = 600; // 同一支電話在這段時間內重複送出，視為重複（秒，最多 21600）
var COL_NEXT = 17; // Q 欄
var MAX_LEN = 100; // 每一格最多收幾個字，擋掉亂填的超長內容

/**
 * 主程式：建立名單試算表（名單、今天要聯絡、說明三個分頁）。
 * 只需要執行一次。重複執行會被擋下來，避免建出第二份試算表。
 */
function setup() {
  assertOwnerEditor_();
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('SHEET_ID')) {
    throw new Error(
      '已經建立過了，不會重複建立。\n試算表：' + props.getProperty('SHEET_URL') +
      '\n真的要重建，請先執行 resetSetup()。'
    );
  }

  var ss = SpreadsheetApp.create(SHEET_FILE_NAME);
  ss.setSpreadsheetTimeZone(TZ); // 「今天要聯絡」的 TODAY() 和日期顯示都用台北時間

  // 1. 名單分頁
  var list = ss.getSheets()[0];
  list.setName(LIST_SHEET);
  list.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
  list.setFrozenRows(1);
  formatListSheet_(list);

  // 2. 今天要聯絡分頁：下次聯絡日已到、而且還沒結案的人
  var today = ss.insertSheet(TODAY_SHEET);
  setupTodaySheet_(today);

  // 3. 說明分頁
  var info = ss.insertSheet(INFO_SHEET);
  var lines = [
    ['怎麼用', ''],
    ['1', '有人填問卷，資料會自動寫進「' + LIST_SHEET + '」，狀態自動填「新進」，下次聯絡日自動填隔天，同時寄 Email 通知。'],
    ['2', '每天打開「' + TODAY_SHEET + '」分頁，上面就是今天該聯絡的人。'],
    ['3', '聯絡完，回到「' + LIST_SHEET + '」：改「狀態」、改「下次聯絡日」、在「聯絡紀錄」寫一句。'],
    ['4', '追蹤節奏：隔天、三天後、七天後各聯絡一次，還是沒回就把狀態改成「暫不需要」。'],
    ['5', '對方說不需要，就立刻把狀態改成「暫不需要」，不再聯絡。'],
    ['注意', '不要在「' + LIST_SHEET + '」中間插入或刪除欄位，也不要改第一列的標題，不然新資料會寫錯位置。']
  ];
  info.getRange(1, 1, lines.length, 2).setValues(lines);
  info.getRange('A1').setFontWeight('bold');
  info.setColumnWidth(1, 80);
  info.setColumnWidth(2, 760);

  ss.setActiveSheet(list);
  props.setProperties({ SHEET_ID: ss.getId(), SHEET_URL: ss.getUrl() });

  Logger.log('試算表建好了：' + ss.getUrl());
  Logger.log('下一步：右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」。');
}

/**
 * 轉換用：幫「已經存在」的名單試算表加上「地址」欄（v1.1 的 17 欄 → v1.2 的 18 欄）。
 * 只能由擁有者在編輯器執行。可以重複執行：已經有「地址」欄就不會再插入，只會把格式和公式重新整理一次。
 * 做的事：
 * 1. 在「名單」分頁 C 欄插入「地址」（粗體標題）。原本 C 欄以後的資料整欄往右移，不會遺失。
 * 2. 把狀態下拉選單（P 欄）、下次聯絡日格式（Q 欄）、純文字格式（B～O 欄）放到正確位置。
 * 3. 更新「今天要聯絡」分頁的 A1、A2 公式和格式。
 * 標題列和預期的不一樣時會直接停下來、什麼都不改，避免把名單弄亂。
 */
function migrateAddAddress() {
  assertOwnerEditor_();
  var ssId = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!ssId) {
    throw new Error('找不到名單試算表的記錄（SHEET_ID），沒有東西可以轉換。');
  }
  var ss = SpreadsheetApp.openById(ssId);
  var list = ss.getSheetByName(LIST_SHEET);
  if (!list) {
    throw new Error('找不到「' + LIST_SHEET + '」分頁，沒有東西可以轉換。');
  }

  var addrIdx = HEADERS.indexOf('地址'); // 2，也就是 C 欄
  var oldHeaders = HEADERS.slice(0, addrIdx).concat(HEADERS.slice(addrIdx + 1)); // 沒有地址的舊版 17 欄

  // 用和 submitForm 同一把鎖，轉換時剛好有人送出問卷也不會寫到一半被插欄
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var inserted = false;
  try {
    var width = Math.max(list.getLastColumn(), HEADERS.length);
    if (list.getMaxColumns() < width) {
      list.insertColumnsAfter(list.getMaxColumns(), width - list.getMaxColumns());
    }
    var current = list.getRange(1, 1, 1, width).getValues()[0].map(function (h) {
      return String(h).trim();
    });

    if (headersMatch_(current, HEADERS)) {
      // 已經轉換過，不再插入
    } else if (headersMatch_(current, oldHeaders)) {
      list.insertColumnAfter(addrIdx); // 在 B 欄後面插入新的 C 欄，後面的資料、下拉選單、格式會跟著右移
      list.getRange(1, addrIdx + 1).setValue(HEADERS[addrIdx]);
      inserted = true;
    } else {
      throw new Error(
        '「' + LIST_SHEET + '」第一列的標題和預期的不一樣，沒有做任何更動。\n目前的標題：' +
        current.filter(function (h) { return h; }).join('、')
      );
    }

    list.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    formatListSheet_(list);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  // 「今天要聯絡」：重寫公式和格式。分頁被刪掉的話補一個回來
  var today = ss.getSheetByName(TODAY_SHEET) || ss.insertSheet(TODAY_SHEET);
  setupTodaySheet_(today);
  SpreadsheetApp.flush();

  Logger.log(inserted ? '已在 C 欄插入「地址」。' : '「地址」欄本來就在，沒有再插入，只重新整理格式和公式。');
  Logger.log('請打開試算表確認：' + ss.getUrl());
}

/**
 * 名單分頁的格式：純文字範圍、日期格式、狀態下拉選單、聯絡紀錄欄寬。
 * setup() 和 migrateAddAddress() 共用，位置全部由 HEADERS、COL_STATUS、COL_NEXT 算出來。重複套用不會出錯。
 * @param {GoogleAppsScript.Spreadsheet.Sheet} list 名單分頁
 */
function formatListSheet_(list) {
  var rows = list.getMaxRows() - 1;
  if (rows < 1) return;
  // 下拉選單只留在狀態欄，其他欄位清掉（轉換前的舊位置如果有殘留也一併清掉）
  list.getRange(2, 1, rows, HEADERS.length).clearDataValidations();
  // 問卷資料（B 欄到個資同意）全部當文字存，電話開頭的 0 才不會被吃掉
  list.getRange(2, 2, rows, COL_STATUS - 2).setNumberFormat('@');
  list.getRange(2, 1, rows, 1).setNumberFormat('yyyy/mm/dd hh:mm');
  list.getRange(2, COL_NEXT, rows, 1).setNumberFormat('yyyy/mm/dd');
  var rule = SpreadsheetApp.newDataValidation()
    .requireValueInList(STATUS_LIST, true)
    .setAllowInvalid(false)
    .build();
  list.getRange(2, COL_STATUS, rows, 1).setDataValidation(rule);
  list.setColumnWidth(HEADERS.length, 320);
}

/**
 * 「今天要聯絡」分頁：寫入 A1、A2 公式（下次聯絡日已到、而且還沒結案的人）和格式。
 * setup() 和 migrateAddAddress() 共用。欄位字母由常數算出來，目前是 A1:R1、A2:R、狀態 P、下次聯絡日 Q。
 * @param {GoogleAppsScript.Spreadsheet.Sheet} today 今天要聯絡分頁
 */
function setupTodaySheet_(today) {
  var src = "'" + LIST_SHEET + "'!";
  var last = colLetter_(HEADERS.length); // R
  var st = colLetter_(COL_STATUS);       // P
  var nx = colLetter_(COL_NEXT);         // Q
  var conditions = [src + nx + '2:' + nx + '<>""', src + nx + '2:' + nx + '<=TODAY()'];
  for (var i = 0; i < STATUS_DONE.length; i++) {
    conditions.push(src + st + '2:' + st + '<>"' + STATUS_DONE[i] + '"');
  }
  if (today.getMaxColumns() < HEADERS.length) {
    today.insertColumnsAfter(today.getMaxColumns(), HEADERS.length - today.getMaxColumns());
  }
  today.getRange('A1').setFormula('={' + src + 'A1:' + last + '1}');
  today.getRange('A2').setFormula(
    '=IFERROR(FILTER(' + src + 'A2:' + last + ',' + conditions.join(',') + '),"今天沒有要聯絡的人")'
  );
  today.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  today.setFrozenRows(1);
  var rows = today.getMaxRows() - 1;
  if (rows < 1) return;
  // 先把 B 欄以後還原成一般格式（舊版的日期格式留在錯的欄位會把狀態欄顯示壞），再設定兩個日期欄
  today.getRange(2, 2, rows, HEADERS.length - 1).setNumberFormat('@');
  today.getRange(2, 1, rows, 1).setNumberFormat('yyyy/mm/dd hh:mm');
  today.getRange(2, COL_NEXT, rows, 1).setNumberFormat('yyyy/mm/dd');
}

/**
 * 欄號轉欄位字母（1 → A、18 → R）。本系統只有 18 欄，只處理到 Z。
 * @param {number} n 第幾欄
 * @return {string} 欄位字母
 */
function colLetter_(n) {
  if (n < 1 || n > 26) throw new Error('欄號超出範圍：' + n);
  return String.fromCharCode(64 + n);
}

/**
 * 比對標題列：前面每一欄都要和預期的一樣，預期以外的欄位必須是空白。
 * @param {string[]} current 目前第一列的內容
 * @param {string[]} expected 預期的標題
 * @return {boolean} 是否一致
 */
function headersMatch_(current, expected) {
  for (var i = 0; i < current.length; i++) {
    if (current[i] !== (i < expected.length ? expected[i] : '')) return false;
  }
  return current.length >= expected.length;
}

/**
 * 網頁入口：有人打開問卷網址時，回傳問卷頁（Index.html）。
 * @return {GoogleAppsScript.HTML.HtmlOutput} 問卷頁
 */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('老屋簡易評估')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * 後端：接收問卷頁送來的資料，檢查後寫進試算表一列，並寄通知。
 * 由前端用 google.script.run.submitForm(data) 呼叫。
 * @param {Object} data 問卷答案，欄位名稱見 FIELD_KEYS，另外有 consent（是否同意個資）
 * @return {Object} { ok: true }；資料有問題時會丟出錯誤，前端會顯示訊息
 */
function submitForm(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('資料格式不對，請重新整理頁面再填一次。');
  }

  // 1. 檢查與清理
  var values = [];
  for (var i = 0; i < FIELD_KEYS.length; i++) {
    var key = FIELD_KEYS[i];
    var v = clean_(data[key]);
    if (/^其他(縣市)?：$/.test(v)) v = ''; // 選了「其他」但沒填內容
    if (!v && OPTIONAL_KEYS.indexOf(key) === -1) {
      throw new Error('還有必填的題目沒填：' + HEADERS[i + 1]);
    }
    values.push(v);
  }
  var phone = String(data.phone || '').trim();
  if (!isValidPhone_(phone)) {
    throw new Error('電話格式不對，請填手機或市話，例如 0912345678');
  }
  if (data.consent !== true) {
    throw new Error('需要勾選個資同意才能送出。');
  }

  // 2. 寫入一列。用鎖避免兩個人同時送出時寫到同一列
  var ssId = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!ssId) {
    throw new Error('系統還沒設定完成，請稍後再試。');
  }
  var tomorrow = taipeiMidnight_(1); // 台北時間的明天 00:00
  var row = [new Date()].concat(values, ['同意', STATUS_LIST[0], tomorrow, '']);

  var ss = SpreadsheetApp.openById(ssId);
  var sheet = ss.getSheetByName(LIST_SHEET);
  if (!sheet) {
    throw new Error('系統還沒設定完成，請稍後再試。');
  }
  var dupKey = 'dup_' + phoneDigits_(phone);
  var cache = CacheService.getScriptCache();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // 同一支電話剛剛才送過（例如網路慢、按了「再送一次」），不再多寫一列
    if (cache.get(dupKey)) {
      return { ok: true, duplicate: true };
    }
    var target = sheet.getLastRow() + 1;
    sheet.getRange(target, 1, 1, row.length).setValues([row]);
    SpreadsheetApp.flush();
    cache.put(dupKey, '1', DUP_SECONDS);
  } finally {
    lock.releaseLock();
  }

  // 3. 寄通知。信裡只放稱呼，其他資料到試算表看。寄信失敗不影響資料已寫入
  try {
    MailApp.sendEmail({
      to: NOTIFY_EMAIL || Session.getEffectiveUser().getEmail(),
      subject: '【老屋簡易評估】有新名單：' + clean_(data.name),
      body: '有人填了簡易評估。\n稱呼：' + clean_(data.name) + '\n\n打開名單：' + ss.getUrl()
    });
  } catch (err) {
    console.error('通知信寄送失敗：' + err);
  }

  return { ok: true };
}

/**
 * 只能由擁有者在 Apps Script 編輯器裡執行的動作（setup、testSubmit、resetSetup、migrateAddAddress）用。
 * 公開的問卷頁裡，任何人都能用 google.script.run 呼叫不以底線結尾的函式；
 * 從網頁呼叫時，訪客不是擁有者（匿名訪客的 active user 是空白），這裡會擋下來。
 */
function assertOwnerEditor_() {
  var active = String(Session.getActiveUser().getEmail() || '').toLowerCase();
  var owner = String(Session.getEffectiveUser().getEmail() || '').toLowerCase();
  if (!active || !owner || active !== owner) {
    throw new Error('這個動作只能由擁有者在 Apps Script 編輯器裡執行。');
  }
}

/**
 * 電話只留數字，用來比對重複送出。
 */
function phoneDigits_(phone) {
  return String(phone || '').replace(/\D/g, '');
}

/**
 * 電話檢查：開頭是 0，只能有數字、空白、減號，數字共 9～10 碼（手機 10 碼、市話含區碼 9～10 碼）。
 */
function isValidPhone_(phone) {
  var s = String(phone || '').trim();
  if (!/^0[0-9\-\s]*$/.test(s)) return false;
  var n = phoneDigits_(s).length;
  return n >= 9 && n <= 10;
}

/**
 * 台北時間「今天 + daysToAdd 天」的 00:00，回傳 Date。
 * 不依賴 Apps Script 專案本身的時區設定。
 */
function taipeiMidnight_(daysToAdd) {
  var p = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd').split('-').map(Number);
  var off = Utilities.formatDate(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)), TZ, 'Z'); // 例如 +08:00
  var m = off.match(/([+\-])(\d{2}):?(\d{2})?/);
  var offMin = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0)) : 480;
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + daysToAdd, 0, -offMin));
}

/**
 * 清理一格文字：去頭尾空白、限制長度、擋掉會被試算表當成公式的開頭。
 * @param {*} v 前端送來的值
 * @return {string} 可以安全寫進試算表的文字
 */
function clean_(v) {
  var s = String(v === undefined || v === null ? '' : v).trim().slice(0, MAX_LEN);
  if (/^[=+\-@]/.test(s)) {
    s = "'" + s;
  }
  return s;
}

/**
 * 測試用：不經過網頁，直接寫一筆假資料進試算表，確認後端是通的。
 * 執行後到試算表看有沒有多一列「測試先生」，看完請把那一列刪掉。
 */
function testSubmit() {
  assertOwnerEditor_();
  var result = submitForm({
    city: '新北市', address: '樹林區中山路一段', age: '30～39 年', type: '公寓（沒電梯）', size: '21～30 坪',
    use: '空著沒用', want: '出租，增加收入、能不能合法隔套', relation: '屋主本人',
    name: '測試先生', phone: '0912345678', lineId: 'test_id',
    talk: '電話、LINE', time: '平日晚上、週末', consent: true
  });
  Logger.log('寫入結果：' + JSON.stringify(result));
  Logger.log('請打開試算表確認：' + PropertiesService.getScriptProperties().getProperty('SHEET_URL'));
}

/**
 * 重來用：清掉記錄，之後可以再執行 setup()。
 * 不會刪除已經建好的試算表，要刪請自己到雲端硬碟刪。
 */
function resetSetup() {
  assertOwnerEditor_();
  PropertiesService.getScriptProperties().deleteAllProperties();
  Logger.log('已清除。舊的試算表還在雲端硬碟，不需要的話請手動刪除。');
}

// ===== 本檔函式清單 =====
// setup()              建立試算表，執行一次
// migrateAddAddress()  轉換：幫現有名單插入「地址」欄，可重複執行（v1.2 新增）
// formatListSheet_()   名單分頁的格式與狀態下拉（v1.2 新增，setup 和轉換共用）
// setupTodaySheet_()   今天要聯絡分頁的公式與格式（v1.2 新增，setup 和轉換共用）
// colLetter_()         欄號轉欄位字母（v1.2 新增）
// headersMatch_()      比對標題列（v1.2 新增）
// doGet()              網頁入口，回傳問卷頁
// submitForm()         後端：收資料、寫入試算表、寄通知
// assertOwnerEditor_() 檢查是不是擁有者在編輯器執行
// phoneDigits_()       電話只留數字
// isValidPhone_()      電話格式檢查
// taipeiMidnight_()    台北時間某天的 00:00
// clean_()             清理文字
// testSubmit()         測試：寫一筆假資料
// resetSetup()         重來：清掉記錄
