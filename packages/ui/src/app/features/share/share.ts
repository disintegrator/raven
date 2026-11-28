// Making the file that holds the review as it stands, to hand to somebody, and saving it on this
// machine. From a copy of somebody's review, the copy is saved with the reader's comments in it.
import { useMutation } from '@tanstack/react-query';
import { useSay } from '../../components/toast.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';

/** Saves a file to the reader's machine, through a link that is pressed and gone. */
function download(host: HTMLElement, name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/html' }));
  const link = host.ownerDocument.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  host.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Undefined where the host cannot make the file. */
export function useShare(): (() => Promise<void>) | undefined {
  const { client, host, canvas } = useReviewContext();
  const { change, review } = useChange();
  const say = useSay();
  const live = !client.shared;
  const share = useMutation({
    mutationFn: async () => {
      say(live ? 'Making the file: reading every shown file and each pane on the canvas.' : 'Saving a copy.');
      // The file carries the canvas as it is now, not as it was last saved.
      await canvas.save();
      return client.share!(change.id);
    },
    onSuccess: ({ name, html }) => {
      download(host, name, html);
      const own = review.comments.filter((c) => !c.sent).length;
      say(
        live
          ? `Saved ${name}. It holds the code this review shows, so send it only to those who may read that code.`
          : `Saved ${name}${own ? ` with your ${own} comment${own === 1 ? '' : 's'}` : ''}. Send it back to whoever shared this review.`,
      );
    },
    onError: (error) => say(`The file could not be made: ${error instanceof Error ? error.message : String(error)}`),
  });
  if (!client.share) return undefined;
  // Once at a time: a press while the file is being made does nothing.
  return () => (share.isPending ? Promise.resolve() : share.mutateAsync().then(() => {}, () => {}));
}
