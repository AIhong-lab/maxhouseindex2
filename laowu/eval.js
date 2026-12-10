// 老屋簡易評估｜「自動簡易評估」的規則。填完問卷後，照這裡的規則組出一頁建議給對方看。
// ⚠️ 下面的文字都是草稿，是對外內容，上線前請 Rick／Max 逐句核准或改寫。
// 寫法：每一條有「什麼情況下出現（when）」和「出現的文字（text）」。a 是對方的答案，例如 a.want、a.use、a.age。
(function () {
  function has(v, word) { return String(v || '').indexOf(word) >= 0; }

  window.LAOWU_EVAL = {
    title: '您的簡易評估',
    lead: '依您填的內容，先整理幾個可以考慮的方向。實際能怎麼做，要到現場看過屋況才能確定。',
    rules: [
      { when: function (a) { return has(a.want, '出租'); },
        text: '出租增加收入：可以先確認屋況和格局，再評估整層出租或分租哪一種比較適合。' },
      { when: function (a) { return has(a.want, '隔套'); },
        text: '合法隔套：要看建物的使用類別、樓層和消防條件，需要到現場確認才能判斷。' },
      { when: function (a) { return has(a.want, '補助'); },
        text: '修繕補助：各縣市的申請條件和期程不同，我們可以協助確認這間房子適不適用。' },
      { when: function (a) { return has(a.want, '自住'); },
        text: '整理後自住：可以從漏水、管線、進出動線這幾項先檢查，排出整理的優先順序。' },
      { when: function (a) { return has(a.want, '空屋') || has(a.use, '空著'); },
        text: '空屋活化：空著的房子可以評估整理後出租或自用，先了解屋況，再決定要投入多少。' },
      { when: function (a) { return has(a.want, '還不確定'); },
        text: '還不確定也沒關係：到現場看過之後，我們會整理幾個可行的方向給您參考。' },
      { when: function (a) { return has(a.age, '30') || has(a.age, '40'); },
        text: '屋齡比較高的房子，建議優先檢查漏水、電線和給排水管線。' },
      { when: function (a) { return a.relation && a.relation !== '屋主本人'; },
        text: '提醒：之後討論方案時，需要屋主本人一起參與或同意。' }
    ],
    fallback: '到現場看過之後，我們會依屋況整理幾個可行的方向給您參考。',
    askTitle: '想進一步談談嗎？',
    askText: '如果想了解更多，我們可以跟您約時間到現場看看，再一起討論適合的做法。',
    yes: '想，請跟我聯絡',
    no: '先不用，謝謝',
    yesDone: '好的，我們會依您選的方式和時段跟您聯絡，約時間到現場看看。',
    noDone: '沒問題，謝謝您花時間填寫。之後有需要，隨時可以在 LINE 上找我們。'
  };
})();
