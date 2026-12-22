function safeFilename(name) {
  let out = String(name || '').trim();
  if (!out) return 'chat_export';
  const trMap = { ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U' };
  out = out.replace(/[çÇğĞıİöÖşŞüÜ]/g, (c) => trMap[c] || c);
  out = out
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\x00-\x1f\x80-\x9f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_. ]+|[_. ]+$/g, '');

  if (!out || out.length < 2) out = 'chat_export';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(out)) out = `export_${out}`;
  return out.slice(0, 80);
}

function formatDateStampForFilename(iso) {
  const d = new Date(iso || Date.now());
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}_${hh}-${mi}`;
}

function buildExportBaseName(title, exportOptions) {
  const base = safeFilename(title);
  const mode = exportOptions?.dateStampMode || 'none';
  if (mode !== 'filename' && mode !== 'both') return base;
  const stamp = formatDateStampForFilename(exportOptions?.exportedAt);
  return stamp ? `${base}_${stamp}` : base;
}

async function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  try { await Ext.downloads.download({ url, filename: filename || 'chat_export', saveAs: true }); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
}

async function exportToFormat(format, data, appName, exportOptions) {
  const baseName = buildExportBaseName(data.title, exportOptions);
  switch (format) {
    case 'pdf': {
      const blob = await generateVerifiedPdf(data, appName, exportOptions);
      return downloadFile(blob, `${baseName}.pdf`);
    }
    case 'markdown': {
      const blob = exportMarkdown(data, appName, exportOptions);
      return downloadFile(blob, `${baseName}.md`);
    }
    case 'word': {
      const blob = exportWord(data, appName, exportOptions);
      return downloadFile(blob, `${baseName}.doc`);
    }
    case 'html': {
      const blob = exportInteractiveHtml(data, appName, exportOptions);
      return downloadFile(blob, `${baseName}.html`);
    }
    case 'txt': {
      const blob = exportPlainText(data, appName, exportOptions);
      return downloadFile(blob, `${baseName}.txt`);
    }
    default:
      throw new Error('Desteklenmeyen format.');
  }
}

function renderChatPreview(chat, format, appName, exportOptions) {
  if (format === 'markdown') {
    return `<div class="chat-card"><div class="plain-preview">${escapeHtml(buildMarkdownText(chat, appName, exportOptions))}</div></div>`;
  }
  if (format === 'txt') {
    return `<div class="chat-card"><div class="plain-preview">${escapeHtml(buildPlainText(chat, appName, exportOptions))}</div></div>`;
  }

  const base = buildBaseHtml(chat, appName, exportOptions);
  const urlLine = chat.sourceUrl ? `<p>${escapeHtml(chat.sourceUrl)}</p>` : '';
  return `<div class="chat-card">
    <div class="chat-meta">
      <h2>${escapeHtml(chat.title || `${appName} Sohbet`)}</h2>
      ${urlLine}
    </div>
    ${base.blocks}
  </div>`;
}

async function init() {
  const settings = await ExportSettings.load();
  const dark = settings.theme === 'dark' ||
    (settings.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.body.classList.toggle('theme-dark', dark);
  const en = settings.language === 'en';
  document.documentElement.lang = settings.language;
  document.title = en ? 'Export preview' : 'Dışa aktarma önizlemesi';
  for (const [id, label] of Object.entries(en ? {cancelBtn:'Cancel',confirmBtn:'Save export',prevBtn:'Previous',nextBtn:'Next'} : {cancelBtn:'İptal',confirmBtn:'Dışa aktar',prevBtn:'Önceki',nextBtn:'Sonraki'})) document.getElementById(id).textContent = label;

  const titleEl = document.getElementById('title');
  const subtitleEl = document.getElementById('subtitle');
  const pagerEl = document.getElementById('pager');
  const pageInfoEl = document.getElementById('pageInfo');
  const previewEl = document.getElementById('previewContainer');
  const statusEl = document.getElementById('status');
  const prevBtn = document.getElementById('prevBtn');
  const nextBtn = document.getElementById('nextBtn');
  const confirmBtn = document.getElementById('confirmBtn');
  const cancelBtn = document.getElementById('cancelBtn');

  const params = new URLSearchParams(location.search);
  const token = params.get('token');
  if (!token) {
    statusEl.textContent = 'Onizleme verisi bulunamadi.';
    return;
  }

  const response = await Ext.runtime.sendMessage({
    action: 'PREVIEW_GET_PAYLOAD',
    token,
  });
  if (!response?.ok || !response?.payload) {
    statusEl.textContent = response?.error || 'Onizleme verisi yuklenemedi.';
    return;
  }

  const payload = response.payload;
  const exportOptions = normalizeExportOptions(payload.exportOptions);
  const { previewChats } = payload;
  const total = previewChats.length;
  statusEl.textContent = payload.infoText || '';
  let page = 0;

  const interactive = payload.format === 'html';
  const formatLabel = interactive ? (en ? 'Interactive HTML' : 'Etkileşimli HTML') : payload.format.toUpperCase();
  titleEl.textContent = `${payload.appName} - ${formatLabel} ${en ? 'Preview' : 'Önizleme'}`;
  subtitleEl.textContent =
    payload.scope !== 'current'
      ? (en ? `Batch preview (${total} conversations).` : `Toplu önizleme (${total} sohbet).`)
      : (en ? 'Current conversation preview.' : 'Aktif sohbet önizlemesi.');

  function updatePager() {
    const enabled = total > 1;
    pagerEl.classList.toggle('hidden', !enabled);
    pageInfoEl.textContent = `${page + 1} / ${total}`;
    prevBtn.disabled = page <= 0;
    nextBtn.disabled = page >= total - 1;
  }

  function render() {
    const chat = previewChats[page];
    if (interactive) {
      const host = document.createElement('div');
      host.style.height = '100%';
      previewEl.style.padding = '0';
      previewEl.replaceChildren(host);
      previewInteractiveHtml(host, chat, payload.appName, exportOptions);
      subtitleEl.textContent = en ? 'Preview changes are temporary. Apps run only in the saved file.' :
        'Önizlemedeki değişiklikler geçicidir. Uygulamalar indirilen dosyada çalışır.';
      updatePager();
      return;
    }
    previewEl.replaceChildren(DOMPurify.sanitize(renderChatPreview(chat, payload.format, payload.appName, exportOptions), { RETURN_DOM_FRAGMENT: true, FORCE_BODY: true, ADD_TAGS: ['style'] }));
    updatePager();
  }

  prevBtn.onclick = () => {
    if (page > 0) {
      page -= 1;
      render();
    }
  };

  nextBtn.onclick = () => {
    if (page < total - 1) {
      page += 1;
      render();
    }
  };

  cancelBtn.onclick = async () => {
    try {
      await Ext.runtime.sendMessage({ action: 'PREVIEW_CLEAR_PAYLOAD', token });
    } catch (_) {}
    window.close();
  };

  confirmBtn.onclick = async () => {
    confirmBtn.disabled = true;
    statusEl.textContent = en ? 'Creating export…' : 'Dosya oluşturuluyor…';
    try {
      const dataToExport = mergeChatsForExport(payload);
      await exportToFormat(payload.format, dataToExport, payload.appName, exportOptions);
      statusEl.textContent = en ? 'Download started. You can close this window.' : 'İndirme başlatıldı. Pencereyi kapatabilirsiniz.';
      await Ext.runtime.sendMessage({ action: 'PREVIEW_CLEAR_PAYLOAD', token });
    } catch (err) {
      confirmBtn.disabled = false;
      statusEl.textContent = err?.message || 'Export basarisiz.';
    }
  };

  render();
}

init().catch((err) => {
  const statusEl = document.getElementById('status');
  if (statusEl) statusEl.textContent = err?.message || 'Onizleme baslatilamadi.';
});
