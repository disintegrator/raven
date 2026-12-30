// The page in the frame of `serve.ts`, the launcher for working on it: one message port, a line a message.
export const name = 'dev';
/** `serve.ts` says so in the page. Any other frame is another program's. */
export const here = () => document.getElementById('raven-data')?.textContent.startsWith('{"dev":') ?? false;

export function connect(page) {
  return new Promise((resolve) => {
    addEventListener('message', ({ data, source, ports: [port] }) => {
      if (source !== parent || data?.raven !== 1 || !port) return;
      port.onmessage = (event) => { if (event.data?.closed) page.closed(event.data.closed); else page.line(String(event.data)); };
      resolve({ settings: { ...data.settings, queue: true, downloads: true, modals: true }, send: (line) => port.postMessage(line) });
    });
    parent.postMessage({ raven: 1, ready: true }, '*');
  });
}
