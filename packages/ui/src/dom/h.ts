// A tiny DOM builder. The review app is plain DOM so any web host can mount it; React Native hosts mount
// it inside a View on web, as Paseo's own markdown-panel example does with CodeMirror.
type Child = Node | string | number | null | undefined | false | Child[];
type Props = Record<string, unknown> | null;

export function h<K extends keyof HTMLElementTagNameMap>(sel: K | `${K}.${string}`, props?: Props, ...kids: Child[]): HTMLElementTagNameMap[K];
export function h(sel: string, props?: Props, ...kids: Child[]): HTMLElement;
export function h(sel: string, props?: Props, ...kids: Child[]): HTMLElement {
  const [tag, ...classes] = sel.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'text') el.textContent = String(v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'data' && typeof v === 'object') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, kids);
  return el;
}

function append(el: HTMLElement, kids: Child[]) {
  for (const kid of kids) {
    if (kid === null || kid === undefined || kid === false) continue;
    if (Array.isArray(kid)) append(el, kid);
    else el.append(typeof kid === 'object' ? kid : String(kid));
  }
}

/** replaceChildren that skips null, undefined and false. */
export function fill(el: Element, ...kids: Array<Node | string | null | undefined | false>): void {
  el.replaceChildren(...kids.filter((k): k is Node | string => k !== null && k !== undefined && k !== false));
}

export const $ = <E extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as E | null;
export const $$ = <E extends Element = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll(sel)) as E[];
export const fmt = (n: number) => n.toLocaleString('en-US');
export const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);
