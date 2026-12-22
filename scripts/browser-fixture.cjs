const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { existsSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');

const chrome = [
  process.env.CHROME_BIN,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(dir => join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(file => file && existsSync(file));

// Open saved files from a separate page so that the test never edits their
// markup, adds its own scripts to the archive, or bypasses the archive CSP.
async function runPage(dir, name, body, exercise) {
  const path = join(dir, name + '.html');
  writeFileSync(path, `<!doctype html><meta charset="utf-8">${body}
    <script>
      window.addEventListener('load', async () => {
        let result;
        try { result = await (${exercise})(); }
        catch (error) { result = { error: error.stack || error.message }; }
        document.documentElement.dataset.result = encodeURIComponent(JSON.stringify(result));
      });
    </script>`);
  const { stdout } = await promisify(execFile)(chrome, [
    '--headless', '--dump-dom', '--virtual-time-budget=120000', '--no-first-run',
    '--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND',
    '--user-data-dir=' + join(dir, name), ...(name === 'reader' ? ['--allow-file-access-from-files'] : []),
    pathToFileURL(path).href,
  ], { timeout: 30000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  const encoded = stdout.match(/data-result="([^"]+)"/)?.[1];
  assert.ok(encoded, 'Chrome did not finish ' + name);
  const result = JSON.parse(decodeURIComponent(encoded));
  assert.ifError(result.error);
  return result;
}

module.exports = { chrome, runPage };
