import { transform } from 'sucrase';
import { parse } from 'sucrase/dist/esm/parser';
import { TokenType } from 'sucrase/dist/esm/parser/tokenizer/types';

// Check the emitted imports, after TypeScript-only dependencies have gone.
// Tokenization avoids treating comments and quoted examples as dependencies.
function checkImports(code) {
  const { tokens } = parse(code, false, false, false);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type !== TokenType.name || code.slice(token.start, token.end) !== 'require' ||
        tokens[i + 1]?.type !== TokenType.parenL) continue;
    const arg = tokens[i + 2];
    if (arg?.type !== TokenType.string) throw new Error('Canvas needs a literal package name for offline imports.');
    const name = code.slice(arg.start + 1, arg.end - 1);
    if (!['react', 'react-dom', 'react-dom/client'].includes(name)) {
      throw new Error(`Canvas package unavailable offline: ${name}`);
    }
  }
}

function compile(source) {
  const { code } = transform(source, {
    transforms: ['typescript', 'jsx', 'imports'], production: true, disableESTransforms: true,
  });
  checkImports(code);
  // Return source only. The extension never evaluates the conversation's code.
  return `globalThis.mountCanvas(function(require, exports) {
${code}
;return typeof App === "undefined" ? undefined : App;
});`;
}

globalThis.CanvasKit = { runtime: __CANVAS_RUNTIME__, tailwind: __CANVAS_TAILWIND__, compile };
