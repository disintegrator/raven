// Where the review's answer stands, asked every few seconds: commands start and stop waiting for it
// on their own. Only on a host where a command can ask for it.
import { useQuery } from '@tanstack/react-query';
import { useReviewContext } from '../../data/context.ts';
import { answerQuery } from '../../data/queries.ts';

const EVERY_MS = 3000;

/** The answer's standing. Only one part asks with `watch`: the bar under the header, which is always there. */
export function useAnswer(watch = false) {
  const { client } = useReviewContext();
  return useQuery({ ...answerQuery(client), refetchInterval: watch ? EVERY_MS : false });
}
