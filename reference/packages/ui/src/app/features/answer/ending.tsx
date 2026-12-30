// The review has been answered, and its host has gone with the answer: the screen says what
// happened, and nothing more is asked of the host or offered to press.
import * as stylex from '@stylexjs/stylex';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { color, font } from '../../theme/tokens.stylex.ts';

interface Ended {
  title: string;
  text: string;
}

const EndContext = createContext<(ended: Ended) => void>(() => {});

/** What a part calls when the review has ended. */
export const useEnd = () => useContext(EndContext);

/** The review's screen until the review ends, and then what became of it. */
export function Ending({ children }: { children: ReactNode }) {
  const [ended, setEnded] = useState<Ended | null>(null);
  if (ended) {
    return (
      <div role="status" data-ended="" {...stylex.props(styles.ended)}>
        <h1 {...stylex.props(styles.title)}>{ended.title}</h1>
        <p>{ended.text}</p>
        <p {...stylex.props(styles.muted)}>You can close this tab.</p>
      </div>
    );
  }
  return <EndContext.Provider value={setEnded}>{children}</EndContext.Provider>;
}

const styles = stylex.create({
  ended: {
    gridRow: '1 / -1',
    alignSelf: 'center',
    justifySelf: 'center',
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    width: '100%',
    maxWidth: '60ch',
    padding: 24,
    lineHeight: 1.55,
  },
  title: { fontSize: `calc(${font.size} + 7px)`, fontWeight: 650, lineHeight: 1.3 },
  muted: { color: color.textMuted },
});
