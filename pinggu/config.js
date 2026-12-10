/* 老屋簡易評估｜設定（問卷、查詢頁、後台共用，部署時只需要改這個檔案）
   APPS_SCRIPT_URL：Apps Script 部署好的網址，結尾是 /exec。沒填的話問卷送不出去。
   LINE_URL：加入 LINE 官方帳號的連結。
   LIFF_ID：選用。填了之後，在 LINE 裡透過 LIFF 連結打開問卷時，會把 LINE 身分一起送出。
   LINE_AUTO_REPLY：LINE Webhook 設定好、測過會自動回覆之後才改成 true。
     改成 true 後，問卷完成頁的 LINE 按鈕會幫填寫人帶入「案號 電話」，傳送後就會收到確認訊息。
   這裡不要放任何金鑰（後台金鑰、Channel access token、Channel secret）。 */
window.PINGGU = {
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbzZm9qSd_wIFSzc3qBEytORqsh_Pl-ONX19F_6pxtOiLnsn6vt2uLWGCdyWSnXi1x-zig/exec',
  LINE_URL: 'https://line.me/R/ti/p/@kev7865s',
  LIFF_ID: '',
  LINE_AUTO_REPLY: false
};
