// Find in the file that is open: what to look for, how many lines have it, and the way from one to
// the next. Enter goes to the next line found, Shift+Enter to the one before, Escape closes.
import * as stylex from '@stylexjs/stylex';
import { Input } from '@ui-sdk/react/input';
import { useCallback, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { color, control, font } from '../../theme/tokens.stylex.ts';

export interface FindBarProps {
  /** What was last looked for. */
  query: string;
  /** The line found that is shown, from 0, of `hits`. */
  at: number;
  hits: number;
  /** The field as it arrives and goes, for find asked for again to put the focus back in it. */
  field: (el: HTMLInputElement | null) => void;
  onFind: (query: string, by: 1 | -1) => void;
  onClose: () => void;
}

export function FindBar({ query, at, hits, field, onFind, onClose }: FindBarProps) {
  const [text, setText] = useState(query);
  // The field takes the focus as it opens.
  const arrive = useCallback(
    (el: HTMLInputElement | null) => {
      field(el);
      el?.focus();
    },
    [field],
  );
  return (
    <div role="search" aria-label="Find in this file" {...stylex.props(styles.bar)}>
      <Input
        ref={arrive}
        type="text"
        value={text}
        onValueChange={(next) => setText(next)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onFind(text, e.shiftKey ? -1 : 1);
          }
          // Escape is find's alone: the canvas does not go back to your place for it.
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
        placeholder="Find in this file"
        aria-label="Find in this file"
        autoComplete="off"
        spellCheck={false}
        {...stylex.props(styles.input)}
      />
      <span aria-live="polite" {...stylex.props(styles.count)}>
        {hits ? `${at + 1} of ${hits}` : query ? 'No matches' : ''}
      </span>
      <Button size="small" onClick={() => onFind(text, -1)}>
        Previous
      </Button>
      <Button size="small" onClick={() => onFind(text, 1)}>
        Next
      </Button>
      <Button look="link" title="Close find" aria-label="Close find" onClick={onClose} style={styles.close}>
        ×
      </Button>
    </div>
  );
}

const styles = stylex.create({
  bar: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  input: {
    flexGrow: 1,
    minWidth: 0,
    paddingBlock: 5,
    paddingInline: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    borderRadius: control.radius,
    backgroundColor: color.surface1,
    color: color.text,
    fontFamily: font.mono,
    fontSize: font.codeSize,
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  count: { color: color.textMuted, fontFamily: font.mono, fontSize: font.tiny, whiteSpace: 'nowrap' },
  close: {
    display: 'inline-grid',
    placeItems: 'center',
    width: control.smallHeight,
    height: control.smallHeight,
    borderRadius: control.radius,
    color: { default: color.textMuted, ':hover': color.text },
    backgroundColor: { default: 'transparent', ':hover': color.surface2 },
    fontSize: `calc(${font.small} + 4px)`,
    textDecorationLine: 'none',
  },
});
