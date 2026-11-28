// A control whose value is kept in the page's address shows what was chosen at once, while the
// address catches up: going to a new address takes a moment, and a control shown its old value in
// the meantime would jump back to it.
import { useState } from 'react';

export function usePending<T>(value: T, commit: (next: T) => Promise<unknown>): [shown: T, choose: (next: T) => void] {
  const [chosen, setChosen] = useState<{ value: T } | null>(null);
  const choose = (next: T) => {
    setChosen({ value: next });
    void commit(next).finally(() => setChosen(null));
  };
  return [chosen ? chosen.value : value, choose];
}
