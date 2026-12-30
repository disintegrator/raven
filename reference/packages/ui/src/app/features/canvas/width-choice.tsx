// A pane's three widths, in its header: half the view, two thirds of it, all of it. w goes through
// them. Where only one pane fits beside the outline, every pane is as wide as it can be, and there is
// nothing to choose.
import { sameSize, SIZES } from '../../../model/canvas.ts';
import { Segmented } from '../../components/segmented.tsx';

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const CHOICES = SIZES.map((s) => ({ value: s.short, label: s.short, name: capital(s.much), hint: `As wide as ${s.much} (w goes through the three widths)` }));

/** `of` names the pane, so that each pane's choice has a name of its own. */
export function WidthChoice({ of, width, onChoose }: { of: string; width: number; onChoose: (width: number) => void }) {
  const value = SIZES.find((s) => sameSize(s.width, width))?.short ?? '1/2';
  return (
    <span data-widths="">
      <Segmented label={`Width of ${of}`} size="small" mono value={value} onChange={(next) => onChoose(SIZES.find((s) => s.short === next)!.width)} choices={CHOICES} />
    </span>
  );
}
