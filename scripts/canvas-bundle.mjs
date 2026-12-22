import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Remove Sucrase's optional development hot-loader transforms, including the
// class method generator that would emit eval. Offline exports never need HMR.
const noHotLoader = {
  name: 'no-react-hot-loader',
  setup(bundler) {
    bundler.onLoad({ filter: /sucrase[\\/]dist[\\/]esm[\\/]transformers[\\/]RootTransformer\.js$/ }, async ({ path }) => {
      const source = await readFile(path, 'utf8');
      const contents = source.replaceAll('transforms.includes("react-hot-loader")', 'false')
        .replace('if (this.isReactHotLoaderTransformEnabled)', 'if (false)');
      return { contents, loader: 'js' };
    });
  },
};

export async function buildCanvasBundle(root) {
  const shared = {
    absWorkingDir: root, format: 'iife', platform: 'browser', target: ['chrome120', 'firefox140'],
    bundle: true, minify: true, write: false, legalComments: 'inline',
  };
  // Carry the runtime's licenses into every standalone export, even when the
  // extension's full third-party notices aren't available alongside it.
  const licenses = await Promise.all(['react', 'react-dom', 'scheduler'].map(name =>
    readFile(join(root, 'node_modules', name, 'LICENSE'), 'utf8')));
  const runtime = await build({
    ...shared, entryPoints: ['scripts/canvas-runtime.js'], define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: `/*! React, React DOM, Scheduler\n${[...new Set(licenses)].join('\n')} */` },
  });
  const tailwindDir = join(root, 'node_modules', '@tailwindcss', 'browser');
  const tailwind = '/*! ' + await readFile(join(tailwindDir, 'LICENSE'), 'utf8') + ' */\n' +
    await readFile(join(tailwindDir, 'dist', 'index.global.js'), 'utf8');
  const compiler = await build({
    ...shared, entryPoints: ['scripts/canvas-compiler.js'], plugins: [noHotLoader],
    define: {
      __CANVAS_RUNTIME__: JSON.stringify(runtime.outputFiles[0].text),
      __CANVAS_TAILWIND__: JSON.stringify(tailwind),
    },
  });
  const bundle = compiler.outputFiles[0].text;
  if (/\b(?:eval|Function)\s*\(|__reactstandin__/.test(bundle)) {
    throw new Error('Unexpected dynamic code in the Canvas bundle. Review the compiler dependencies.');
  }
  await writeFile(join(root, 'lib', 'canvas.min.js'), bundle);
}
