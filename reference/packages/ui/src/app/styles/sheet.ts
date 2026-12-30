// The app's stylesheet, as text. A host's page cannot load a stylesheet for the app (Paseo compiles
// no CSS for a plugin, and a shared review is one file), so the build puts the text here and the
// app adds it to the page when it is mounted. The text is base.css, then what StyleX made of the
// styles written beside each part (build.ts).
const TEXT = '__RAVEN_STYLESHEET__';
const ID = 'raven-app-style';

export function ensureStyle(doc: Document): void {
  if (doc.getElementById(ID)) return;
  const style = doc.createElement('style');
  style.id = ID;
  style.textContent = TEXT;
  doc.head.append(style);
}
