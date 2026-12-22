// This bundle is included as text in the export. It runs only inside the
// standalone document's sandbox, never in the extension.
import React from 'react';
import ReactDOM from 'react-dom';
import { createRoot, hydrateRoot } from 'react-dom/client';

const root = document.getElementById('root');
let mounted = false;
function track(mount) {
  return (element, ...args) => {
    if (element === root) mounted = true;
    return mount(element, ...args);
  };
}
const client = { createRoot: track(createRoot), hydrateRoot: track(hydrateRoot) };
globalThis.React = React;
globalThis.ReactDOM = { ...ReactDOM, ...client };

function load(name) {
  switch (name) {
    case 'react': return React;
    case 'react-dom': return globalThis.ReactDOM;
    case 'react-dom/client': return client;
    default: throw new Error(`Canvas package unavailable offline: ${name}`);
  }
}

globalThis.mountCanvas = factory => {
  const exports = {};
  const app = factory(load, exports);
  if (mounted) return; // Some examples already call createRoot(...).render(...).
  const entry = exports.default ?? exports.App ?? app;
  if (!entry) throw new Error('Canvas requires a default component export or an App component.');
  createRoot(root).render(React.isValidElement(entry) ? entry : React.createElement(entry));
};
