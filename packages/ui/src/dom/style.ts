import type { HostTheme } from '../client.ts';

/** CSS variables for a host theme. Everything else in the stylesheet derives from these. */
export function themeVars(t: HostTheme): Record<string, string> {
  return {
    '--s0': t.surface0, '--s1': t.surface1, '--s2': t.surface2,
    '--s3': `color-mix(in srgb, ${t.surface2} 82%, ${t.foreground})`,
    '--fg': t.foreground, '--fg2': t.foregroundMuted,
    '--fg3': `color-mix(in srgb, ${t.foregroundMuted} 62%, ${t.surface0})`,
    '--line': t.border, '--line2': `color-mix(in srgb, ${t.border} 80%, ${t.foreground})`,
    '--accent': t.accent, '--on-accent': t.accentForeground,
    '--accent2': `color-mix(in srgb, ${t.accent} 50%, ${t.foreground})`,
    '--ok': t.statusSuccess, '--warn': t.statusWarning, '--bad': t.statusDanger,
    '--add': t.dark ? '#4ade80' : '#15803d', '--del': t.dark ? '#ef4444' : '#b91c1c',
    '--add-bg': t.dark ? 'rgba(74,222,128,.09)' : 'rgba(21,128,61,.08)',
    '--del-bg': t.dark ? 'rgba(239,68,68,.12)' : 'rgba(185,28,28,.07)',
    // Paseo's default syntax palette (GitHub), packages/highlight/src/colors.ts.
    '--k': t.dark ? '#ff7b72' : '#cf222e', '--c': t.dark ? '#8b949e' : '#6e7781', '--str': t.dark ? '#a5d6ff' : '#0a3069',
    '--n': t.dark ? '#79c0ff' : '#0550ae', '--f': t.dark ? '#d2a8ff' : '#8250df', '--t': t.dark ? '#ffa657' : '#953800',
    '--shadow': t.dark ? '0 10px 30px rgba(0,0,0,.45)' : '0 10px 30px rgba(0,0,0,.16)',
    ...(t.fontMono ? { '--mono': t.fontMono } : {}),
    ...(t.fontUi ? { '--ui': t.fontUi } : {}),
    ...(t.codeFontSize ? { '--code-size': `${t.codeFontSize}px`, '--code-line': `${Math.round(t.codeFontSize * 1.6)}px` } : {}),
  };
}

export const STYLE = `
/* Fonts follow the host. In Paseo, --paseo-ui-font is the interface font it sets on the page, and --mono and
   --code-size are probed from Paseo's own code blocks. The defaults are Paseo's platform stacks. */
.pr-root{--ui:var(--paseo-ui-font,system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif);--mono:SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono','Courier New',monospace;--code-size:12px;--code-line:19px;
  position:absolute;inset:0;display:grid;grid-template-rows:auto minmax(0,1fr);font:13px/1.45 var(--ui);color:var(--fg);background:var(--s1);overflow:hidden;outline:none;-webkit-font-smoothing:antialiased}
.pr-root{container-type:inline-size}
.pr-root *{box-sizing:border-box}
.pr-root [hidden]{display:none!important}
.pr-root button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:inherit}
.pr-root button:focus-visible,.pr-root input:focus-visible,.pr-root select:focus-visible,.pr-root textarea:focus-visible{outline:2px solid var(--accent2);outline-offset:1px;border-radius:4px}
.pr-root input[type=text],.pr-root select,.pr-root textarea{font:inherit;color:var(--fg);background:var(--s1);border:1px solid var(--line2);border-radius:6px;padding:5px 8px}
.pr-root h1,.pr-root h2,.pr-root h3,.pr-root h4,.pr-root p{margin:0}
.pr-root .mono{font-family:var(--mono);font-size:var(--code-size)}
.pr-root .muted{color:var(--fg2)}
.pr-root .sp{flex:1}
.pr-root .a{color:var(--add)}.pr-root .d{color:var(--del)}
.pr-root .link{color:var(--accent2);text-decoration:underline;text-underline-offset:2px}
.pr-root .btn{height:26px;padding:0 10px;border:1px solid var(--line2);border-radius:6px;background:var(--s0);display:inline-flex;align-items:center;gap:6px;white-space:nowrap;flex:none}
.pr-root .btn:hover{background:var(--s2)}
.pr-root .btn.sm{height:22px;padding:0 7px;font-size:12px}
.pr-root .btn.pri{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:600}
.pr-root .btn[disabled]{opacity:.5;cursor:not-allowed}
.pr-root .seg{display:inline-flex;height:26px;border:1px solid var(--line2);border-radius:6px;overflow:hidden;flex:none}
.pr-root .seg button{padding:0 11px;color:var(--fg2)}
.pr-root .seg button.on{background:var(--s2);color:var(--fg);font-weight:600}
.pr-root .count{min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--s3);font-size:11px;display:inline-flex;align-items:center;justify-content:center}
.pr-root .tag{display:inline-flex;align-items:center;height:19px;padding:0 6px;border-radius:4px;font:600 11px/1 var(--ui);background:var(--s2);color:var(--fg2);white-space:nowrap;flex:none}
.pr-root .tag.good{background:color-mix(in srgb,var(--ok) 18%,transparent);color:var(--ok)}
.pr-root .tag.warn{background:color-mix(in srgb,var(--warn) 20%,transparent);color:var(--warn)}
.pr-root .tag.asking{background:transparent;box-shadow:inset 0 0 0 1px var(--line2);font-weight:500;flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;display:inline-block;line-height:19px}
.pr-root .btn.lk .tag{height:17px;font-size:10.5px}
.pr-root .tag.gen{background:color-mix(in srgb,#a890d5 18%,transparent);color:#a890d5}
.pr-root .tag.bad{background:color-mix(in srgb,var(--bad) 18%,transparent);color:var(--bad)}

.pr-root .head{padding:10px 14px 8px;border-bottom:1px solid var(--line);background:var(--s1);min-width:0}
.pr-root .head-top{display:flex;align-items:flex-start;gap:14px}
.pr-root .ttl{font-size:15px;font-weight:600;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-root .meta{display:flex;flex-wrap:wrap;gap:2px 12px;color:var(--fg2);font-size:12px;margin-top:2px}
.pr-root .acts{display:flex;align-items:center;gap:7px;margin-left:auto;flex:none;justify-content:flex-end}
/* Laptop panels and below: the actions move under the title as one toolbar row instead of wrapping. */
@container (max-width:1100px){
  .pr-root .head-top{flex-direction:column;align-items:stretch;gap:8px}
  .pr-root .acts{margin-left:0;justify-content:flex-start;overflow-x:auto;scrollbar-width:none}
  .pr-root .cap{flex-wrap:wrap}
}
.pr-root .basebar{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-top:8px;padding:6px 10px;border-radius:6px;background:color-mix(in srgb,var(--accent2) 10%,transparent);font-size:12px;line-height:1.45}
.pr-root .basebar .btn .muted{font-size:11px}
.pr-root .base-note{flex-basis:100%;color:var(--warn)}
.pr-root .bar{display:flex;gap:2px;height:6px;margin-top:9px;border-radius:3px;overflow:hidden;background:var(--s2)}
.pr-root .bar i{display:block;background:var(--accent)}
.pr-root .cap{display:flex;justify-content:space-between;gap:14px;color:var(--fg2);font-size:12px;margin-top:4px}
.pr-root .journey{display:flex;align-items:center;gap:6px;margin-top:7px;overflow-x:auto;white-space:nowrap;font-size:12px}
.pr-root .journey .lab{color:var(--fg2);flex:none}
.pr-root .journey .tally{margin-right:4px}
.pr-root .journey .sep{color:var(--fg3);flex:none}
.pr-root .chip{flex:none;max-width:240px;overflow:hidden;text-overflow:ellipsis;height:22px;padding:0 9px;border:1px solid var(--line2);border-radius:11px;color:var(--fg2);font:11.5px var(--mono)}
.pr-root .chip.home{font-family:var(--ui);font-size:12px}
.pr-root .chip.vis{background:var(--s2);color:var(--fg)}
.pr-root .chip.cur{border-color:var(--accent2)}

.pr-root .wrap{position:relative;display:flex;min-height:0;min-width:0}
/* The canvas scrolls both ways. The outline is pinned at its left. The plane holds your place and every
   side trip, placed from script by the tree they form; its dots show the surface between panes. */
.pr-root .strip{position:relative;flex:1;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;background:var(--s0)}
.pr-root .space{display:flex;align-items:flex-start;min-width:max-content}
.pr-root .sizer{position:relative;flex:none}
.pr-root .plane{position:absolute;left:0;top:0;transform-origin:0 0;background-image:radial-gradient(circle,color-mix(in srgb,var(--fg3) 45%,transparent) 1px,transparent 1.5px);background-size:24px 24px}
.pr-root .pane{min-width:0;display:flex;flex-direction:column;background:var(--s1)}
/* A pane's wrapper is as tall as the lanes it spans. The pane sticks to the top of the view inside it,
   so on every line that grows from a pane, that pane stays in sight on the left. */
.pr-root .span{position:absolute}
.pr-root .span>.pane{position:sticky;top:0;height:var(--vh,100%);border:1px solid var(--line2);border-radius:8px;overflow:hidden}
.pr-root .plane>.pane.ghost{position:absolute}
.pr-root .pane.p-out{flex:0 0 var(--ow,280px);height:var(--vh,100%);position:sticky;left:0;top:0;z-index:7;border-right:1px solid var(--line)}
.pr-root .links{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.pr-root .links path{fill:none;stroke:var(--fg3);stroke-width:1.5;vector-effect:non-scaling-stroke}
.pr-root .links path.on{stroke:var(--accent2);stroke-width:2}
.pr-root .forks{flex:none;font-size:12px;white-space:nowrap}
/* The map: the plane scaled to fit. Every pane is a card to click, and its label keeps a readable size. */
.pr-root .shade{display:none}
.pr-root.map .shade{display:grid;place-items:center;position:absolute;inset:0;z-index:6;cursor:zoom-in;background:color-mix(in srgb,var(--s0) 30%,transparent)}
.pr-root.map .shade:hover{background:color-mix(in srgb,var(--accent2) 16%,transparent)}
.pr-root .shade-lab{max-width:92%;padding:.35em .7em;border:1px solid var(--line2);border-radius:.45em;background:var(--s0);color:var(--fg);font:600 calc(14px / var(--scale,1))/1.3 var(--mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pr-root.map .span>.pane.focus{outline:calc(2px / var(--scale,1)) solid var(--accent2)}
/* On the map a wrapper shows as a band: how far down the lines that grew from its pane reach. */
.pr-root.map .span{border-radius:8px;background:color-mix(in srgb,var(--fg3) 12%,transparent)}
.pr-root .shade-x{display:none}
.pr-root.map .shade-x{display:grid;place-items:center;position:absolute;top:calc(8px / var(--scale,1));right:calc(8px / var(--scale,1));width:calc(24px / var(--scale,1));height:calc(24px / var(--scale,1));border:calc(1px / var(--scale,1)) solid var(--line2);border-radius:calc(6px / var(--scale,1));background:var(--s0);color:var(--fg2);font:calc(16px / var(--scale,1))/1 var(--ui);cursor:pointer}
.pr-root.map .shade-x:hover{background:var(--bad);border-color:var(--bad);color:var(--s0)}
.pr-root.map .span.doomed>.pane{outline:calc(2px / var(--scale,1)) solid var(--bad)}
.pr-root.map .span.doomed .shade{background:color-mix(in srgb,var(--bad) 24%,transparent)}
.pr-root.map .ghost{visibility:hidden}
.pr-root .strip[data-out="closed"] .pane.p-out{flex-basis:var(--rail,40px)}
.pr-root .strip.scrolled .pane.p-out{box-shadow:6px 0 14px -10px rgba(0,0,0,.6)}
.pr-root .strip[data-side="floating"][data-out="open"] .pane.p-out{margin-right:calc(var(--rail,40px) - var(--ow));box-shadow:var(--shadow)}
.pr-root .strip[data-out="closed"] .p-out>.body,.pr-root .strip[data-out="open"] .p-out>.rail{display:none}
.pr-root .rail{display:flex;flex-direction:column;align-items:center;gap:12px;height:100%;padding-top:8px;cursor:pointer}
.pr-root .rail:hover{background:var(--s2)}
.pr-root .rail-btn{width:26px;height:26px;border-radius:6px;display:grid;place-items:center;color:var(--fg2);font-size:15px}
.pr-root .rail-lab{writing-mode:vertical-rl;color:var(--fg3);font-size:12px}
.pr-root .strip[data-cols="1"] .wbtn{display:none}
.pr-root .pane.trip{background:var(--s0)}
.pr-root .pane.enter{animation:pr-enter 1s ease-out}
@keyframes pr-enter{from{background-color:color-mix(in srgb,var(--accent2) 22%,var(--s0))}}
.pr-root .pane-h{flex:none;display:flex;align-items:center;gap:8px;min-height:34px;padding:4px 8px 4px 12px;border-bottom:1px solid var(--line);background:var(--s0)}
.pr-root .pane.focus>.pane-h{box-shadow:inset 0 2px 0 var(--accent2)}
.pr-root .ttl2{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.pr-root .from{color:var(--fg2);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:40px}
.pr-root .body{position:relative;flex:1;min-height:0;overflow:auto;overscroll-behavior-y:contain}
.pr-root .left{padding:8px 6px 24px}
.pr-root .main{padding:12px 18px 80px}
/* Stands where the first side trip will open, as wide as a pane. */
.pr-root .plane>.pane.ghost{border:0;background:none;display:grid;place-items:center start;padding:20px 28px}
.pr-root .ghost div{max-width:36ch;padding:14px 16px;border:1px dashed var(--line2);border-radius:10px;color:var(--fg2);line-height:1.55}
.pr-root .x{width:22px;height:22px;border-radius:6px;display:inline-grid;place-items:center;color:var(--fg2);font-size:16px;flex:none}
.pr-root .x:hover{background:var(--s2);color:var(--fg)}

.pr-root .lhead{display:flex;align-items:center;gap:8px;padding:8px 4px 6px 8px;margin-top:-8px;position:sticky;top:-8px;z-index:1;background:var(--s1)}
.pr-root .lt{font-weight:600}
.pr-root .note2{color:var(--fg2);font-size:12px;line-height:1.45;padding:0 8px 8px}
.pr-root .grp{font-size:11.5px;color:var(--fg3);padding:9px 8px 2px;font-family:var(--mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;gap:6px}
.pr-root .grp .n{margin-left:auto;font-family:var(--ui)}
.pr-root .fr{display:grid;grid-template-columns:12px minmax(0,1fr) auto;gap:6px;align-items:baseline;width:100%;padding:3px 8px;border-radius:6px}
.pr-root .fr:hover,.pr-root .fr.cur{background:var(--s2)}
.pr-root .fr.done .fn{color:var(--fg3);text-decoration:line-through}
.pr-root .fr.changed .fn{color:var(--warn)}
.pr-root .st{font-family:var(--mono);font-size:11px;color:var(--fg3)}.pr-root .st.A{color:var(--add)}.pr-root .st.D{color:var(--del)}
.pr-root .fn{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pr-root .fs{font-family:var(--mono);font-size:11px}
.pr-root .decls{margin:1px 0 4px 18px;padding-left:8px;border-left:2px solid var(--line2)}
.pr-root .dl{display:flex;gap:6px;width:100%;padding:2px 6px;border-radius:5px;font-family:var(--mono);font-size:11.5px;color:var(--fg2)}
.pr-root .dl:hover,.pr-root .dl.cur{background:var(--s2);color:var(--fg)}
.pr-root .dl.done{color:var(--fg3)}
.pr-root .dl .k{color:var(--fg3);min-width:44px}
.pr-root .shelf{margin-top:12px;border-top:1px solid var(--line);padding-top:6px}
.pr-root .shelf-h{display:flex;justify-content:space-between;gap:8px;width:100%;padding:6px 8px;border-radius:6px}
.pr-root .shelf-h:hover{background:var(--s2)}
.pr-root .sk-g{color:var(--fg2);font-size:12px;padding:8px 8px 2px;line-height:1.35}
.pr-root .sk{padding:3px 8px}
.pr-root .sk-top{display:flex;gap:8px;align-items:baseline}
.pr-root .sk-a{display:flex;gap:10px;font-size:12px;margin-top:1px}

.pr-root .crumb{color:var(--fg2);font-size:12px;margin-bottom:6px}
.pr-root .fb{border:1px solid var(--line2);border-radius:8px;margin-bottom:12px;background:var(--s0)}
.pr-root .fb-h{display:flex;align-items:center;gap:8px;padding:5px 10px;border-bottom:1px solid var(--line);background:var(--s0);min-height:34px;position:sticky;top:-12px;z-index:2;border-radius:7px 7px 0 0}
.pr-root .path{display:flex;font-family:var(--mono);font-size:var(--code-size);white-space:nowrap;min-width:0}
.pr-root .path .dir{color:var(--fg3);overflow:hidden;text-overflow:ellipsis;min-width:0}
.pr-root .path b{flex:none}
.pr-root .vw{height:22px;padding:0 8px;border:1px solid var(--line2);border-radius:6px;font-size:12px;white-space:nowrap;flex:none}
.pr-root .vw.on{background:color-mix(in srgb,var(--accent2) 20%,transparent);border-color:transparent;color:var(--accent2);font-weight:600}
.pr-root .seg-h{display:flex;align-items:center;gap:8px;padding:5px 10px;border-top:1px solid var(--line);background:var(--s1);font:12px/1.45 var(--ui)}
.pr-root .seg-h b{font-family:var(--mono);font-weight:600}
.pr-root .seg-h.cur{box-shadow:inset 3px 0 0 var(--accent2)}
.pr-root .gap{display:block;width:100%;padding:4px 12px 4px 72px;color:var(--accent2);font:12px/1.45 var(--ui);border-top:1px solid var(--line);background:var(--s1);text-decoration:underline;text-underline-offset:2px}
.pr-root .more{padding:6px 12px;color:var(--fg2);font-size:12px;border-top:1px solid var(--line)}

.pr-root .code{font-family:var(--mono);font-size:var(--code-size);line-height:var(--code-line);tab-size:4;overflow-x:hidden}
.pr-root .ln{display:grid;grid-template-columns:var(--lane,0px) 44px 44px 16px minmax(0,1fr);min-height:var(--code-line);position:relative}
.pr-root .code.one .ln{grid-template-columns:var(--lane,0px) 52px 16px minmax(0,1fr)}
/* The history lane: which commit last changed each existing line. Its edge is brighter the newer the change. */
.pr-root.hist .code.blamed{--lane:58px}
.pr-root .lane{overflow:hidden;white-space:nowrap;padding:0 6px 0 4px;font:10.5px/var(--code-line) var(--mono);color:var(--fg3);border-right:2px solid transparent;user-select:none}
.pr-root .lane[data-sha]{cursor:pointer}
.pr-root .lane.a1{border-right-color:color-mix(in srgb,var(--accent2) 95%,transparent);color:var(--fg2)}
.pr-root .lane.a2{border-right-color:color-mix(in srgb,var(--accent2) 55%,transparent)}
.pr-root .lane.a3{border-right-color:color-mix(in srgb,var(--accent2) 28%,transparent)}
.pr-root .lane.a4{border-right-color:color-mix(in srgb,var(--fg3) 40%,transparent)}
.pr-root .lane[data-sha]:hover{background:var(--s2);color:var(--accent2)}
.pr-root .origin{padding:4px 12px 4px calc(var(--lane,0px) + 12px);font:12px/1.5 var(--ui);color:var(--fg2);background:color-mix(in srgb,var(--del) 7%,var(--s0));border-top:1px solid var(--line)}
.pr-root:not(.hist) .origin{display:none}
.pr-root .gut{color:var(--fg3);text-align:right;padding-right:8px;user-select:none;font-variant-numeric:tabular-nums}
.pr-root .mk{color:var(--fg3);text-align:center;user-select:none}
.pr-root .src{white-space:pre-wrap;overflow-wrap:anywhere;padding-right:12px}
.pr-root .ln.add{background:var(--add-bg)}.pr-root .ln.add .mk{color:var(--add)}
.pr-root .ln.remove{background:var(--del-bg)}.pr-root .ln.remove .mk{color:var(--del)}
.pr-root .fb.is-new .ln.add,.pr-root .fb.is-gone .ln.remove{background:none}
.pr-root .fb.is-new .ln.add .mk,.pr-root .fb.is-gone .ln.remove .mk{visibility:hidden}
.pr-root .fb.is-new .code{box-shadow:inset 3px 0 0 color-mix(in srgb,var(--add) 55%,transparent)}
.pr-root .fb.is-gone .code{box-shadow:inset 3px 0 0 color-mix(in srgb,var(--del) 55%,transparent)}
.pr-root .code.one .note,.pr-root .code.one .composer{margin-left:calc(72px + var(--lane,0px))}
.pr-root .ln.mark{background:color-mix(in srgb,var(--accent2) 16%,transparent);box-shadow:inset 3px 0 0 var(--accent2)}
.pr-root .ln.hit{background:color-mix(in srgb,var(--warn) 28%,transparent)}
.pr-root .ln.flash{animation:pr-flash 1.6s ease-out}
@keyframes pr-flash{from{background-color:color-mix(in srgb,var(--accent2) 45%,transparent)}}
.pr-root .cbtn{position:absolute;left:calc(var(--lane,0px) + 3px);top:1px;width:17px;height:17px;border-radius:4px;background:var(--accent);color:var(--on-accent);font:600 13px/17px var(--ui);text-align:center;opacity:0}
.pr-root .ln:hover .cbtn,.pr-root .cbtn:focus-visible{opacity:1}
.pr-root .id{cursor:pointer;border-radius:2px}
.pr-root .id:hover{background:color-mix(in srgb,var(--accent2) 24%,transparent);text-decoration:underline;text-underline-offset:3px}
.pr-root .id.on{background:color-mix(in srgb,var(--accent2) 24%,transparent)}
.pr-root .tok-keyword,.pr-root .tok-operatorKeyword,.pr-root .tok-modifier,.pr-root .tok-controlKeyword{color:var(--k)}
.pr-root .tok-string,.pr-root .tok-string2,.pr-root .tok-regexp,.pr-root .tok-character{color:var(--str)}
.pr-root .tok-comment,.pr-root .tok-lineComment,.pr-root .tok-blockComment,.pr-root .tok-meta,.pr-root .tok-docComment{color:var(--c)}
.pr-root .tok-number,.pr-root .tok-bool,.pr-root .tok-null,.pr-root .tok-atom,.pr-root .tok-literal,.pr-root .tok-propertyName{color:var(--n)}
.pr-root .tok-definition{color:var(--f)}
.pr-root .tok-typeName,.pr-root .tok-className,.pr-root .tok-namespace{color:var(--t)}
.pr-root .note,.pr-root .composer{margin:4px 0 6px calc(104px + var(--lane,0px));max-width:min(74ch,calc(100% - 120px));padding:7px 10px;border:1px solid var(--line2);border-radius:6px;background:var(--s1);font-family:var(--ui);font-size:13px;white-space:normal;line-height:1.45}
.pr-root .note.sent{opacity:.7}
.pr-root .note-h{font-size:12px;font-weight:600;color:var(--fg2);margin-bottom:2px;display:flex;gap:8px}
.pr-root .composer textarea{display:block;width:100%;min-height:60px;resize:vertical}
.pr-root .crow{display:flex;gap:8px;margin-top:7px}
.pr-root .find{display:flex;gap:8px;align-items:center;margin-bottom:10px}
.pr-root .find input{flex:1;font-family:var(--mono);font-size:12px}

.pr-root .sy{padding:12px 14px 2px}
.pr-root .sy-name{font:600 15px/1.3 var(--mono);word-break:break-all}
.pr-root .sy-tags{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
.pr-root .sig{margin:10px 0 0;padding:6px 10px;border-radius:0 6px 6px 0;box-shadow:inset 2px 0 0 var(--accent2);background:var(--s1);font:var(--code-size)/var(--code-line) var(--mono);white-space:pre-wrap;overflow-wrap:anywhere;max-height:12em;overflow:auto}
.pr-root .doc{margin:8px 0 0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5;max-width:72ch;color:var(--fg2);max-height:9em;overflow:auto}
.pr-root .srv .why td{border-top:0;padding-top:0;color:var(--fg2);font-size:12px;line-height:1.5}
.pr-root .eg{margin:6px 0 0;padding:10px 12px;border:1px solid var(--line);border-radius:6px;background:var(--s1);font:12px/1.5 var(--mono);overflow:auto;white-space:pre}
.pr-root ul.plain{margin:4px 0 0;padding-left:18px}
.pr-root .small{font-size:12px;line-height:1.5}
.pr-root .sheet details summary{cursor:pointer;font-size:12px;font-weight:600;color:var(--fg2);padding:8px 0 2px}
.pr-root .sec{padding:2px 14px 10px}
.pr-root .sec>h3{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:650;margin:12px 0 6px;padding-top:10px;border-top:1px solid var(--line)}
.pr-root .sec h4{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--fg2);margin:10px 0 2px}
.pr-root .sec .n{color:var(--fg3);font-weight:400}
.pr-root .sec .lead{margin:2px 0 8px;line-height:1.5;max-width:72ch}
.pr-root .btn.on{background:var(--s2);border-color:var(--accent2)}
.pr-root .sy-title{font-size:15px;font-weight:600;line-height:1.35}
.pr-root .sy .sub{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:6px;color:var(--fg2);font-size:12px}
.pr-root .nw{white-space:nowrap}
.pr-root .hist{border-top:1px solid var(--line);padding:6px 0}
.pr-root .hist-h{display:flex;align-items:baseline;gap:8px;min-width:0}
.pr-root .hist-h .subj{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.pr-root .hist.folded .hist-h{opacity:.6}
.pr-root .hist.cur{box-shadow:inset 3px 0 0 var(--accent2);padding-left:9px}
.pr-root .sec .hist summary{padding:2px 0 0;font-weight:400}
.pr-root .hdiff{margin-top:4px;border:1px solid var(--line);border-radius:6px;overflow:auto;background:var(--s0);font:var(--code-size)/var(--code-line) var(--mono)}
.pr-root .hdiff>div{white-space:pre-wrap;overflow-wrap:anywhere;padding:0 8px}
.pr-root .hdiff .ha{background:var(--add-bg)}
.pr-root .hdiff .hd{background:var(--del-bg)}
.pr-root .hdiff .hh{color:var(--fg3)}
.pr-root .msg{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5;max-width:78ch}
.pr-root .cf{display:flex;gap:8px;padding:2px 0;font-size:12px;min-width:0}
.pr-root .cf .fn{min-width:0;font-family:var(--mono)}
.pr-root .sec details summary{cursor:pointer;font-size:12px;font-weight:600;color:var(--fg2);padding:8px 0 2px}
.pr-root .loc{display:block;width:100%;padding:4px 8px;border-radius:6px}
.pr-root button.loc:hover{background:var(--s2)}
.pr-root .loc.open{background:color-mix(in srgb,var(--accent2) 18%,transparent)}
.pr-root .where{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-family:var(--mono);font-size:11.5px;color:var(--fg2)}
.pr-root .txt{display:block;margin-top:1px;font-family:var(--mono);font-size:var(--code-size);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pr-root .pv{margin:6px 0 8px;border:1px solid var(--line);border-radius:6px;overflow:hidden;background:var(--s0)}
.pr-root .box{margin:8px 0;padding:8px 10px;border-radius:6px;font-size:12px;line-height:1.5}
.pr-root .box.warn{background:color-mix(in srgb,var(--warn) 16%,transparent)}
.pr-root .box.info{background:var(--s1);border:1px solid var(--line)}

.pr-root .scrim{position:absolute;inset:0;z-index:60;background:rgba(0,0,0,.45);display:grid;place-items:center;padding:16px}
.pr-root .sheet{width:min(860px,100%);max-height:88%;overflow:auto;background:var(--s0);border:1px solid var(--line2);border-radius:10px;box-shadow:var(--shadow);padding:16px 18px 18px}
.pr-root .sheet-h{display:flex;align-items:center;gap:12px;margin-bottom:8px}
.pr-root .sheet-h h2{font-size:16px;font-weight:650}
.pr-root .sheet h3{font-size:13px;font-weight:600;margin:14px 0 6px}
.pr-root .sheet p{max-width:78ch;line-height:1.55}
.pr-root .rt{width:100%;border-collapse:collapse}
.pr-root .rt td,.pr-root .rt th{padding:4px 8px;border-top:1px solid var(--line);text-align:left;vertical-align:baseline}
.pr-root .rt th{font-size:12px;font-weight:600;color:var(--fg2);border-top:0}
.pr-root .form{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.pr-root .form input[type=text]{flex:1 1 240px;font-family:var(--mono);font-size:12px}
.pr-root .cm{border:1px solid var(--line2);border-radius:8px;padding:8px 10px;margin-bottom:8px}
.pr-root .toast{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);z-index:80;max-width:min(680px,92%);padding:8px 14px;border-radius:8px;background:var(--fg);color:var(--s0);line-height:1.4;box-shadow:var(--shadow)}
.pr-root .empty{padding:40px 20px;color:var(--fg2);text-align:center;line-height:1.6}
@media (prefers-reduced-motion:reduce){.pr-root *{animation:none!important}}
`;
