// 管理者画面: 日本語ファイル(PDF・スライド・画像)をアップロード → 日本語を読み取り → 各言語に翻訳 → 翻訳PDFを作成
const DEFAULT_LANGUAGES = new Set(["my", "vi", "ne"]);
const MANY_LANGUAGES = 15;
const OCR_MIN_CONFIDENCE = 60;

const ruleForm = document.getElementById("rule-form");
const ruleList = document.getElementById("rule-list");
const ruleSearch = document.getElementById("rule-search");
const viewerCard = document.getElementById("viewer-card");
const countBadge = document.getElementById("count-badge");
const resetFormBtn = document.getElementById("reset-form");
const exportSelectedBtn = document.getElementById("export-selected");
const statusMessage = document.getElementById("status-message");
const titleInput = document.getElementById("title");
const japaneseTextInput = document.getElementById("japaneseText");
const pdfUploadInput = document.getElementById("pdfUpload");
const languageOptions = document.getElementById("language-options");
const languageSearch = document.getElementById("language-search");
const submitBtn = document.getElementById("submit-btn");
const formTitle = document.getElementById("form-title");
const openUserView = document.getElementById("open-user-view");
const statRules = document.getElementById("stat-rules");
const statLangs = document.getElementById("stat-langs");
const selectedCount = document.getElementById("selected-count");
const blocksSection = document.getElementById("blocks-section");
const blocksList = document.getElementById("blocks-list");
const blocksCount = document.getElementById("blocks-count");
const textSection = document.getElementById("text-section");
const engineNote = document.getElementById("engine-note");

let rules = [];
let selectedId = "";
let editingId = "";
let selectedLang = "ja";
let isBusy = false;
let currentFile = null; // 今回アップロードしたファイル
let currentOfficeName = ""; // 今回読み取った Word・Excel のファイル名(文章だけ使う)
let currentPages = null; // そのページ画像
let currentBlocks = []; // 読み取った日本語ブロック
let ocrWorkerPromise = null;

function createId() {
  return window.crypto?.randomUUID?.() || `rule-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function showStatus(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("error", isError);
}

async function loadRules() {
  rules = await fetchRules();
  await loadContentAuthors().catch(() => {});
  if (!getRuleById(selectedId)) selectedId = rules[0]?.id || "";
}

function getRuleById(id) {
  return rules.find((rule) => rule.id === id);
}

function selectedMode() {
  return ruleForm.querySelector('input[name="outputMode"]:checked')?.value || "layout";
}

function setMode(mode) {
  const radio = ruleForm.querySelector(`input[name="outputMode"][value="${mode}"]`);
  if (radio) radio.checked = true;
}

// ===== 翻訳先言語の選択 =====
// Chrome内蔵翻訳が使える言語(数秒で終わる)。それ以外はPCの翻訳AIを使うので数分かかる
const CHROME_FAST_LANGS = new Set(["ar", "bg", "bn", "cs", "da", "de", "el", "en", "es", "fi", "fr", "he", "hi", "hr", "hu", "id", "it", "kn", "ko", "lt", "mr", "nl", "no", "nb", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "ta", "te", "th", "tr", "uk", "vi", "zh"]);
function isFastLang(code) {
  return hasChromeTranslator() && CHROME_FAST_LANGS.has(code) && !chromeUnavailable.has(code);
}

function renderLanguageOptions(checked = DEFAULT_LANGUAGES) {
  const option = ([code, info]) => `
      <label class="language-option" data-search="${escapeHtml(`${info.name} ${code} ${nativeLanguageName(code)}`.toLocaleLowerCase("ja"))}">
        <input type="checkbox" value="${code}" ${checked.has(code) ? "checked" : ""} />
        <span class="lang-name">${escapeHtml(info.label)}</span>
        ${isFastLang(code) ? '<span class="speed fast">すぐ</span>' : '<span class="speed slow">AI・数分</span>'}
      </label>
    `;
  const common = COMMON_LANGS.filter((code) => LANGS[code]).map((code) => [code, LANGS[code]]);
  const others = Object.entries(LANGS)
    .filter(([code]) => code !== "ja" && !COMMON_LANGS.includes(code))
    .sort(([, first], [, second]) => first.name.localeCompare(second.name, "ja"));
  languageOptions.innerHTML = `
    <p class="lang-group-title">よく使う言語</p>
    ${common.map(option).join("")}
    <p class="lang-group-title">その他の言語</p>
    ${others.map(option).join("")}
  `;
  applyLanguageFilter();
  updateSelectedCount();
}

function checkedLanguages() {
  return Array.from(languageOptions.querySelectorAll('input[type="checkbox"]:checked')).map((cb) => cb.value);
}

function updateSelectedCount() {
  const total = languageOptions.querySelectorAll('input[type="checkbox"]').length;
  selectedCount.textContent = `${checkedLanguages().length} / ${total} 言語を選択中`;
}

function setLanguagesChecked(checked, onlyVisible = false) {
  languageOptions.querySelectorAll(".language-option").forEach((option) => {
    if (onlyVisible && option.hidden) return;
    option.querySelector("input").checked = checked;
  });
  updateSelectedCount();
}

function applyLanguageFilter() {
  const query = languageSearch.value.trim().toLocaleLowerCase("ja");
  languageOptions.querySelectorAll(".language-option").forEach((option) => {
    option.hidden = !option.dataset.search.includes(query);
  });
  languageOptions.querySelectorAll(".lang-group-title").forEach((title) => {
    title.hidden = Boolean(query);
  });
}

function renderEngineNote() {
  engineNote.textContent = (hasChromeTranslator()
    ? "「すぐ」の言語はChrome内蔵翻訳で数秒、「AI・数分」の言語はこのPCで動く翻訳AI(無料・上限なし)で時間がかかります。"
    : "このPCのChromeには内蔵翻訳がないため、すべての言語をこのPCで動く翻訳AI(無料・上限なし)で翻訳します。Chromeを最新にすると、多くの言語が数秒で終わります。")
    + "初回だけ翻訳AIのダウンロード(約870MB)に数分かかります。"
    + "翻訳できなかった言語は「未翻訳」として保存され、あとで「翻訳をやり直す」で翻訳できます。";
}

// クリック直後に呼ぶ(Chromeの翻訳モデルのダウンロードにはユーザー操作が必要なため)
function prepareChromeTranslators(langs) {
  if (!hasChromeTranslator()) return Promise.resolve();
  return Promise.allSettled(langs.filter((lang) => !chromeTranslators.has(lang)).map((lang) =>
    withTimeout(self.Translator.create({ sourceLanguage: "ja", targetLanguage: lang }), 20000)
      .then((translator) => chromeTranslators.set(lang, translator))
      .catch(() => chromeUnavailable.add(lang))));
}

// ===== ファイル読み取り(PDFの文字 / 画像はOCR) =====
function getOcrWorker() {
  if (!window.Tesseract) throw new Error("文字認識(OCR)ライブラリを読み込めませんでした。");
  if (!ocrWorkerPromise) {
    // PSM 11(まばらなテキスト): ポスターやスライドのように文字が散らばっている画像向け
    ocrWorkerPromise = window.Tesseract.createWorker("jpn").then(async (worker) => {
      await worker.setParameters({ tessedit_pageseg_mode: "11" });
      return worker;
    });
  }
  return ocrWorkerPromise;
}

// 日本語らしさ(ひらがな・カタカナ・漢字の割合)
function japaneseRatio(text) {
  const chars = Array.from(text.replace(/\s/g, ""));
  if (!chars.length) return 0;
  return chars.filter((char) => /[\u3001-\u30ff\u3400-\u9fff]/.test(char)).length / chars.length;
}

// 1行の中で単語の間が大きく空いていたら別の段として分ける(2段組みのポスター・スライド対策)
function splitLineByGaps(line) {
  const words = (line.words || []).filter((word) => word.text.trim());
  if (!words.length) return [line];
  const height = line.bbox.y1 - line.bbox.y0;
  const groups = [[words[0]]];
  for (let index = 1; index < words.length; index += 1) {
    const gap = words[index].bbox.x0 - words[index - 1].bbox.x1;
    if (gap > height * 1.2) groups.push([]);
    groups[groups.length - 1].push(words[index]);
  }
  return groups.map((group) => ({
    text: group.map((word) => word.text).join(" "),
    confidence: group.reduce((sum, word) => sum + word.confidence, 0) / group.length,
    bbox: {
      x0: Math.min(...group.map((word) => word.bbox.x0)),
      y0: Math.min(...group.map((word) => word.bbox.y0)),
      x1: Math.max(...group.map((word) => word.bbox.x1)),
      y1: Math.max(...group.map((word) => word.bbox.y1)),
    },
  }));
}

async function ocrPage(canvas, pageIndex) {
  const worker = await getOcrWorker();
  const { data } = await worker.recognize(canvas);
  const lines = (data.lines || [])
    .filter((line) => line.confidence >= OCR_MIN_CONFIDENCE)
    .flatMap(splitLineByGaps)
    .map((line) => ({
      x0: line.bbox.x0,
      y0: line.bbox.y0,
      x1: line.bbox.x1,
      y1: line.bbox.y1,
      h: line.bbox.y1 - line.bbox.y0,
      text: cleanOcrText(line.text),
    }))
    .filter((line) => line.text.replace(/\s/g, "").length >= 3 && japaneseRatio(line.text) >= 0.6);
  return groupLinesIntoBlocks(lines, pageIndex);
}

async function readFile(file) {
  showStatus("ファイルを読み込み中です…");
  const pages = await renderSourcePages(file);
  const blocks = [];
  for (const [index, page] of pages.entries()) {
    let pageBlocks = groupLinesIntoBlocks(groupItemsIntoLines(page.items), index);
    if (!pageBlocks.length) {
      showStatus(`画像から日本語を読み取っています(OCR)… ${index + 1}/${pages.length}ページ${ocrWorkerPromise ? "" : " ※初回は準備に少し時間がかかります"}`);
      pageBlocks = await ocrPage(page.canvas, index);
    }
    blocks.push(...pageBlocks);
  }
  return { pages, blocks };
}

// ===== Word・Excel の読み取り(文章だけ取り出す) =====
const scriptLoads = {};
function loadScriptOnce(url) {
  if (!scriptLoads[url]) {
    scriptLoads[url] = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.onload = resolve;
      script.onerror = () => {
        delete scriptLoads[url];
        reject(new Error("読み取り用のプログラムを読み込めませんでした。インターネット接続を確認してください。"));
      };
      document.head.appendChild(script);
    });
  }
  return scriptLoads[url];
}

function officeKind(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".docx")) return "word";
  if (/\.(xlsx|xls|csv)$/.test(name)) return "excel";
  if (name.endsWith(".doc")) return "old-word";
  return "";
}

async function extractOfficeText(file, kind) {
  const buffer = await file.arrayBuffer();
  if (kind === "word") {
    await loadScriptOnce("https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js");
    const result = await window.mammoth.extractRawText({ arrayBuffer: buffer });
    return result.value;
  }
  await loadScriptOnce("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js");
  const book = window.XLSX.read(buffer, { type: "array" });
  const sheets = book.SheetNames.map((name) => {
    const rows = window.XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, blankrows: false, defval: "" });
    const lines = rows
      .map((row) => row.map((cell) => String(cell).trim()).filter(Boolean).join("　"))
      .filter(Boolean);
    return { name, lines };
  }).filter((sheet) => sheet.lines.length);
  return sheets
    .map((sheet) => (sheets.length > 1 ? [`【${sheet.name}】`, ...sheet.lines] : sheet.lines).join("\n"))
    .join("\n\n");
}

async function handleOfficeFile(file, kind) {
  if (kind === "old-word") {
    throw new Error("古い形式の Word(.doc)は読めません。Word で「名前を付けて保存」→「Word 文書(.docx)」で保存し直してください。");
  }
  showStatus(kind === "word" ? "Word の文章を読み取っています…" : "Excel の文章を読み取っています…");
  const text = (await extractOfficeText(file, kind))
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  currentFile = null;
  currentPages = null;
  currentBlocks = [];
  currentOfficeName = file.name;
  japaneseTextInput.value = text;
  if (!titleInput.value.trim()) titleInput.value = file.name.replace(/\.[^.]+$/, "");
  setMode("text");
  renderBlocks();
  if (text) {
    showStatus(`${file.name} から文章を読み取りました。下の「日本語本文」を確認・修正してから保存してください(テキストのみの翻訳PDFになります)。`);
  } else {
    showStatus("文章を読み取れませんでした。下の「日本語本文」に文章を入力してください。", true);
  }
}

async function handleFileSelected(file) {
  if (!file) return;
  setBusy(true);
  try {
    currentOfficeName = "";
    const kind = officeKind(file);
    if (kind) {
      await handleOfficeFile(file, kind);
      return;
    }
    const { pages, blocks } = await readFile(file);
    currentFile = file;
    currentPages = pages;
    currentBlocks = blocks;
    japaneseTextInput.value = blocks.map((block) => block.text).join("\n");
    if (!titleInput.value.trim()) titleInput.value = file.name.replace(/\.[^.]+$/, "");
    renderBlocks();
    if (blocks.length) {
      showStatus(`${file.name}(${pages.length}ページ)から日本語を${blocks.length}か所読み取りました。内容を確認して保存してください。`);
    } else {
      setMode("text");
      showStatus("日本語の文字を読み取れませんでした。本文を入力すると、テキストのみの翻訳PDFを作成できます。", true);
    }
  } catch (error) {
    currentFile = null;
    currentPages = null;
    currentBlocks = [];
    renderBlocks();
    showStatus(`ファイルの読み取りに失敗しました: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

// ===== 読み取った日本語の確認・修正 =====
function renderBlocks() {
  const hasBlocks = currentBlocks.length > 0;
  blocksSection.hidden = !hasBlocks;
  textSection.hidden = hasBlocks;
  blocksCount.textContent = `${currentBlocks.length}か所`;
  const pageCount = new Set(currentBlocks.map((block) => block.page)).size;
  blocksList.innerHTML = currentBlocks
    .map((block, index) => `
      <div class="block-row">
        ${pageCount > 1 || block.page > 0 ? `<span class="block-page">${block.page + 1}p</span>` : ""}
        <textarea data-index="${index}" rows="${Math.min(4, Math.max(1, Math.ceil(block.text.length / 28)))}">${escapeHtml(block.text)}</textarea>
        <button class="small-btn danger" data-remove="${index}" type="button">除外</button>
      </div>
    `)
    .join("");
}

blocksList.addEventListener("input", (event) => {
  const index = event.target.dataset.index;
  if (index !== undefined) currentBlocks[Number(index)].text = event.target.value;
});

blocksList.addEventListener("click", (event) => {
  const index = event.target.dataset.remove;
  if (index === undefined) return;
  currentBlocks.splice(Number(index), 1);
  renderBlocks();
});

// ===== フォーム =====
function resetForm() {
  ruleForm.reset();
  japaneseTextInput.value = "";
  pdfUploadInput.value = "";
  editingId = "";
  currentFile = null;
  currentOfficeName = "";
  currentPages = null;
  currentBlocks = [];
  setMode("layout");
  renderBlocks();
  renderLanguageOptions();
  formTitle.textContent = "会社ルール翻訳フォーム";
  submitBtn.textContent = "翻訳する(保存前に確認できます)";
}

function populateForm(rule) {
  resetForm();
  titleInput.value = rule.title;
  japaneseTextInput.value = rule.sourceText;
  editingId = rule.id;
  currentBlocks = (rule.blocks || []).map((block) => ({ ...block }));
  setMode(rule.mode || "text");
  renderBlocks();
  const existing = new Set(Object.keys(rule.translations).filter((key) => key !== "ja"));
  renderLanguageOptions(existing.size ? existing : DEFAULT_LANGUAGES);
  formTitle.textContent = `編集中: ${rule.title}`;
  submitBtn.textContent = "翻訳する(保存前に確認できます)";
  showStatus("");
  titleInput.focus();
}

// ===== 手順の表示(1 内容 → 2 言語 → 3 翻訳・確認 → 4 保存) =====
function setStep(step) {
  document.querySelectorAll("#rule-steps [data-step]").forEach((item) => {
    const n = Number(item.dataset.step);
    // 1と2は同じ入力画面なので、入力中は両方を「今ここ」にする
    const current = n === step || (step === 2 && n === 1);
    item.classList.toggle("current", current);
    item.classList.toggle("done", n < step && !current);
    if (current) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  });
}

function setBusy(busy) {
  isBusy = busy;
  submitBtn.disabled = busy;
  pdfUploadInput.disabled = busy;
}

// ===== 一覧・プレビュー =====
function renderStats() {
  if (!statRules || !statLangs) return; // 見出しを外したため表示しない
  statRules.textContent = rules.length;
  const langs = new Set(rules.flatMap((rule) => Object.keys(rule.translations).filter((key) => key !== "ja")));
  statLangs.textContent = langs.size;
}

function renderList() {
  countBadge.textContent = `${rules.length}件`;
  if (!rules.length) {
    ruleList.innerHTML = '<p class="empty-state">まだ会社ルールは登録されていません。</p>';
    return;
  }

  const query = ruleSearch.value.trim().toLocaleLowerCase("ja");
  const filtered = rules.filter((rule) => !query || `${rule.title} ${rule.sourceText}`.toLocaleLowerCase("ja").includes(query));
  if (!filtered.length) {
    ruleList.innerHTML = '<p class="empty-state">該当するルールはありません。</p>';
    return;
  }

  ruleList.innerHTML = filtered
    .map((rule) => {
      const isSelected = rule.id === selectedId;
      const flat = rule.sourceText.replace(/\s+/g, " ");
      const preview = `${flat.slice(0, 54)}${flat.length > 54 ? "…" : ""}`;
      const langCount = Object.keys(rule.translations).filter((key) => key !== "ja").length;
      const updated = formatDate(rule.updatedAt);
      return `
        <article class="manual-card ${isSelected ? "active" : ""}">
          <h4>${escapeHtml(rule.title)}</h4>
          <p>${escapeHtml(preview)}</p>
          <div class="meta-row">
            <span>翻訳PDF ${langCount}言語</span>
            ${rule.pendingLangs?.length ? `<span class="pending-tag">未翻訳: ${escapeHtml(rule.pendingLangs.map((lang) => LANGS[lang]?.name || lang).join("、"))}</span>` : ""}
            <span>${rule.mode === "layout" ? "レイアウト維持" : "テキストのみ"}</span>
            <span>${escapeHtml(rule.pdfName || "アプリで作成")}</span>
            ${updated ? `<span>更新: ${updated}</span>` : ""}
          </div>
          ${authorLine("rule", rule.id)}
          <div class="card-actions">
            <button class="small-btn" data-action="select" data-id="${rule.id}" type="button">閲覧</button>
            <button class="small-btn" data-action="edit" data-id="${rule.id}" type="button">編集</button>
            ${langCount ? `<button class="small-btn" data-action="edit-translations" data-id="${rule.id}" type="button">訳を修正</button>` : ""}
            ${rule.pendingLangs?.length ? `<button class="small-btn" data-action="retry" data-id="${rule.id}" type="button">翻訳をやり直す</button>` : ""}
            <button class="small-btn danger" data-action="delete" data-id="${rule.id}" type="button">削除</button>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderViewer() {
  const rule = getRuleById(selectedId);
  if (!rule) {
    openUserView.href = "user.html";
    viewerCard.innerHTML = '<p class="empty-state">左の一覧からルールを選択してください。</p>';
    return;
  }

  openUserView.href = userUrlFor(rule.id);
  if (!rule.translations[selectedLang]) selectedLang = "ja";
  const availableLangs = Object.keys(rule.translations).filter((code) => LANGS[code]);

  viewerCard.innerHTML = `
    <div class="viewer-header">
      <div>
        <h3>${escapeHtml(rule.title)}</h3>
        <p>${escapeHtml(rule.pdfName || "翻訳済みルール")}</p>
      </div>
      <span class="badge">${availableLangs.length - 1}言語</span>
    </div>
    <div class="language-switcher">
      ${availableLangs
        .map((key) => `<button class="small-btn ${selectedLang === key ? "active" : ""}" data-lang="${key}" type="button">${escapeHtml(key === "ja" ? "日本語(原本)" : LANGS[key].label)}</button>`)
        .join("")}
    </div>
    <div id="admin-pdf" class="pdf-viewer"></div>
    <div class="qr-card">
      <div>
        <h4>閲覧QRコード</h4>
        <p>現場に掲示すると、利用者がスマートフォンでこのルールの翻訳PDFを開けます。</p>
      </div>
      <img src="${qrImageUrl(rule.id)}" alt="${escapeHtml(rule.title)}のQRコード" />
    </div>
    <div id="flyer-card" class="flyer-card"></div>
  `;
  window.renderFlyerCard?.(rule);

  viewerCard.querySelectorAll("[data-lang]").forEach((button) => {
    button.addEventListener("click", () => {
      selectedLang = button.getAttribute("data-lang");
      renderViewer();
    });
  });

  const container = document.getElementById("admin-pdf");
  getRulePdf(rule, selectedLang)
    .then((blob) => (blob ? renderPdfInto(container, blob) : (container.innerHTML = '<p class="empty-state">PDFがありません。</p>')))
    .catch((error) => { container.innerHTML = `<p class="notice">PDFを表示できませんでした: ${escapeHtml(error.message)}</p>`; });
}

async function downloadSelectedPdf() {
  const rule = getRuleById(selectedId);
  if (!rule) return;
  try {
    const blob = await getRulePdf(rule, selectedLang);
    if (blob) downloadBlob(blob, pdfFileName(rule, selectedLang));
  } catch (error) {
    showStatus(`PDFを出力できませんでした: ${error.message}`, true);
  }
}

// ===== 翻訳・PDF作成(保存と再翻訳で共通) =====
let lastEngines = {}; // 言語ごとに使った翻訳方法

function engineSummary() {
  const entries = Object.entries(lastEngines);
  if (!entries.length) return "";
  return ` 翻訳方法: ${entries.map(([lang, engines]) => `${LANGS[lang]?.name || lang}=${engines.join("+")}`).join("、")}`;
}

async function translatePayload(rule, langs) {
  const failed = [];
  lastEngines = {};
  for (const [index, lang] of langs.entries()) {
    showStatus(`翻訳中です… (${index + 1}/${langs.length}: ${LANGS[lang].name})`);
    translationEnginesUsed.clear();
    try {
      if (rule.blocks.length) {
        const texts = await translateBlocks(rule.blocks, lang);
        rule.blockTranslations[lang] = texts;
        rule.translations[lang] = texts.join("\n");
      } else {
        // 1行ずつ翻訳する(チラシで日本語と訳を1行ずつ並べるため)
        const lines = [];
        for (const line of rule.sourceText.split(/\n+/).map((text) => text.trim()).filter(Boolean)) {
          lines.push((await translateText(line, lang)).replace(/\s*\n+\s*/g, " "));
        }
        rule.translations[lang] = lines.join("\n");
      }
      rule.titleTranslations = rule.titleTranslations || {};
      rule.titleTranslations[lang] = (await translateText(rule.title, lang)).replace(/\s*\n+\s*/g, " ");
      lastEngines[lang] = [...translationEnginesUsed];
    } catch {
      failed.push(lang);
    }
  }
  return failed;
}

async function buildTranslatedPdfs(rule, pages, langs) {
  for (const [index, lang] of langs.entries()) {
    showStatus(`翻訳PDFを作成中です… (${index + 1}/${langs.length}: ${LANGS[lang].name})`);
    const blob = rule.mode === "layout"
      ? await createOverlayPdf(pages.map((page) => page.canvas), rule.blocks, rule.blockTranslations[lang], lang)
      : await createTextPdf({ title: rule.title, text: rule.translations[lang], lang });
    await savePdf(rule.id, lang, blob);
  }
}

function pendingMessage(langs) {
  const names = langs.slice(0, 10).map((lang) => LANGS[lang]?.name || lang).join("、");
  return `翻訳できなかった言語(${langs.length}件): ${names}${langs.length > 10 ? " ほか" : ""}。日本語の原本と翻訳できた言語は保存済みです。一覧の「翻訳をやり直す」で、あとから翻訳できます。`;
}

async function retryTranslation(rule) {
  if (isBusy) return;
  const langs = [...(rule.pendingLangs || [])];
  const chromeReady = prepareChromeTranslators(langs);
  setBusy(true);
  try {
    await chromeReady;
    const updated = JSON.parse(JSON.stringify(rule));
    const failed = await translatePayload(updated, langs);
    const done = langs.filter((lang) => !failed.includes(lang));
    if (!done.length) {
      showStatus(`今回も翻訳できませんでした。${pendingMessage(failed)}`, true);
      return;
    }
    let pages = null;
    if (updated.mode === "layout") {
      const source = await loadPdf(rule.id, "src", rule.updatedAt);
      if (!source) throw new Error("元のファイルが見つかりません。");
      pages = await renderSourcePages(source);
    }
    await buildTranslatedPdfs(updated, pages, done);
    updated.pendingLangs = failed;
    updated.updatedAt = new Date().toISOString();
    showStatus("保存しています…");
    await saveRule(updated);
    rules = rules.map((item) => (item.id === updated.id ? updated : item));
    selectedId = updated.id;
    selectedLang = done[0];
    render();
    showStatus(failed.length ? `${done.length}言語を翻訳しました。${pendingMessage(failed)}` : `${done.length}言語を翻訳して保存しました。`, failed.length > 0);
  } catch (error) {
    showStatus(`再翻訳に失敗しました: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

// ===== 保存(1. 翻訳 → 2. 確認・修正 → 3. PDF作成・保存) =====
const reviewPanel = document.getElementById("review-panel");
const reviewTabs = document.getElementById("review-tabs");
const reviewList = document.getElementById("review-list");
const reviewNote = document.getElementById("review-note");
const reviewTitle = document.getElementById("review-title");
let reviewState = null;
let reviewLang = "";

ruleForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (isBusy) return;

  const title = titleInput.value.trim();
  const selectedLanguages = checkedLanguages();
  const chromeReady = prepareChromeTranslators(selectedLanguages);

  if (!editingId && !currentFile && !japaneseTextInput.value.trim()) {
    showStatus("日本語のファイルをアップロードするか、「日本語本文」にルールの文章を入力してください。", true);
    return;
  }

  const blocks = currentBlocks
    .map((block) => ({ ...block, text: block.text.trim() }))
    .filter((block) => block.text);
  const sourceText = blocks.length ? blocks.map((block) => block.text).join("\n") : japaneseTextInput.value.trim();
  if (!title || !sourceText) {
    showStatus("ルール名と日本語の本文を確認してください。", true);
    return;
  }

  if (selectedLanguages.length > MANY_LANGUAGES && !window.confirm(
    `${selectedLanguages.length}言語に翻訳します。時間がかかります。続けますか？`,
  )) return;

  const wasEditing = Boolean(editingId);
  const previous = wasEditing ? getRuleById(editingId) : null;
  const ruleId = editingId || createId();

  setStep(3);
  setBusy(true);
  try {
    // 元ファイルのページ画像(編集時に新しいファイルがなければ保存済みの元ファイルを使う)
    let pages = currentPages;
    if (!pages && blocks.length) {
      const source = await loadPdf(ruleId, "src", previous?.updatedAt).catch(() => null);
      if (source) pages = await renderSourcePages(source);
    }
    const mode = blocks.length && pages ? selectedMode() : "text";

    const payload = {
      id: ruleId,
      title,
      mode,
      sourceText,
      blocks: blocks.map(({ page, x0, y0, x1, y1, lineHeight, text }) => ({ page, x0, y0, x1, y1, lineHeight, text })),
      translations: { ja: sourceText },
      blockTranslations: {},
      titleTranslations: {},
      pendingLangs: [],
      pdfName: currentFile ? currentFile.name : currentOfficeName ? "" : previous?.pdfName || "",
      createdAt: previous?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    showStatus("翻訳の準備をしています…");
    await chromeReady;
    const failedLangs = await translatePayload(payload, selectedLanguages);
    payload.pendingLangs = failedLangs;

    openReview({ payload, pages, file: currentFile, wasEditing, fromForm: true, failedLangs });
    showStatus(`翻訳が終わりました。訳を確認・修正してから「この内容でPDFを作成して保存」を押してください。${engineSummary()}`);
  } catch (error) {
    setStep(2);
    showStatus(`翻訳に失敗しました: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
});

// ===== 翻訳の確認・修正 =====
function reviewLangs() {
  return Object.keys(reviewState.payload.translations).filter((lang) => lang !== "ja");
}

function openReview(state) {
  reviewState = state;
  setStep(3);
  reviewLang = reviewLangs()[0] || "";
  reviewTitle.textContent = `翻訳の確認・修正: ${state.payload.title}`;
  ruleForm.hidden = true;
  reviewPanel.hidden = false;
  renderReview();
  reviewPanel.scrollIntoView({ behavior: "smooth", block: "start" });
}

function closeReview() {
  reviewState = null;
  setStep(2);
  reviewPanel.hidden = true;
  ruleForm.hidden = false;
}

function renderReview() {
  const { payload, failedLangs } = reviewState;
  const langs = reviewLangs();
  const notes = [];
  if (!langs.length) notes.push("翻訳できた言語がありません。日本語の原本だけを保存します。");
  if (failedLangs.length) notes.push(`翻訳できなかった言語(あとで「翻訳をやり直す」で翻訳できます): ${failedLangs.map((lang) => LANGS[lang]?.name || lang).join("、")}`);
  reviewNote.textContent = notes.join(" ");
  reviewNote.hidden = !notes.length;

  reviewTabs.innerHTML = langs
    .map((lang) => `<button class="chip ${lang === reviewLang ? "active" : ""}" data-review-lang="${lang}" type="button">${escapeHtml(LANGS[lang]?.name || lang)}</button>`)
    .join("");

  if (!reviewLang) {
    reviewList.innerHTML = "";
    return;
  }
  const dirAttr = RTL_LANGS.has(reviewLang) ? 'dir="rtl"' : "";
  const blockTexts = payload.blockTranslations?.[reviewLang];
  const rows = payload.blocks.length && blockTexts
    ? payload.blocks.map((block, index) => ({ ja: block.text, text: blockTexts[index] || "", index }))
    : [{ ja: payload.sourceText, text: payload.translations[reviewLang] || "", index: -1 }];

  const titleTr = payload.titleTranslations?.[reviewLang];
  const titleRow = titleTr === undefined ? "" : `
      <div class="review-row">
        <div class="review-ja"><span class="review-num">題</span>${escapeHtml(payload.title)}</div>
        <input type="text" data-index="title" lang="${reviewLang}" ${dirAttr} value="${escapeHtml(titleTr)}" />
      </div>`;
  reviewList.innerHTML = titleRow + rows
    .map((row, position) => `
      <div class="review-row">
        <div class="review-ja"><span class="review-num">${position + 1}</span>${escapeHtml(row.ja)}</div>
        <textarea data-index="${row.index}" lang="${reviewLang}" ${dirAttr} rows="${Math.min(8, Math.max(2, Math.ceil(row.text.length / 40)))}">${escapeHtml(row.text)}</textarea>
      </div>`)
    .join("");
}

reviewTabs.addEventListener("click", (event) => {
  const lang = event.target.closest("[data-review-lang]")?.dataset.reviewLang;
  if (!lang) return;
  reviewLang = lang;
  renderReview();
});

reviewList.addEventListener("input", (event) => {
  if (event.target.dataset.index === "title" && reviewState) {
    reviewState.payload.titleTranslations[reviewLang] = event.target.value;
    return;
  }
  const index = Number(event.target.dataset.index);
  if (Number.isNaN(index) || !reviewState) return;
  const { payload } = reviewState;
  if (index >= 0) payload.blockTranslations[reviewLang][index] = event.target.value;
  else payload.translations[reviewLang] = event.target.value;
});

document.getElementById("review-cancel").addEventListener("click", () => {
  const fromForm = reviewState?.fromForm;
  closeReview();
  showStatus(fromForm ? "保存を取り消しました。内容を変えて、もう一度「翻訳して保存」を押せます。" : "訳の修正を取り消しました。");
});

document.getElementById("review-save").addEventListener("click", finishSave);

async function finishSave() {
  if (isBusy || !reviewState) return;
  const { payload, file, wasEditing, fromForm, failedLangs } = reviewState;
  let { pages } = reviewState;
  setStep(4);
  setBusy(true);
  try {
    Object.entries(payload.blockTranslations || {}).forEach(([lang, texts]) => {
      payload.translations[lang] = texts.join("\n");
    });
    const previousVersion = getRuleById(payload.id)?.updatedAt;
    payload.updatedAt = new Date().toISOString();

    if (!pages && payload.mode === "layout") {
      showStatus("元のファイルを読み込んでいます…");
      const source = await loadPdf(payload.id, "src", previousVersion);
      if (!source) throw new Error("元のファイルが見つかりません。");
      pages = await renderSourcePages(source);
    }

    await deleteRulePdfs(payload.id, file ? [] : ["src", "ja"]);
    if (file) {
      await savePdf(payload.id, "src", file);
      const isPdf = file.type === "application/pdf";
      const original = isPdf ? file : await createOverlayPdf(pages.map((page) => page.canvas), [], null, "ja");
      await savePdf(payload.id, "ja", original);
    }
    // ファイルなしで作成したルール: 入力した文章から日本語のPDFも作成する
    if (!file && !payload.pdfName) {
      showStatus("日本語のPDFを作成しています…");
      await savePdf(payload.id, "ja", await createTextPdf({ title: payload.title, text: payload.sourceText, lang: "ja" }));
    }
    const pdfLangs = Object.keys(payload.translations).filter((lang) => lang !== "ja");
    await buildTranslatedPdfs(payload, pages, pdfLangs);

    showStatus("保存しています…");
    await saveRule(payload);
    if (wasEditing) {
      rules = rules.map((rule) => (rule.id === payload.id ? payload : rule));
    } else {
      rules.unshift(payload);
    }
    selectedId = payload.id;
    selectedLang = pdfLangs.includes(reviewLang) ? reviewLang : pdfLangs[0] || "ja";
    closeReview();
    if (fromForm) resetForm();
    render();

    const doneMessage = wasEditing ? "ルールと翻訳PDFを更新しました。" : "翻訳PDFを作成して保存しました。";
    showStatus(failedLangs.length ? `${doneMessage} ${pendingMessage(failedLangs)}` : doneMessage, failedLangs.length > 0);
  } catch (error) {
    setStep(3);
    showStatus(`保存に失敗しました: ${error.message}`, true);
  } finally {
    setBusy(false);
  }
}

ruleList.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;

  const id = button.getAttribute("data-id");
  const action = button.getAttribute("data-action");
  const rule = getRuleById(id);

  if (action === "select") {
    selectedId = id;
    render();
  }

  if (action === "edit" && rule) {
    selectedId = id;
    populateForm(rule);
    render();
  }

  if (action === "edit-translations" && rule) {
    if (isBusy) return;
    const payload = JSON.parse(JSON.stringify(rule));
    payload.blockTranslations = payload.blockTranslations || {};
    payload.titleTranslations = payload.titleTranslations || {};
    payload.pendingLangs = payload.pendingLangs || [];
    openReview({ payload, pages: null, file: null, wasEditing: true, fromForm: false, failedLangs: [] });
    showStatus("訳を直して「この内容でPDFを作成して保存」を押してください。");
  }

  if (action === "retry" && rule) {
    retryTranslation(rule);
  }

  if (action === "delete" && rule) {
    if (!window.confirm(`「${rule.title}」とその翻訳PDFを削除しますか？この操作は元に戻せません。`)) return;
    try {
      await deleteRule(id);
      await deleteRulePdfs(id).catch(() => {});
    } catch (error) {
      showStatus(error.message, true);
      return;
    }
    rules = rules.filter((item) => item.id !== id);
    if (selectedId === id) selectedId = rules[0]?.id || "";
    if (editingId === id) resetForm();
    render();
    showStatus("ルールを削除しました。");
  }
});

resetFormBtn.addEventListener("click", () => {
  resetForm();
  showStatus("");
});
exportSelectedBtn.addEventListener("click", downloadSelectedPdf);
pdfUploadInput.addEventListener("change", (event) => handleFileSelected(event.target.files[0]));
languageSearch.addEventListener("input", applyLanguageFilter);
languageOptions.addEventListener("change", updateSelectedCount);
document.getElementById("select-all-langs").addEventListener("click", () => setLanguagesChecked(true));
document.getElementById("select-visible-langs").addEventListener("click", () => setLanguagesChecked(true, true));
document.getElementById("clear-langs").addEventListener("click", () => setLanguagesChecked(false));
ruleSearch.addEventListener("input", renderList);


function render() {
  renderStats();
  renderList();
  renderViewer();
}

// ===== 管理者ログイン =====
const loginPanel = document.getElementById("login-panel");
const loginForm = document.getElementById("login-form");
const loginMessage = document.getElementById("login-message");
const signupBtn = document.getElementById("signup-btn");
const logoutBtn = document.getElementById("logout-btn");
const adminMain = document.getElementById("admin-main");
const adminUser = document.getElementById("admin-user");

function showLogin(message = "", isError = false) {
  adminMain.hidden = true;
  loginPanel.hidden = false;
  logoutBtn.hidden = true;
  adminUser.textContent = "";
  loginMessage.textContent = message;
  loginMessage.classList.toggle("error", isError);
}

// ログインを必須に戻すときは true にする(Supabase側のアクセス設定も管理者のみに戻すこと)
const REQUIRE_LOGIN = true;

async function startAdmin() {
  if (!REQUIRE_LOGIN) {
    loginPanel.hidden = true;
    adminMain.hidden = false;
    logoutBtn.hidden = true;
    try {
      await loadRules();
    } catch (error) {
      showStatus(error.message, true);
    }
    resetForm();
    render();
    window.onAdminReady?.();
    return;
  }
  const { data } = await db.auth.getSession();
  const session = data.session;
  if (!session) {
    showLogin();
    return;
  }
  logoutBtn.hidden = false;
  if (!(await checkIsAdmin())) {
    showLogin(`${session.user.email} には管理者権限がありません。システム担当者に管理者登録を依頼してください。`, true);
    logoutBtn.hidden = false;
    return;
  }
  loginPanel.hidden = true;
  adminMain.hidden = false;
  adminUser.textContent = session.user.email;
  try {
    await loadRules();
  } catch (error) {
    showStatus(error.message, true);
  }
  resetForm();
  render();
  window.onAdminReady?.();
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;
  loginMessage.textContent = "ログインしています…";
  loginMessage.classList.remove("error");
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) {
    showLogin(authErrorMessage(error), true);
    return;
  }
  await startAdmin();
});

signupBtn.addEventListener("click", async () => {
  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;
  if (!email || !password) {
    showLogin("メールアドレスとパスワード(6文字以上)を入力してから「新規登録」を押してください。", true);
    return;
  }
  const { data, error } = await db.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: window.location.href.split("#")[0] },
  });
  if (error) {
    showLogin(authErrorMessage(error), true);
    return;
  }
  // 登録済みのメールアドレスの場合、Supabase はエラーを返さず identities が空になる
  if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    showLogin("このメールアドレスはすでに登録されています。パスワードがわからない場合は「パスワードを忘れた」を押してください。", true);
    return;
  }
  showLogin("確認メールを送信しました。メールのリンクを開いてから、ここでログインしてください。");
});

// ===== パスワードを忘れた場合 =====
const resetPanel = document.getElementById("reset-panel");
const passwordResetForm = document.getElementById("reset-form");
const resetMessage = document.getElementById("reset-message");

document.getElementById("forgot-btn").addEventListener("click", async () => {
  const email = document.getElementById("login-email").value.trim();
  if (!email) {
    showLogin("メールアドレスを入力してから「パスワードを忘れた」を押してください。", true);
    return;
  }
  loginMessage.textContent = "送信しています…";
  loginMessage.classList.remove("error");
  const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: window.location.href.split("#")[0] });
  if (error) {
    showLogin(authErrorMessage(error), true);
    return;
  }
  showLogin(`${email} にパスワード再設定のメールを送りました(登録されている場合)。メールのリンクを開くと、新しいパスワードを設定できます。`);
});

function showResetPanel() {
  loginPanel.hidden = true;
  adminMain.hidden = true;
  resetPanel.hidden = false;
  document.getElementById("reset-password").focus();
}

// メールのリンクから戻ってきたとき
db.auth.onAuthStateChange((event) => {
  if (event === "PASSWORD_RECOVERY") showResetPanel();
});

passwordResetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = document.getElementById("reset-password").value;
  if (password !== document.getElementById("reset-password2").value) {
    resetMessage.textContent = "2つのパスワードが一致しません。";
    resetMessage.classList.add("error");
    return;
  }
  resetMessage.textContent = "変更しています…";
  resetMessage.classList.remove("error");
  const { error } = await db.auth.updateUser({ password });
  if (error) {
    resetMessage.textContent = authErrorMessage(error);
    resetMessage.classList.add("error");
    return;
  }
  passwordResetForm.reset();
  resetPanel.hidden = true;
  history.replaceState(null, "", window.location.pathname);
  await startAdmin();
  showStatus("パスワードを変更しました。");
});

logoutBtn.addEventListener("click", async () => {
  await db.auth.signOut();
  rules = [];
  showLogin("ログアウトしました。");
});

window.addEventListener("DOMContentLoaded", () => {
  enableLocalAi((message) => showStatus(message));
  renderEngineNote();
  setStep(2);
  startAdmin();
});
