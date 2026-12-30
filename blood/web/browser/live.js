// The page as `raven review` and `raven serve` show it (docs/cli.md): in a frame of the server's own page
// (app/outer.blood), which gives it one message port and carries each line to and from the review's process.
export const name = 'live';

/** The server says so in the page. */
export const here = () => document.getElementById('raven-data')?.textContent.startsWith('{"live":') ?? false;

export function connect(page) {
  return new Promise((resolve) => {
    const hear = ({ data, source, ports: [port] }) => {
      if (source !== parent || data?.live !== true || !port) return;
      removeEventListener('message', hear);
      port.onmessage = (event) => {
        if (typeof event.data === 'string') page.line(event.data);
        // Only the page around this one can load it again.
        else if (typeof event.data?.closed === 'string') page.closed(event.data.closed, { again: () => port.postMessage({ again: true }) });
      };
      const { title, look, queue, downloads, modals } = data;
      resolve({ settings: { title, look, queue, downloads, modals }, send: (line) => port.postMessage(line) });
    };
    addEventListener('message', hear);
    parent.postMessage({ raven: 1, ready: true }, '*');
  });
}
