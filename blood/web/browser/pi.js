// The page inside another program's window: Pi Roam's Raven pane, or whatever else runs `raven host` and
// speaks protocol 1 (docs/agents.md, "Inside another program"). That program's page is around this one,
// carries what is asked to `raven host` over one port, and lets three methods through. An answer to the
// conversation is shown, confirmed and sent out there, where nothing in this frame can press the button.
// It may also say how it looks, and hand over the files of its fonts. None of that reaches Raven's process.
export const name = 'pi';

const VERSION = 1;
/** In a frame, with nothing of its own to show: a page of Raven's own server or a shared file has its data in it. */
export const here = () => parent !== window && !document.getElementById('raven-data');

const isRecord = (value) => typeof value === 'object' && value !== null;

/** Says this page is ready and waits for the port: once, and only from the page this one is framed by. */
function connected() {
  return new Promise((resolve) => {
    const hear = (event) => {
      const port = event.ports[0];
      if (event.source !== parent || !isRecord(event.data) || event.data.kind !== 'raven.connect' || event.data.version !== VERSION || !port) return;
      removeEventListener('message', hear);
      resolve({ port, about: event.data });
    };
    addEventListener('message', hear);
    parent.postMessage({ kind: 'raven.ready', version: VERSION }, '*');
  });
}

export async function connect(page) {
  const { port, about } = await connected();
  const me = crypto.getRandomValues(new Uint32Array(4)).join('-');
  const waiting = new Map();
  let last = 0;
  let theme = themeFrom(about.theme);
  const takeFont = fontTaker(document, () => { if (theme) page.look(theme); });

  port.onmessage = ({ data }) => {
    if (!isRecord(data)) return;
    if (data.id === undefined) {
      if (data.kind === 'raven.theme') {
        const next = themeFrom(data.theme);
        // One that is no theme leaves the one before.
        if (next) { theme = next; page.look(theme); }
      } else if (data.kind === 'raven.font') takeFont(data);
      return;
    }
    const one = waiting.get(data.id);
    if (!one) return;
    waiting.delete(data.id);
    if (typeof data.error === 'string') one.reject(new Error(data.error));
    else one.resolve(data.result);
  };
  const ask = (method, input) => new Promise((resolve, reject) => {
    waiting.set(++last, { resolve, reject });
    port.postMessage({ id: last, method, input });
  });

  /** Hands on what the host said. `id` is the page's own for an answer to a method that has none. */
  const heard = (result, id) => {
    for (const message of result?.messages ?? []) {
      page.line(JSON.stringify(id !== undefined && message.type !== 'event' ? { ...message, id } : message));
    }
  };
  const failed = (id, error) => page.line(JSON.stringify({ type: 'failed', id, code: 'failed', message: error.message }));

  /** One request of the page's, by the way the program around it knows it. */
  function carry({ id, command }) {
    switch (command.type) {
      case 'open': {
        // The program compares what is on show with what its agent shows, unless another change was asked for.
        const own = command.base == null && command.head == null;
        return ask('open', { page: me, scope: own ? 'all' : 'committed', ...given('base', command.base), ...given('head', command.head) }).then((r) => heard(r, id));
      }
      // It asks the person before this one, and only this method reaches what does it.
      case 'allow_tools':
        return ask('rpc', { method: 'lsp.trust', input: { changeSetId: shown, allowed: command.allow } }).then((r) => heard(r, id));
      // These answer with another change, which is how that program knows of one.
      case 'set_base':
      case 'show_file':
        return ask('rpc', { method: 'review.setBase', input: { page: me, request: { id, command } } }).then((r) => heard(r));
      default:
        return ask('rpc', { method: 'raven.command', input: { page: me, request: { id, command } } }).then((r) => heard(r));
    }
  }

  /** The change on show, as the last answer that opened one names it. */
  let shown = '';
  const line = page.line;
  page = {
    ...page,
    line(text) {
      const message = JSON.parse(text);
      if (message.answer?.type === 'opened') { shown = message.answer.change.snapshot_id; void follow(); }
      line(text);
    },
  };

  /** Asks what happened, again and again: the answer comes when something did. One at a time. */
  let following = false;
  async function follow() {
    if (following) return;
    following = true;
    let wait = 1000;
    for (;;) {
      try {
        heard(await ask('rpc', { method: 'raven.events', input: { page: me } }));
        wait = 1000;
      } catch {
        // The program was stopped or is busy. What the page asks for itself says so; this only asks again.
        await new Promise((r) => setTimeout(r, wait));
        wait = Math.min(wait * 2, 30_000);
      }
    }
  }

  return {
    settings: { title: 'Raven', ...(theme ? { look: theme } : {}), downloads: false, modals: false },
    send(text) {
      const request = JSON.parse(text);
      carry(request).catch((error) => failed(request.id, error));
    },
    /** Shown to the person, sent as them and marked as sent, all by the program around this page. */
    async answer({ decision, snapshot_id: changeSetId, ids }) {
      const receipt = await ask('prepare', { decision: { comment: 'commented', approve: 'approved', ask: 'asked' }[decision], changeSetId, ...(ids?.length ? { ids } : {}) });
      return receipt.review;
    },
  };
}

const given = (name, value) => (value == null ? {} : { [name]: value });

// How the program looks, as its page says it. It is another program's word, so it is read value by value: a
// colour is a colour, a length a number, and nothing in them can load anything or reach past its own value.

const COLORS = ['surface0', 'surface1', 'surface2', 'border', 'foreground', 'foregroundMuted', 'accent', 'accentForeground', 'statusSuccess', 'statusWarning', 'statusDanger'];
/** The least and the most each length may be, in CSS pixels. */
const LENGTHS = {
  uiFontSize: [4, 96], smallFontSize: [4, 96], codeFontSize: [4, 96],
  codeLineHeight: [4, 160], controlHeight: [4, 160], smallControlHeight: [4, 160],
  controlRadius: [0, 96], panelRadius: [0, 96], controlGap: [0, 96], controlPadding: [0, 96], contentGap: [0, 96],
};
const COLOR_FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix']);

/** Is this a value of that property, written out: with no function but these, and nothing taken from elsewhere? */
function isCss(property, value, most, functions = new Set()) {
  return typeof value === 'string' && value.length <= most
    // The words that mean another element's value, or none. CSS.supports takes them, and anything with a var() in it.
    && !/[;{}\\]|\/\*|\bcurrentcolor\b|^\s*(inherit|initial|unset|revert[\w-]*)\s*$/i.test(value)
    && [...value.matchAll(/([\w-]*)\(/g)].every(([, name]) => functions.has(name.toLowerCase()))
    && CSS.supports(property, value);
}

/** What a program gave as `{ dark, vars }`, with the names this page knows. Undefined when any of those is not what it should be. */
export function themeFrom(theme) {
  if (!isRecord(theme) || typeof theme.dark !== 'boolean') return undefined;
  const vars = {};
  const take = (name, valid, optional) => {
    if (optional && theme[name] === undefined) return true;
    if (!valid(theme[name])) return false;
    vars[name] = theme[name];
    return true;
  };
  const whole = COLORS.every((name) => take(name, (v) => isCss('color', v, 256, COLOR_FUNCTIONS)))
    && ['fontUi', 'fontMono'].every((name) => take(name, (v) => isCss('font-family', v, 512), true))
    && take('shadow', (v) => isCss('box-shadow', v, 512, COLOR_FUNCTIONS), true)
    && Object.entries(LENGTHS).every(([name, [least, most]]) => take(name, (v) => typeof v === 'number' && v >= least && v <= most, true));
  return whole ? { dark: theme.dark, vars } : undefined;
}

const MAX_FONTS = 2;
const MAX_FONT_BYTES = 256 * 1024;

/** The weights a font file covers: "400", or the first and the last of a variable one, "200 800". */
function areWeights(value) {
  const [, first, last = first] = (typeof value === 'string' && /^(\d{1,4})(?: (\d{1,4}))?$/.exec(value)) || [];
  return first !== undefined && Number(first) >= 1 && Number(first) <= Number(last) && Number(last) <= 1000;
}

/** Takes the font files a program gives, as many as it may. One that is no font leaves the next in the stack to show. */
function fontTaker(doc, taken) {
  let left = MAX_FONTS;
  return ({ family, weight, bytes }) => {
    if (left === 0 || typeof family !== 'string' || !/^\w[\w -]{0,63}$/.test(family) || !areWeights(weight)) return;
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0 || bytes.byteLength > MAX_FONT_BYTES) return;
    left--;
    new FontFace(family, bytes, { weight }).load().then((face) => { doc.fonts.add(face); taken(); }, () => {});
  };
}
