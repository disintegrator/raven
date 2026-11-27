// A shared review as one file: an HTML page that holds the snapshot and the script that draws it,
// and nothing else. It opens in any browser, from disk, with no server. Its content policy lets it
// load and call nothing, so a shared file talks to nobody.
//
// Nothing here needs a schema: the page that is such a file uses this to save a copy of itself.
// Reading a file with the schema's check is readSnapshot (records.ts).
import type { Snapshot } from './records.ts';

/** The id of the element that holds the snapshot, as JSON. */
export const SNAPSHOT_ELEMENT = 'raven-snapshot';

/** JSON that is safe inside a script element: nothing in it can end the element or break a line of script. */
const embed = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/**
 * A script as it can stand inside a script element. In a script, "</script" ends the element and
 * "<!--" changes how the rest is read, wherever they are; in the strings and patterns of a built
 * script the same text can be written with its "<" spelled out. Doing it twice changes nothing, so a
 * page can pass on the script it was drawn by.
 */
const inScript = (script: string) => script.replace(/<(?=\/script|!--)/gi, '\\x3C');

/**
 * The file for a snapshot. `viewer` is the script that draws it (the review app with a host that
 * answers from the snapshot); a page that is itself such a file passes its own script on, so a copy
 * saved from it is drawn the same way.
 */
export function snapshotHtml(snapshot: Snapshot, viewer: string): string {
  const title = `${snapshot.title}${snapshot.made.by ? `, reviewed by ${snapshot.made.by}` : ''}`.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
<meta name="generator" content="raven">
<title>${title}</title>
<style>html,body{margin:0;height:100%;background:#181B1A}#app{position:fixed;inset:0}</style></head>
<body><div id="app"></div>
<script type="application/json" id="${SNAPSHOT_ELEMENT}">${embed(snapshot)}</script>
<script>${inScript(viewer)}</script>
</body></html>
`;
}

/**
 * What a file holds where its snapshot would be, not yet checked: such a page's, or the whole text
 * when it is JSON on its own. Undefined when the file is neither.
 */
export function snapshotRecord(text: string): unknown {
  const element = new RegExp(`<script type="application/json" id="${SNAPSHOT_ELEMENT}">([\\s\\S]*?)</script>`).exec(text);
  try {
    return JSON.parse(element ? element[1]! : text) as unknown;
  } catch {
    return undefined;
  }
}

/** A name for the file: the review's title, as a file name. */
export function snapshotFileName(snapshot: Pick<Snapshot, 'title'>): string {
  const slug = snapshot.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${slug || 'review'}.raven.html`;
}
