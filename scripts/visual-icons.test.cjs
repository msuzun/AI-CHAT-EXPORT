const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { existsSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');

const chrome = [
  process.env.CHROME_BIN,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(dir => join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(file => file && existsSync(file));

async function exercise() {
  const render = id => ChatGPTVisualIcons.render(document.getElementById(id));
  const icon = render('icon');
  const chart = render('chart');
  const decode = img => new TextDecoder().decode(Uint8Array.from(atob(img.src.split(',')[1]), c => c.charCodeAt(0)));
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  await icon.decode();
  await chart.decode();
  context.drawImage(icon, 0, 0);
  const pixel = x => Array.from(context.getImageData(x, 10, 1, 1).data);
  const center = pixel(10);
  context.drawImage(chart, 0, 0);
  return { icon: decode(icon), label: icon.alt, kind: icon.dataset.exportIcon, center,
    chart: decode(chart), left: pixel(10), right: pixel(170), missing: render('missing') === null };
}

test('sprite icons and gradients render from isolated SVG images, without source scripts or references',
  { skip: chrome ? false : 'Set CHROME_BIN to a local Chromium executable' }, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'chat-export-svg-'));
    t.after(() => {
      assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    const file = join(dir, 'test.html');
    writeFileSync(file, `<!doctype html><meta charset="utf-8">
      <script src="${pathToFileURL(resolve(__dirname, '../content/visual-icons.js'))}"></script>
      <svg style="display:none"><symbol id="sprite" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="currentColor"/></symbol>
        <symbol id="unused"><text>Private</text></symbol></svg>
      <div data-d-component="box" style="color:rgb(25,100,200)">
        <svg id="icon" width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
          <title>Yürüyüş</title><use href="#sprite"/>
        </svg>
      </div>
      <svg id="chart" width="180" height="40">
        <defs><linearGradient id="paint"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>
        <rect width="180" height="20" fill="url(#paint)" onclick="void 0"/>
        <text y="34">Özet</text><foreignObject>Private</foreignObject>
        <script type="application/json">"Private"</script>
        <a href="https://example.invalid"><text>Private</text></a>
      </svg>
      <svg id="missing" width="24" height="24"><use href="#missing-symbol"/></svg>
      <script>(${exercise})().catch(e => ({error:e.stack})).then(result => {
        document.body.dataset.result = encodeURIComponent(JSON.stringify(result));
      })</script>`);
    const { stdout } = await promisify(execFile)(chrome, [
      '--headless', '--dump-dom', '--virtual-time-budget=30000', '--no-first-run',
      '--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND',
      '--user-data-dir=' + join(dir, 'profile'), pathToFileURL(file).href,
    ], { timeout: 30000, windowsHide: true });
    const encoded = stdout.match(/data-result="([^"]+)"/)?.[1];
    assert.ok(encoded, 'Chrome did not finish SVG conversion');
    const result = JSON.parse(decodeURIComponent(encoded));
    assert.ifError(result.error);
    assert.equal(result.kind, 'mono');
    assert.equal(result.label, 'Yürüyüş');
    assert.deepEqual(result.center, [25, 100, 200, 255]);
    assert.ok(result.left[0] > 220 && result.right[2] > 220, 'gradient endpoints');
    assert.match(result.chart, /Özet/);
    assert.doesNotMatch(result.icon + result.chart, /script|onclick|foreignObject|Private|sprite|example\.invalid|#paint/);
    assert.equal(result.missing, true);
  });
