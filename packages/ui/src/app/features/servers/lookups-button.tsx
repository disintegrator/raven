// The header's word on lookups: precise, loading, or text search, with why when the pointer rests on
// it. It opens the sheet about the language servers.
import { getRouteApi } from '@tanstack/react-router';
import { lookupsInWords } from '../../../model/servers.ts';
import { Button } from '../../components/button.tsx';
import { Tag } from '../../components/tag.tsx';
import { useServers } from './watch.ts';

const route = getRouteApi('/');

export function LookupsButton() {
  const { sheet } = route.useSearch();
  const navigate = route.useNavigate();
  const { data, refetch } = useServers({ sheetOpen: sheet === 'servers' });
  const { text, tone, why } = lookupsInWords(data);
  return (
    <Button
      onClick={() => {
        void refetch();
        void navigate({ search: (s) => ({ ...s, sheet: 'servers' as const }) });
      }}
    >
      Lookups
      <Tag small tone={tone} title={why}>
        {text}
      </Tag>
    </Button>
  );
}
