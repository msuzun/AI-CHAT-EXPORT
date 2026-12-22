import { PlatformManager } from '../platforms/platformManager.js';

const DEFAULT_SETTINGS = ExportSettings.defaults;

const I18N = {
  tr: {
    unsupportedHint: 'Lütfen bir ChatGPT sohbeti açın.',
    scopeLabel: 'Kapsam:',
    exportTab: 'Dışa Aktar',
    clipboardTab: 'Panoya Kopyala',
    exportFormatLabel: 'Kaydetme biçimi:',
    interactiveFormat: 'Etkileşimli HTML (.html)',
    interactiveHint: 'Slaytlar, görevler ve desteklenen Canvas uygulamaları tek dosyaya kaydedilir. Kaynak kodu için Canvas editörünü açık tutun.',
    clipboardFormatLabel: 'Panoya kopyalama biçimi:',
    messageFilterLabel: 'Mesaj filtresi:',
    labelLanguageLabel: 'Etiket dili:',
    dateStampLabel: 'Tarih damgası:',
    dateRangeLabel: 'Zaman aralığı:',
    syntaxHighlightLabel: 'Kod renklendirme (PDF/HTML)',
    exportBtn: 'Aktar',
    copyBtn: 'Panoya Kopyala',
    confirmText: (site) => `${site} için aktarım kapsamını seçin.`,
    settingsBtn: 'Ayarlar',
    exporting: 'Dışa aktarma sürüyor…',
    progress: {
      waiting: 'Sohbet mesajları bekleniyor…',
      reading: 'Mesajlar okunuyor…',
      down: 'Son mesajlara gidiliyor…',
      up: 'Önceki mesajlar kontrol ediliyor…',
      finishing: 'Önizleme hazırlanıyor…',
    },
    messageCount: (count) => `${count} mesaj alındı.`,
    previewHint: 'Aktarım tamamlandığında önizleme penceresi açılacak.',
    previewOpened: 'Önizleme penceresi açıldı.',
    exportFailed: 'Dışa aktarma başarısız oldu. Sayfayı yenileyip tekrar deneyin.',
    copied: 'Panoya kopyalandı.',
    clipboardHint: 'Kopyalama bitene kadar bu pencereyi açık tutun.',
  },
  en: {
    unsupportedHint: 'Please open a ChatGPT conversation.',
    scopeLabel: 'Scope:',
    exportTab: 'Export',
    clipboardTab: 'Copy to Clipboard',
    exportFormatLabel: 'Save format:',
    interactiveFormat: 'Interactive HTML (.html)',
    interactiveHint: 'Save slides, tasks and supported Canvas apps in one offline file. Keep the Canvas editor open to include its source.',
    clipboardFormatLabel: 'Clipboard format:',
    messageFilterLabel: 'Message filter:',
    labelLanguageLabel: 'Label language:',
    dateStampLabel: 'Date stamp:',
    dateRangeLabel: 'Date range:',
    syntaxHighlightLabel: 'Syntax highlighting (PDF/HTML)',
    exportBtn: 'Export',
    copyBtn: 'Copy',
    confirmText: (site) => `Choose export scope for ${site}.`,
    settingsBtn: 'Settings',
    exporting: 'Export in progress…',
    progress: {
      waiting: 'Waiting for conversation messages…',
      reading: 'Reading messages…',
      down: 'Finding the latest messages…',
      up: 'Checking earlier messages…',
      finishing: 'Preparing the preview…',
    },
    messageCount: (count) => `${count} ${count === 1 ? 'message' : 'messages'} collected.`,
    previewHint: 'The preview will open when the export is ready.',
    previewOpened: 'The preview window opened.',
    exportFailed: 'Export failed. Refresh the page and try again.',
    copied: 'Copied to clipboard.',
    clipboardHint: 'Keep this window open until copying finishes.',
  },
};

const states = {
  detecting: document.getElementById('detecting'),
  unsupported: document.getElementById('unsupported'),
  confirm: document.getElementById('confirm'),
  exporting: document.getElementById('exporting'),
  success: document.getElementById('success'),
  error: document.getElementById('error'),
};

let currentSettings = { ...DEFAULT_SETTINGS };

function showState(name) {
  Object.values(states).forEach((el) => el.classList.remove('visible'));
  if (states[name]) states[name].classList.add('visible');
}

function showError(msg) {
  states.error.querySelector('.message').textContent = msg;
  showState('error');
}

async function loadSettings() {
  try {
    currentSettings = await ExportSettings.load();
  } catch (_) {
    currentSettings = { ...DEFAULT_SETTINGS };
  }
}

function applyTheme(theme) {
  const resolved =
    theme === 'system'
      ? window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : theme;

  document.body.classList.toggle('theme-dark', resolved === 'dark');
}

function applyLanguage(language, siteName) {
  const dict = I18N[language] || I18N.tr;
  document.documentElement.lang = language === 'en' ? 'en' : 'tr';

  const map = [
    ['unsupportedHint', dict.unsupportedHint],
    ['scopeLabel', dict.scopeLabel],
    ['exportTabBtn', dict.exportTab],
    ['clipboardTabBtn', dict.clipboardTab],
    ['exportFormatLabel', dict.exportFormatLabel],
    ['interactiveFormat', dict.interactiveFormat],
    ['interactiveHint', dict.interactiveHint],
    ['clipboardFormatLabel', dict.clipboardFormatLabel],
    ['messageFilterLabel', dict.messageFilterLabel],
    ['labelLanguageLabel', dict.labelLanguageLabel],
    ['dateStampLabel', dict.dateStampLabel],
    ['dateRangeLabel', dict.dateRangeLabel],
    ['syntaxHighlightLabel', dict.syntaxHighlightLabel],
    ['exportBtn', dict.exportBtn],
    ['copyBtn', dict.copyBtn],
    ['openSettingsBtn', dict.settingsBtn],
  ];

  map.forEach(([id, text]) => {
    const el = document.getElementById(id);
    if (el && typeof text === 'string') {
      const target = id === 'syntaxHighlightLabel' ? el.querySelector('span') : el;
      if (target) target.textContent = text;
    }
  });

  const en = language === 'en';
  document.getElementById('independenceNotice').textContent = en
    ? 'Independent extension; not affiliated with or endorsed by OpenAI.'
    : 'Bağımsız uzantı; OpenAI ile bağlantılı değildir ve OpenAI tarafından desteklenmez.';
  const optionLabels = {
    scopeSelect: en ? ['Current conversation','Selected conversations','Loaded conversation links'] : ['Aktif sohbet','Seçili sohbetler','Yüklenmiş sohbet bağlantıları'],
    messageFilterSelect: en ? ['All messages','User only','Assistant only'] : ['Tüm mesajlar','Yalnızca kullanıcı','Yalnızca asistan'],
    labelLanguageSelect: ['Türkçe (Kullanıcı/Asistan)','English (User/Assistant)'],
    dateStampModeSelect: en ? ['None','Filename','Content','Both'] : ['Yok','Dosya adı','İçerik','Her ikisi'],
  };
  Object.entries(optionLabels).forEach(([id, labels]) => Array.from(document.getElementById(id)?.options || []).forEach((option, i) => { option.textContent = labels[i]; }));
  document.getElementById('openSettingsBtn').title = dict.settingsBtn;
  document.querySelector('#unsupported .message').textContent = en ? 'This page is not supported.' : 'Bu sayfa desteklenmiyor.';
  document.querySelector('#detecting p').textContent = en ? 'Checking the current tab…' : 'Aktif sekme kontrol ediliyor…';
  document.querySelector('#exporting .hint').textContent = dict.previewHint;
  document.getElementById('dateStartInput').setAttribute('aria-label', en ? 'Start date' : 'Başlangıç tarihi');
  document.getElementById('dateEndInput').setAttribute('aria-label', en ? 'End date' : 'Bitiş tarihi');

  if (siteName) {
    const confirmText = document.getElementById('confirmText');
    if (confirmText) confirmText.textContent = dict.confirmText(siteName);
  }
}

function setupTabs() {
  const exportTabBtn = document.getElementById('exportTabBtn');
  const clipboardTabBtn = document.getElementById('clipboardTabBtn');
  const exportPanel = document.getElementById('exportPanel');
  const clipboardPanel = document.getElementById('clipboardPanel');

  if (!exportTabBtn || !clipboardTabBtn || !exportPanel || !clipboardPanel) return;

  function activate(which) {
    const exportActive = which === 'export';
    exportTabBtn.classList.toggle('active', exportActive);
    clipboardTabBtn.classList.toggle('active', !exportActive);
    exportPanel.classList.toggle('visible', exportActive);
    clipboardPanel.classList.toggle('visible', !exportActive);
  }

  exportTabBtn.onclick = () => activate('export');
  clipboardTabBtn.onclick = () => activate('clipboard');
  activate('export');
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', 'true');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  if (!ok) throw new Error('Panoya kopyalama basarisiz oldu.');
}

function getCurrentExportOptions() {
  const messageFilterEl = document.getElementById('messageFilterSelect');
  const labelLanguageEl = document.getElementById('labelLanguageSelect');
  const dateStampEl = document.getElementById('dateStampModeSelect');
  const dateStartEl = document.getElementById('dateStartInput');
  const dateEndEl = document.getElementById('dateEndInput');
  const syntaxEl = document.getElementById('syntaxHighlightToggle');

  return {
    messageFilter: messageFilterEl?.value || currentSettings.defaultMessageFilter || 'all',
    labelLanguage: labelLanguageEl?.value || currentSettings.defaultLabelLanguage || 'tr',
    dateStampMode: dateStampEl?.value || currentSettings.defaultDateStampMode || 'none',
    dateRangeStart: dateStartEl?.value || '',
    dateRangeEnd: dateEndEl?.value || '',
    syntaxHighlight: syntaxEl ? syntaxEl.checked : currentSettings.defaultSyntaxHighlight !== false,
  };
}

/* ================================================================
   BATCH SELECT
   ================================================================ */

let batchConversationItems = [];

async function loadBatchList(tab, siteId) {
  const batchList = document.getElementById('batchList');
  const batchCount = document.getElementById('batchCount');
  const en = currentSettings.language === 'en';
  batchList.textContent = en ? 'Loading conversations…' : 'Sohbetler yükleniyor…';

  try {
    const response = await Ext.runtime.sendMessage({
      action: 'GET_CHAT_LINKS', tabId: tab.id, siteId, originalUrl: tab.url,
    });
    if (!response?.ok) throw new Error(response?.error || I18N[currentSettings.language].exportFailed);
    batchConversationItems = response.links.map(href => ({ href }));
  } catch (error) {
    batchConversationItems = [];
    batchList.textContent = error.message;
    return;
  }

  if (!batchConversationItems.length) {
    batchList.textContent = en ? 'No conversations found.' : 'Sohbet bulunamadı.';
    batchCount.textContent = '0';
    return;
  }

  batchList.replaceChildren();
  batchConversationItems.forEach(({ href }, index) => {
    const row = document.createElement('label');
    row.className = 'batch-item';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.dataset.batchIdx = index;
    check.checked = true;
    const title = document.createElement('span');
    title.className = 'batch-item-title';
    const slug = new URL(href).pathname.split('/').filter(Boolean).pop() || '';
    let label = (en ? 'Conversation ' : 'Sohbet ') + (index + 1);
    try { if (slug.length > 3) label = decodeURIComponent(slug).replace(/[-_]+/g, ' ').slice(0, 80); } catch (_) {}
    title.textContent = label;
    row.append(check, title);
    batchList.appendChild(row);
  });

  updateBatchCount();
}

function getSelectedBatchIndices() {
  const checks = document.querySelectorAll('#batchList input[type="checkbox"]');
  const indices = [];
  checks.forEach((cb) => {
    if (cb.checked) indices.push(parseInt(cb.dataset.batchIdx, 10));
  });
  return indices;
}

function updateBatchCount() {
  const batchCount = document.getElementById('batchCount');
  if (!batchCount) return;
  const selected = getSelectedBatchIndices().length;
  const total = batchConversationItems.length;
  batchCount.textContent = `${selected}/${total} secili`;
}

function setupBatchPanel() {
  const batchList = document.getElementById('batchList');
  const selectAllBtn = document.getElementById('batchSelectAllBtn');

  if (batchList) {
    batchList.addEventListener('change', updateBatchCount);
  }

  if (selectAllBtn) {
    selectAllBtn.onclick = () => {
      const checks = document.querySelectorAll('#batchList input[type="checkbox"]');
      const allChecked = Array.from(checks).every((cb) => cb.checked);
      checks.forEach((cb) => (cb.checked = !allChecked));
      selectAllBtn.textContent = allChecked ? 'Hepsini Sec' : 'Hepsini Kaldir';
      updateBatchCount();
    };
  }
}

async function init() {
  try {
    await loadSettings();
    const dict = I18N[currentSettings.language] || I18N.tr;
    applyTheme(currentSettings.theme);
    applyLanguage(currentSettings.language);
    setupTabs();

    const settingsBtn = document.getElementById('openSettingsBtn');
    if (settingsBtn) {
      settingsBtn.onclick = () => {
        Ext.runtime.openOptionsPage();
      };
    }

    const exportingText = document.getElementById('exportingText');
    function showProgress({ phase, count }) {
      const label = dict.progress[phase] || dict.exporting;
      const text = count > 0 ? `${label} ${dict.messageCount(count)}` : label;
      if (exportingText.textContent !== text) exportingText.textContent = text;
    }
    // A reopened popup did not initiate the request, so it cannot await its
    // reply. Only an active worker can report that the export is still running.
    let status = await Ext.runtime.sendMessage({ action: 'GET_EXPORT_STATUS' });
    if (status?.active) {
      showState('exporting');
      while (status?.active) {
        showProgress(status);
        await new Promise(resolve => setTimeout(resolve, 1000));
        status = await Ext.runtime.sendMessage({ action: 'GET_EXPORT_STATUS' });
      }
    }

    const [tab] = await Ext.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) {
      showState('unsupported');
      return;
    }

    const siteInfo = PlatformManager.getPlatform(tab.url);
    if (!siteInfo) {
      showState('unsupported');
      return;
    }

    applyLanguage(currentSettings.language, siteInfo.name);

    const formatSelect = document.getElementById('formatSelect');
    const clipboardFormatSelect = document.getElementById('clipboardFormatSelect');
    const messageFilterSelect = document.getElementById('messageFilterSelect');
    const labelLanguageSelect = document.getElementById('labelLanguageSelect');
    const dateStampModeSelect = document.getElementById('dateStampModeSelect');
    const syntaxHighlightToggle = document.getElementById('syntaxHighlightToggle');
    const exportBtn = document.getElementById('exportBtn');
    const copyBtn = document.getElementById('copyBtn');

    const required = {
      formatSelect,
      clipboardFormatSelect,
      exportBtn,
      copyBtn,
    };
    const missing = Object.entries(required)
      .filter(([, el]) => !el)
      .map(([key]) => key);
    if (missing.length) {
      throw new Error(`Popup UI eksik: ${missing.join(', ')}`);
    }
    if ([...formatSelect.options].some((o) => o.value === currentSettings.defaultFormat)) {
      formatSelect.value = currentSettings.defaultFormat;
    }
    const interactiveHint = document.getElementById('interactiveHint');
    function updateFormatHint() {
      interactiveHint.hidden = formatSelect.value !== 'html';
    }
    formatSelect.addEventListener('change', updateFormatHint);
    updateFormatHint();
    if ([...clipboardFormatSelect.options].some((o) => o.value === currentSettings.defaultClipboardFormat)) {
      clipboardFormatSelect.value = currentSettings.defaultClipboardFormat;
    }
    if (messageFilterSelect && [...messageFilterSelect.options].some((o) => o.value === currentSettings.defaultMessageFilter)) {
      messageFilterSelect.value = currentSettings.defaultMessageFilter;
    }
    if (labelLanguageSelect && [...labelLanguageSelect.options].some((o) => o.value === currentSettings.defaultLabelLanguage)) {
      labelLanguageSelect.value = currentSettings.defaultLabelLanguage;
    }
    if (dateStampModeSelect && [...dateStampModeSelect.options].some((o) => o.value === currentSettings.defaultDateStampMode)) {
      dateStampModeSelect.value = currentSettings.defaultDateStampMode;
    }
    if (syntaxHighlightToggle) {
      syntaxHighlightToggle.checked = currentSettings.defaultSyntaxHighlight !== false;
    }

    // Batch panel: show/hide based on scope
    const scopeSelect = document.getElementById('scopeSelect');
    const batchPanel = document.getElementById('batchPanel');
    setupBatchPanel();

    if (scopeSelect) {
      scopeSelect.addEventListener('change', async () => {
        const isSelected = scopeSelect.value === 'selected';
        if (batchPanel) batchPanel.classList.toggle('visible', isSelected);
        if (isSelected && batchConversationItems.length === 0) {
          await loadBatchList(tab, siteInfo.id);
        }
      });
    }

    showState('confirm');

    async function submit(target) {
      const clipboard = target === 'clipboard';
      const scope = scopeSelect.value;
      const format = clipboard ? clipboardFormatSelect.value : formatSelect.value;
      const selectedBatchItems = scope === 'selected'
        ? getSelectedBatchIndices().map(index => batchConversationItems[index]).filter(Boolean) : [];
      const exportOptions = getCurrentExportOptions();
      exportingText.textContent = dict.exporting;
      document.querySelector('#exporting .hint').textContent = clipboard ? dict.clipboardHint : dict.previewHint;
      showState('exporting');

      function onProgress(msg, sender) {
        if (msg?.action === 'HISTORY_PROGRESS' && sender.tab?.id === tab.id) showProgress(msg);
      }
      Ext.runtime.onMessage.addListener(onProgress);
      try {
        const response = await Ext.runtime.sendMessage({
          action: 'RUN_FULL_EXPORT', tabId: tab.id, siteInfo, format, scope, exportOptions, selectedBatchItems, target,
        });
        if (!response?.ok) throw new Error(response?.error || dict.exportFailed);
        let message = dict.previewOpened;
        if (clipboard) {
          const payload = response.payload;
          const serialize = payload.format === 'markdown' ? buildMarkdownText : buildPlainText;
          await copyTextToClipboard(serialize(mergeChatsForExport(payload), payload.appName, payload.exportOptions));
          message = [dict.copied, payload.infoText].filter(Boolean).join(' ');
        }
        states.success.querySelector('.message').textContent = message;
        showState('success');
        setTimeout(() => window.close(), 1500);
      } catch (error) {
        showError(error?.message || dict.exportFailed);
      } finally {
        Ext.runtime.onMessage.removeListener(onProgress);
      }
    }

    exportBtn.onclick = () => submit('local');
    copyBtn.onclick = () => submit('clipboard');
  } catch (err) {
    const msg = err?.message ? `Sayfa okunamadi: ${err.message}` : 'Sayfa okunamadi. Lutfen chat sayfasinda oldugunuzdan emin olun.';
    showError(msg);
  }
}

init();
