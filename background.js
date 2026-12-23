import './shared/browser-api.js';
import './shared/settings.js';
import { PlatformManager } from './platforms/platformManager.js';

const SUPPORTED_PATTERNS = PlatformManager.getAllPatterns();

const MENU_ROOT = 'ai_chat_export_root';
const MENU_TO_FORMAT = new Map(ExportSettings.choices.defaultFormat.map(format => ['ai_chat_export_' + format, format]));

const PREVIEW_KEY_PREFIX = 'preview_payload_';
const PREVIEW_TAB_PREFIX = 'preview_tab_';

// An export cannot outlive its service worker. A stored flag can outlive it
// and leave newly opened popups waiting for an operation that no longer exists.
let activeExport = null;

let menuUpdate = Promise.resolve();
function createContextMenus() {
  // Serialize installation, startup and rapid setting changes to avoid duplicate IDs.
  menuUpdate = menuUpdate.catch(() => {}).then(rebuildContextMenus);
  return menuUpdate;
}

async function rebuildContextMenus() {
  const { language } = await ExportSettings.load();
  const titles = language === 'en'
    ? { pdf: 'Export to PDF', markdown: 'Export to Markdown', word: 'Export to Word', html: 'Export to interactive HTML', txt: 'Export to plain text' }
    : { pdf: "PDF'e aktar", markdown: "Markdown'a aktar", word: "Word'e aktar", html: "Etkileşimli HTML'e aktar", txt: 'Düz metne aktar' };
  const create = (details) => new Promise((resolve, reject) => {
    Ext.contextMenus.create(details, () => {
      const error = Ext.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
  await Ext.contextMenus.removeAll();
  await create({
    id: MENU_ROOT,
    title: 'Chat Export for ChatGPT',
    contexts: ['page'],
    documentUrlPatterns: SUPPORTED_PATTERNS,
  });

  for (const [id, format] of MENU_TO_FORMAT) {
    await create({
      id,
      parentId: MENU_ROOT,
      title: titles[format],
      contexts: ['page'],
      documentUrlPatterns: SUPPORTED_PATTERNS,
    });
  }
}

// Manifest scripts normally run at document_idle. Only tabs that were open
// before installation or an extension reload need a one-time injection.
async function sendToChat(tabId, request) {
  try {
    const response = await Ext.tabs.sendMessage(tabId, request);
    if (response != null) return response;
  } catch (error) {
    if (!/receiving end does not exist|could not establish connection/i.test(error.message)) throw error;
  }
  await Ext.scripting.executeScript({
    target: { tabId }, files: Ext.runtime.getManifest().content_scripts[0].js,
  });
  return Ext.tabs.sendMessage(tabId, request);
}

function conversationUrl(url) {
  const parsed = new URL(url);
  parsed.search = '';
  parsed.hash = '';
  return parsed.href;
}

function assertConversation(url, expectedUrl) {
  if (!url || conversationUrl(url) !== expectedUrl) throw new Error('Sohbet değişti. Aktarım durduruldu.');
}

async function extractChat(tabId, siteId, includeApps, expectedUrl) {
  const response = await sendToChat(tabId, { action: 'EXTRACT_CHAT', siteId, includeApps, expectedUrl });
  if (response?.error) throw Object.assign(new Error(response.error), { code: response.code });
  const data = response?.data;
  if (!data?.messages?.length) throw new Error('Bu sayfada sohbet içeriği bulunamadı.');
  assertConversation(data.currentUrl, expectedUrl);
  return data;
}

async function navigateToChat(tabId, url) {
  await Ext.tabs.update(tabId, { url });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const tab = await Ext.tabs.get(tabId);
    if (tab.status === 'complete' && tab.url && conversationUrl(tab.url) === url) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Seçilen sohbet zamanında yüklenemedi.');
}

function uniqueChatLinks(siteId, urls) {
  return [...new Set(urls.filter(url => PlatformManager.isLikelyChatUrl(siteId, url)).map(conversationUrl))];
}

async function getChatLinks(tabId, siteId, originalUrl) {
  const response = await sendToChat(tabId, { action: 'EXTRACT_CHAT_LINKS', siteId });
  if (response?.error) throw new Error(response.error);
  return uniqueChatLinks(siteId, [originalUrl, ...(response?.links || [])]);
}

function parseDateBoundary(value, isEnd) {
  if (!value) return null;
  const d = new Date(value + (isEnd ? 'T23:59:59.999' : 'T00:00:00.000'));
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseMessageTimestamp(msg) {
  if (!msg?.timestamp) return null;
  const d = new Date(msg.timestamp);
  return Number.isNaN(d.getTime()) ? null : d;
}

function filterDataByDateRange(data, rangeStart, rangeEnd) {
  if (!rangeStart && !rangeEnd) return { ...data };
  const start = parseDateBoundary(rangeStart, false);
  const end = parseDateBoundary(rangeEnd, true);
  if (!start && !end) return { ...data };
  const allMessages = Array.isArray(data?.messages) ? data.messages : [];
  const hasTimestamp = allMessages.some((m) => m.role !== 'meta' && !!parseMessageTimestamp(m));
  if (!hasTimestamp) return { ...data, _dateRangeSkipped: true };
  const filtered = allMessages.filter((m) => {
    if (m.role === 'meta') return true;
    const ts = parseMessageTimestamp(m);
    if (!ts) return true;
    if (start && ts < start) return false;
    if (end && ts > end) return false;
    return true;
  });
  const nonMeta = filtered.filter((m) => m.role !== 'meta').length;
  if (!nonMeta) throw new Error('Seçilen tarih aralığında mesaj bulunamadı.');
  return { ...data, messages: filtered };
}

async function collectChats(tabId, siteId, scope, selectedBatchItems, includeApps) {
  const { url: originalUrl } = await Ext.tabs.get(tabId);
  if (!originalUrl || PlatformManager.getPlatform(originalUrl)?.id !== siteId) throw new Error('ChatGPT sekmesi bulunamadı.');
  if (scope === 'current') {
    // The same tab can host many conversations without a page reload.
    const expectedUrl = conversationUrl(originalUrl);
    const chat = await extractChat(tabId, siteId, includeApps, expectedUrl);
    const verifySource = async () => assertConversation((await Ext.tabs.get(tabId)).url, expectedUrl);
    return { chats: [chat], total: 1, verifySource };
  }

  const urls = scope === 'all'
    ? await getChatLinks(tabId, siteId, originalUrl)
    : uniqueChatLinks(siteId, selectedBatchItems.map(item => item.href));
  if (!urls.length) throw new Error(scope === 'selected' ? 'Hiçbir sohbet seçilmedi.' : 'Sohbet bağlantısı bulunamadı.');

  const chats = [];
  let firstError;
  let navigated = false;
  try {
    for (const url of urls) {
      try {
        if (navigated || conversationUrl(originalUrl) !== url) {
          navigated = true;
          await navigateToChat(tabId, url);
        }
        const data = await extractChat(tabId, siteId, includeApps, url);
        chats.push({ ...data, sourceUrl: url });
      } catch (error) {
        firstError ||= error;
      }
    }
  } finally {
    if (navigated && originalUrl) await Ext.tabs.update(tabId, { url: originalUrl }).catch(() => {});
  }
  if (!chats.length) throw firstError;
  return { chats, total: urls.length };
}

async function openExportPreview(payload, verifySource) {
  const token = `${Date.now()}_${crypto.randomUUID()}`;
  const key = PREVIEW_KEY_PREFIX + token;
  // Store large media only once. A small tab index lets cleanup avoid reading
  // every exported conversation whenever any browser tab closes.
  await Ext.storage.local.set({ [key]: { ...payload, _savedAt: Date.now() } });
  try {
    // Saving a large payload can take long enough for another navigation.
    await verifySource?.();
    const preview = await Ext.windows.create({
      url: Ext.runtime.getURL(`popup/preview.html?token=${encodeURIComponent(token)}`),
      type: 'popup', width: 1200, height: 860,
    });
    const previewTab = preview.tabs?.[0]?.id;
    if (previewTab != null) await Ext.storage.local.set({ [PREVIEW_TAB_PREFIX + previewTab]: token });
  } catch (error) {
    await Ext.storage.local.remove(key);
    throw error;
  }
}

function resolveOptions(settings, options = {}) {
  return {
    messageFilter: options.messageFilter ?? settings.defaultMessageFilter,
    labelLanguage: options.labelLanguage ?? settings.defaultLabelLanguage,
    dateStampMode: options.dateStampMode ?? settings.defaultDateStampMode,
    syntaxHighlight: options.syntaxHighlight ?? settings.defaultSyntaxHighlight,
    dateRangeStart: options.dateRangeStart || '',
    dateRangeEnd: options.dateRangeEnd || '',
    exportedAt: new Date().toISOString(),
  };
}

// Popup, context menu and clipboard share the lock, settings, collection,
// filters and error path. Only the destination differs after collection.
async function runExport(request) {
  const { tabId, siteInfo, selectedBatchItems = [], target = 'local' } = request;
  const scope = request.scope === 'active' ? 'current' : request.scope || 'current';
  const format = ExportSettings.normalizeFormat(request.format);
  const clipboard = target === 'clipboard';
  const formats = clipboard ? ExportSettings.choices.defaultClipboardFormat : ExportSettings.choices.defaultFormat;
  if (!tabId || !siteInfo?.id || !formats.includes(format) || !['current', 'all', 'selected'].includes(scope)) {
    return { ok: false, error: 'Geçersiz dışa aktarma isteği.' };
  }
  if (activeExport) return { ok: false, error: 'Devam eden dışa aktarma işleminin bitmesini bekleyin.' };
  activeExport = { tabId, phase: 'waiting', count: 0 };
  try {
    const settings = await ExportSettings.load();
    const exportOptions = resolveOptions(settings, request.exportOptions);
    const { chats, total, verifySource } = await collectChats(tabId, siteInfo.id, scope, selectedBatchItems, format === 'html');
    const previewChats = chats.map(chat =>
      filterDataByDateRange(chat, exportOptions.dateRangeStart, exportOptions.dateRangeEnd)
    );
    const notices = [];
    if (chats.length < total) notices.push(settings.language === 'en'
      ? `${chats.length} of ${total} conversations exported.`
      : `${total} sohbetten ${chats.length} tanesi aktarıldı.`);
    if (previewChats.some(chat => chat._dateRangeSkipped)) notices.push(settings.language === 'en'
      ? 'The date range was skipped for conversations without timestamps.'
      : 'Tarih bilgisi olmayan sohbetlerde tarih filtresi atlandı.');
    const payload = { format, appName: siteInfo.name, scope, previewChats, infoText: notices.join(' '), exportOptions };
    if (clipboard) {
      await verifySource?.();
      return { ok: true, payload };
    }
    await openExportPreview(payload, verifySource);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message || 'Dışa aktarma başarısız oldu.' };
  } finally {
    activeExport = null;
  }
}

Ext.runtime.onInstalled.addListener(() => {
  clearLegacyData().catch(console.error);
  createContextMenus().catch(console.error);
});

Ext.runtime.onStartup.addListener(() => {
  clearLegacyData().catch(console.error);
  createContextMenus().catch(console.error);
});

Ext.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'sync' && changes.language) {
    createContextMenus().catch(console.error);
  }
});

Ext.contextMenus.onClicked.addListener(async (info, tab) => {
  const format = MENU_TO_FORMAT.get(info.menuItemId);
  if (!format) return;
  if (!tab?.id || !tab?.url) return;

  const siteInfo = PlatformManager.getPlatform(tab.url);
  if (!siteInfo) return;

  const result = await runExport({ tabId: tab.id, siteInfo, format });
  // A context menu has no popup in which to display the shared error.
  if (!result.ok) {
    await Ext.scripting.executeScript({
      target: { tabId: tab.id },
      args: [result.error],
      func: (message) => {
        const notice = document.createElement('div');
        notice.setAttribute('role', 'alert');
        notice.textContent = message;
        notice.style.cssText = 'position:fixed;bottom:20px;right:20px;max-width:360px;padding:14px;border-radius:10px;background:#7f1d1d;color:white;z-index:2147483647;font:14px system-ui';
        document.body.append(notice);
        setTimeout(() => notice.remove(), 8000);
      },
    }).catch(() => console.warn('[Chat Export]', result.error));
  }
});

async function fetchMediaDataUrl(rawUrl) {
  const url = new URL(rawUrl);
  const allowed =
    url.protocol === 'https:' &&
    (url.hostname === 'chatgpt.com' ||
      url.hostname === 'openai.com' ||
      url.hostname.endsWith('.openai.com') ||
      url.hostname === 'oaiusercontent.com' ||
      url.hostname.endsWith('.oaiusercontent.com') ||
      url.hostname === 'oaistatic.com' ||
      url.hostname.endsWith('.oaistatic.com'));
  if (!allowed) throw new Error('Medya adresine erisim izni yok.');

  const response = await fetch(url.href, { credentials: 'include', signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`Medya indirilemedi (HTTP ${response.status}).`);
  const blob = await response.blob();
  if (!blob.type.startsWith('image/')) throw new Error('Medya bir gorsel degil.');
  if (blob.size > 15 * 1024 * 1024) throw new Error('Gorsel 15 MB sinirini asiyor.');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${blob.type};base64,${btoa(binary)}`;
}

Ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== Ext.runtime.id) return;
  const fromPage = sender.url && !sender.url.startsWith(Ext.runtime.getURL(''));
  if (fromPage && (!PlatformManager.getPlatform(sender.url) || !['HISTORY_PROGRESS', 'FETCH_MEDIA_DATA_URL'].includes(msg.action))) return;

  if (msg.action === 'GET_EXPORT_STATUS') {
    sendResponse({ active: !!activeExport, phase: activeExport?.phase, count: activeExport?.count });
    return;
  }
  if (msg.action === 'HISTORY_PROGRESS') {
    if (activeExport && sender.tab?.id === activeExport.tabId) {
      activeExport.phase = msg.phase;
      activeExport.count = msg.count;
    }
    sendResponse({ ok: true });
    return;
  }
  if (msg.action === 'FETCH_MEDIA_DATA_URL') {
    fetchMediaDataUrl(msg.url)
      .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Medya alinamadi.' }));
    return true;
  }

  if (msg.action === 'GET_CHAT_LINKS') {
    getChatLinks(msg.tabId, msg.siteId, msg.originalUrl)
      .then(links => sendResponse({ ok: true, links }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (msg.action === 'PREVIEW_GET_PAYLOAD') {
    const key = PREVIEW_KEY_PREFIX + msg.token;
    Ext.storage.local
      .get(key)
      .then((obj) => {
        const payload = obj?.[key];
        if (!payload || Date.now() - (payload._savedAt || Number(String(msg.token).split('_')[0])) > 3600000) {
          Ext.storage.local.remove(key).catch(() => {});
          sendResponse({ ok: false, error: 'Preview verisi bulunamadi.' });
          return;
        }
        sendResponse({ ok: true, payload });
      })
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Preview verisi okunamadi.' }));
    return true;
  }

  if (msg.action === 'PREVIEW_CLEAR_PAYLOAD') {
    const keys = [PREVIEW_KEY_PREFIX + msg.token];
    if (sender.tab?.id != null) keys.push(PREVIEW_TAB_PREFIX + sender.tab.id);
    Ext.storage.local
      .remove(keys)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Preview verisi silinemedi.' }));
    return true;
  }

  if (msg.action === 'RUN_FULL_EXPORT') {
    runExport(msg).then(sendResponse);
    return true;
  }
});

async function clearLegacyData() {
  const stored = await Ext.storage.local.get(null);
  const keys = Object.keys(stored).filter((key) => key.startsWith(PREVIEW_KEY_PREFIX) || key.startsWith(PREVIEW_TAB_PREFIX) || /^(notion|gdrive|onedrive)/.test(key) || key === 'exportInProgress');
  if (keys.length) await Ext.storage.local.remove(keys);
}
Ext.tabs.onRemoved.addListener(async (tabId) => {
  const index = PREVIEW_TAB_PREFIX + tabId;
  const token = (await Ext.storage.local.get(index))[index];
  if (token) await Ext.storage.local.remove([index, PREVIEW_KEY_PREFIX + token]);
});
