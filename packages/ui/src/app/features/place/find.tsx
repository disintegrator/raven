// Whether find is open in a file, for each file open on the canvas: the header's Find and the / key
// open it in your place, its own Escape and × close it. Kept around the header and the canvas, so
// that both reach it. It lasts as long as the page: a reload, or a link, opens no find.
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

interface Finding {
  open: ReadonlySet<string>;
  set: (path: string, on: boolean) => void;
  /** The field of each file whose find is open, for find asked for again to put the focus back in it. */
  fields: Map<string, HTMLInputElement>;
}

const FindContext = createContext<Finding | undefined>(undefined);

export function FindProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [fields] = useState(() => new Map<string, HTMLInputElement>());
  const set = useCallback((path: string, on: boolean) => {
    setOpen((now) => {
      if (now.has(path) === on) return now;
      const next = new Set(now);
      if (on) next.add(path);
      else next.delete(path);
      return next;
    });
  }, []);
  const value = useMemo(() => ({ open, set, fields }), [open, set, fields]);
  return <FindContext.Provider value={value}>{children}</FindContext.Provider>;
}

/** Find in one file: whether it is open, the way to open it (or go back into its field), and to close it. The ways stay the same from one drawing to the next. */
export function useFind(path: string | undefined) {
  const { open, set, fields } = useContext(FindContext)!;
  const ways = useMemo(
    () => ({
      show: () => {
        if (!path) return;
        const field = fields.get(path);
        if (field) field.focus();
        else set(path, true);
      },
      close: () => {
        if (path) set(path, false);
      },
      /** The field, as it arrives and goes. */
      field: (el: HTMLInputElement | null) => {
        if (!path) return;
        if (el) fields.set(path, el);
        else fields.delete(path);
      },
    }),
    [path, set, fields],
  );
  return { open: !!path && open.has(path), ...ways };
}
