// Every key of the app, named. A part registers the ones it acts on (useHotkey), and a list of
// them all can be drawn from here.
import { defineAppHotkeys } from '@tanstack/react-hotkeys';

export const appHotkeys = defineAppHotkeys({
  'file.next': { hotkey: 'J', meta: { name: 'Next file' } },
  'file.previous': { hotkey: 'K', meta: { name: 'Previous file' } },
  'file.viewed': { hotkey: 'V', meta: { name: 'Mark this file as viewed' } },
  'file.whole': { hotkey: 'F', meta: { name: 'The diff or the whole file' } },
  'file.find': { hotkey: '/', meta: { name: 'Find in this file' } },
  'outline.mode': { hotkey: 'T', meta: { name: 'Outline or files' } },
  'rules.open': { hotkey: 'R', meta: { name: 'Rules for generated files' } },
  // The canvas: the panes of the tree you work in, the lines of inquiry, the map.
  'pane.back': { hotkey: 'H', meta: { name: 'The pane this one was opened from' } },
  'pane.on': { hotkey: 'L', meta: { name: 'On along the line of inquiry in view' } },
  'lane.next': { hotkey: 'Shift+J', meta: { name: 'The line of inquiry below' } },
  'lane.previous': { hotkey: 'Shift+K', meta: { name: 'The line of inquiry above' } },
  'map.toggle': { hotkey: 'M', meta: { name: 'Every line of inquiry at once' } },
  'map.leave': { hotkey: 'Enter', meta: { name: 'Back from the map to the pane in focus' } },
  'pane.close': { hotkey: 'X', meta: { name: 'Close this pane' } },
  'pane.closeBranch': { hotkey: 'Shift+X', meta: { name: 'Close this pane and the panes opened from it' } },
  'pane.width': { hotkey: 'W', meta: { name: 'The next width of this pane' } },
  'outline.toggle': { hotkey: 'O', meta: { name: 'Show or hide the outline' } },
  'canvas.home': { hotkey: 'Escape', meta: { name: 'Back to my place' } },
});

declare module '@tanstack/react-hotkeys' {
  interface Register {
    appHotkeys: typeof appHotkeys;
  }
}
