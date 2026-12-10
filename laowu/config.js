// 老屋簡易評估｜網站設定。只有這個檔案需要你填東西。
// 這裡的內容都是「可以公開」的設定（網頁本來就看得到），不要放密碼或 LINE 權杖。

// 1. Firebase 設定：Firebase 控制台 → 專案設定 → 你的應用程式 → 網頁應用程式 → firebaseConfig，整段貼進來。
//    誰能讀寫資料是由 firestore.rules 管的，不是靠這一段保密。
window.LAOWU_FIREBASE = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: ''
};

// 2. 完成頁「加入包租翁 LINE」按鈕的連結。
window.LAOWU_LINE_URL = 'https://line.me/R/ti/p/@kev7865s';

// 3. LIFF ID（選填）。填了之後，從 LINE 裡面打開問卷時，會自動記下對方的 LINE 名稱和 userId，
//    後台就知道這筆名單是哪一個 LINE 好友。沒填也能用，只是不會自動對上。
//    取得方式：LINE Developers → LINE Login channel → LIFF → 新增，Endpoint URL 填問卷網址，Scope 勾 profile。
window.LAOWU_LIFF_ID = '';
