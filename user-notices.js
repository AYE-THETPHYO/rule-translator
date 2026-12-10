// 利用者画面: 日ごとのお知らせ(連絡 + その日に追加・更新されたルール)。
// 重要・緊急のお知らせは期限まで上部に固定。前回見たあとの新着には NEW を付ける。写真・ファイルも表示。
const LAST_SEEN_KEY = "company-rule-last-seen-v1";
const VIEW_KEY = "company-rule-user-view-v1";
const PRIORITY_BADGES = {
  urgent: "⚠ 緊急 / Urgent",
  important: "! 重要 / Important",
};
const userTabs = document.getElementById("user-tabs");
const noticeView = document.getElementById("notice-view");
const noticeFeed = document.getElementById("notice-feed");
const noticeNewCount = document.getElementById("notice-new-count");

let userNotices = [];
let currentView = "notices";
// お知らせタブの中の絞り込み: all(すべて) / notices(朝礼・連絡) / rules(新しいルール)
const FILTER_KEY = "company-rule-feed-filter-v1";
const feedFilterBox = document.getElementById("feed-filter");
let feedFilter = "all";
try {
  const savedFilter = localStorage.getItem(FILTER_KEY);
  if (["all", "notices", "rules"].includes(savedFilter)) feedFilter = savedFilter;
} catch {
  /* 無視 */
}
const showNoticeItems = () => feedFilter !== "rules";
const showRuleItems = () => feedFilter !== "notices";

function updateFilterChips() {
  feedFilterBox.querySelectorAll("[data-filter]").forEach((button) => {
    const active = button.dataset.filter === feedFilter;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  const counts = {
    notices: userNotices.filter((notice) => isNew(notice.createdAt)).length,
    rules: rules.filter((rule) => isNew(rule.updatedAt)).length,
  };
  feedFilterBox.querySelectorAll("[data-new-for]").forEach((badge) => {
    const count = counts[badge.dataset.newFor];
    badge.hidden = !count;
    badge.textContent = count;
  });
}

feedFilterBox.addEventListener("click", (event) => {
  const filter = event.target.closest("[data-filter]")?.dataset.filter;
  if (!filter || filter === feedFilter) return;
  feedFilter = filter;
  try {
    localStorage.setItem(FILTER_KEY, filter);
  } catch {
    /* 無視 */
  }
  renderNotices();
});

function emptyFeedMessage(forDay) {
  if (feedFilter === "notices") return forDay ? "この日の朝礼・連絡はありません。<br />No daily notices on this day." : "まだ朝礼・連絡はありません。<br />No daily notices yet.";
  if (feedFilter === "rules") return forDay ? "この日の新しいルールはありません。<br />No new rules on this day." : "まだ新しいルールはありません。<br />No new rules yet.";
  return forDay ? "この日のお知らせはありません。<br />No notices on this day." : "まだお知らせはありません。";
}
let lastSeen = "";
let seenThisVisit = "";
const showJapanese = new Set();
const liveTranslations = new Map(); // 端末でその場翻訳した結果 `${id}|${lang}`
const SHOW_BOTH_KEY = "company-rule-show-both-v1";
const showBothInput = document.getElementById("show-both");
let showBoth = false;
try {
  showBoth = localStorage.getItem(SHOW_BOTH_KEY) === "1";
} catch {
  /* 無視 */
}
showBothInput.checked = showBoth;
showBothInput.addEventListener("change", () => {
  showBoth = showBothInput.checked;
  try {
    localStorage.setItem(SHOW_BOTH_KEY, showBoth ? "1" : "0");
  } catch {
    /* 無視 */
  }
  if (!noticeView.hidden) renderNotices();
});

try {
  lastSeen = localStorage.getItem(LAST_SEEN_KEY) || "";
  currentView = localStorage.getItem(VIEW_KEY) || "notices";
} catch {
  /* 無視 */
}
seenThisVisit = lastSeen;

async function loadNotices() {
  try {
    userNotices = await fetchNotices(90);
  } catch (error) {
    userNotices = [];
    noticeFeed.innerHTML = `<p class="notice">${escapeHtml(error.message)}</p>`;
  }
}

function isNew(timestamp) {
  return Boolean(timestamp) && (!seenThisVisit || timestamp > seenThisVisit);
}

function isPinned(notice, today = todayInJapan()) {
  return notice.priority !== "normal" && Boolean(notice.pinnedUntil) && notice.pinnedUntil >= today;
}

function newItemCount() {
  return userNotices.filter((notice) => isNew(notice.createdAt)).length
    + rules.filter((rule) => isNew(rule.updatedAt)).length;
}

function hideMainViews() {
  userTabs.hidden = true;
  noticeView.hidden = true;
  listView.hidden = true;
}

function showMainView() {
  userTabs.hidden = false;
  userTabs.querySelectorAll("[data-view]").forEach((button) => button.classList.toggle("active", button.dataset.view === currentView));
  const count = newItemCount();
  const hasUrgent = userNotices.some((notice) => notice.priority === "urgent" && isPinned(notice));
  noticeNewCount.hidden = !count && !hasUrgent;
  noticeNewCount.textContent = count || "!";
  if (currentView === "notices") {
    listView.hidden = true;
    noticeView.hidden = false;
    renderNotices();
    markSeen();
  } else {
    noticeView.hidden = true;
    listView.hidden = false;
    renderList();
  }
}

// お知らせを開いたら「ここまで見た」と記録(この表示中は NEW を残す)
function markSeen() {
  try {
    localStorage.setItem(LAST_SEEN_KEY, new Date().toISOString());
  } catch {
    /* 無視 */
  }
}

userTabs.addEventListener("click", (event) => {
  const view = event.target.closest("[data-view]")?.dataset.view;
  if (!view) return;
  currentView = view;
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    /* 無視 */
  }
  showMainView();
});

function formatFeedDate(date, lang) {
  const day = new Date(`${date}T00:00:00Z`);
  const options = { timeZone: "UTC", month: "long", day: "numeric", weekday: "short" };
  const jaLabel = day.toLocaleDateString("ja-JP", options);
  let label = jaLabel;
  try {
    label = day.toLocaleDateString(lang === "ja" ? "ja-JP" : lang, options);
  } catch {
    /* 日本語表記のまま */
  }
  return lang === "ja" || label === jaLabel ? jaLabel : `${label}(${jaLabel})`;
}

function noticeText(notice, lang) {
  if (lang === "ja" || showJapanese.has(notice.id)) return { title: notice.title, body: notice.body, translated: lang === "ja" };
  const saved = notice.translations?.[lang];
  if (saved?.title) return { title: saved.title, body: saved.body || "", translated: true };
  const live = liveTranslations.get(`${notice.id}|${lang}`);
  if (live) return { ...live, translated: true };
  return { title: notice.title, body: notice.body, translated: false };
}

function renderAttachments(notice) {
  const items = notice.attachments || [];
  if (!items.length) return "";
  const images = items.filter((item) => (item.type || "").startsWith("image/"));
  const files = items.filter((item) => !(item.type || "").startsWith("image/"));
  return `
    ${images.length ? `<div class="notice-images">${images.map((item) => {
      const url = storedFileUrl(item.path);
      return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener"><img src="${escapeHtml(url)}" alt="${escapeHtml(item.name)}" loading="lazy" /></a>`;
    }).join("")}</div>` : ""}
    ${files.length ? `<div class="notice-files">${files.map((item) => `
      <a class="file-chip" href="${escapeHtml(storedFileUrl(item.path, item.name))}" target="_blank" rel="noopener">
        <span aria-hidden="true">${/pdf$/i.test(item.type) || /\.pdf$/i.test(item.name) ? "📄" : "📎"}</span>${escapeHtml(item.name)}
      </a>`).join("")}</div>` : ""}`;
}

function renderNoticeItem(notice, lang) {
  const text = noticeText(notice, lang);
  const canToggle = lang !== "ja";
  const textLang = text.translated ? lang : "ja";
  const priorityClass = notice.priority !== "normal" ? `priority-${notice.priority}` : "";
  return `
    <article class="feed-item ${priorityClass} ${isNew(notice.createdAt) ? "is-new" : ""}">
      <div class="feed-item-head">
        ${notice.priority !== "normal"
          ? `<span class="priority-badge priority-${notice.priority}">${PRIORITY_BADGES[notice.priority]}</span>`
          : '<span class="feed-kind">お知らせ</span>'}
        ${isNew(notice.createdAt) ? '<span class="new-badge">NEW</span>' : ""}
      </div>
      <h3 lang="${textLang}">${escapeHtml(text.title)}</h3>
      ${text.body ? `<p class="notice-body-text" lang="${textLang}">${escapeHtml(text.body)}</p>` : ""}
      ${showBoth && canToggle && text.translated ? `
        <div class="original-ja" lang="ja">
          <span class="original-label">日本語の原文</span>
          <strong>${escapeHtml(notice.title)}</strong>
          ${notice.body ? `<p class="notice-body-text">${escapeHtml(notice.body)}</p>` : ""}
        </div>` : ""}
      ${renderAttachments(notice)}
      ${canToggle && !text.translated && !showJapanese.has(notice.id)
        ? `<button class="small-btn" data-translate-notice="${notice.id}" type="button">${escapeHtml(langLabel(lang))}に翻訳する</button>`
        : ""}
      ${canToggle && !showBoth && (text.translated || showJapanese.has(notice.id))
        ? `<button class="small-btn" data-toggle-ja="${notice.id}" type="button">${showJapanese.has(notice.id) ? "翻訳を表示" : "日本語の原文を見る"}</button>`
        : ""}
    </article>`;
}

function ruleFeedItem(rule, key) {
  return `
    <a class="feed-item feed-rule ${isNew(rule.updatedAt) ? "is-new" : ""}" href="#rule-${encodeURIComponent(rule.id)}">
      <span class="pdf-icon" aria-hidden="true">PDF</span>
      <div>
        <div class="feed-item-head">
          <span class="feed-kind rule-kind">${rule.createdAt && dateKeyInJapan(rule.createdAt) === key ? "新しいルール" : "ルール更新"}</span>
          ${isNew(rule.updatedAt) ? '<span class="new-badge">NEW</span>' : ""}
        </div>
        <h3>${escapeHtml(rule.title)}</h3>
      </div>
    </a>`;
}

// ===== 日付で探す =====
const feedDateInput = document.getElementById("feed-date");
const feedShowAll = document.getElementById("feed-show-all");
let searchDate = "";
let searchNotices = [];
let searchError = "";

function shiftDate(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function searchByDate(dateKey) {
  searchDate = dateKey;
  feedDateInput.value = dateKey;
  feedShowAll.hidden = !dateKey;
  if (!dateKey) {
    renderNotices();
    return;
  }
  noticeFeed.innerHTML = '<p class="pdf-loading">検索しています… / Searching…</p>';
  try {
    searchNotices = await fetchNoticesByDate(dateKey);
    searchError = "";
  } catch (error) {
    searchNotices = [];
    searchError = error.message;
  }
  if (searchDate === dateKey) renderNotices();
}

feedDateInput.max = todayInJapan();
feedDateInput.addEventListener("change", () => searchByDate(feedDateInput.value));
feedShowAll.addEventListener("click", () => searchByDate(""));
document.getElementById("feed-prev-day").addEventListener("click", () => searchByDate(shiftDate(searchDate || todayInJapan(), -1)));
document.getElementById("feed-next-day").addEventListener("click", () => {
  const next = shiftDate(searchDate || todayInJapan(), 1);
  searchByDate(next > todayInJapan() ? todayInJapan() : next);
});

function renderDateResults() {
  const lang = prefs.lang;
  if (searchError) {
    noticeFeed.innerHTML = `<p class="notice">${escapeHtml(searchError)}</p>`;
    return;
  }
  const items = [
    ...(showNoticeItems() ? searchNotices.map((notice) => renderNoticeItem(notice, lang)) : []),
    ...(showRuleItems() ? rules
      .filter((rule) => rule.updatedAt && dateKeyInJapan(rule.updatedAt) === searchDate)
      .map((rule) => ruleFeedItem(rule, searchDate)) : []),
  ];
  noticeFeed.innerHTML = `
    <section class="feed-day">
      <h2 class="feed-date ${searchDate === todayInJapan() ? "is-today" : ""}">${searchDate === todayInJapan() ? '<span class="today-badge">今日</span>' : ""}${escapeHtml(formatFeedDate(searchDate, lang))}</h2>
      ${items.join("") || `<p class="empty-state">${emptyFeedMessage(true)}</p>`}
    </section>`;
}

function renderNotices() {
  updateFilterChips();
  if (searchDate) {
    renderDateResults();
    return;
  }
  const lang = prefs.lang;
  const today = todayInJapan();

  // 期限内の重要・緊急のお知らせ(緊急を先に)
  const pinned = !showNoticeItems() ? [] : userNotices
    .filter((notice) => isPinned(notice, today))
    .sort((a, b) => (a.priority === "urgent" ? 0 : 1) - (b.priority === "urgent" ? 0 : 1) || b.date.localeCompare(a.date));

  const days = new Map();
  const dayOf = (key) => {
    if (!days.has(key)) days.set(key, { notices: [], rules: [] });
    return days.get(key);
  };
  if (showNoticeItems()) userNotices.filter((notice) => !isPinned(notice, today)).forEach((notice) => dayOf(notice.date).notices.push(notice));
  if (showRuleItems()) rules.forEach((rule) => {
    if (rule.updatedAt) dayOf(dateKeyInJapan(rule.updatedAt)).rules.push(rule);
  });
  const keys = [...days.keys()].sort((a, b) => b.localeCompare(a)).slice(0, 60);

  if (!keys.length && !pinned.length) {
    noticeFeed.innerHTML = `<p class="empty-state">${emptyFeedMessage(false)}</p>`;
    return;
  }

  const pinnedHtml = pinned.length ? `
    <section class="pinned-box ${pinned.some((notice) => notice.priority === "urgent") ? "has-urgent" : ""}">
      <h2 class="pinned-title">重要なお知らせ <small>Important</small></h2>
      ${pinned.map((notice) => renderNoticeItem(notice, lang)).join("")}
    </section>` : "";

  noticeFeed.innerHTML = pinnedHtml + keys
    .map((key) => {
      const day = days.get(key);
      const items = [
        ...day.notices.map((notice) => renderNoticeItem(notice, lang)),
        ...day.rules.map((rule) => ruleFeedItem(rule, key)),
      ];
      return `
        <section class="feed-day">
          <h2 class="feed-date ${key === today ? "is-today" : ""}">${key === today ? '<span class="today-badge">今日</span>' : ""}${escapeHtml(formatFeedDate(key, lang))}</h2>
          ${items.join("")}
        </section>`;
    })
    .join("");
}

noticeFeed.addEventListener("click", async (event) => {
  const toggleId = event.target.dataset.toggleJa;
  if (toggleId) {
    if (showJapanese.has(toggleId)) showJapanese.delete(toggleId);
    else showJapanese.add(toggleId);
    renderNotices();
    return;
  }
  const translateId = event.target.dataset.translateNotice;
  if (!translateId) return;
  const notice = userNotices.find((item) => item.id === translateId);
  if (!notice) return;
  event.target.disabled = true;
  event.target.textContent = "翻訳中…";
  try {
    const lang = prefs.lang;
    liveTranslations.set(`${notice.id}|${lang}`, {
      title: await translateText(notice.title, lang),
      body: notice.body ? await translateText(notice.body, lang) : "",
    });
  } catch {
    event.target.textContent = "翻訳できませんでした";
    return;
  }
  renderNotices();
});
