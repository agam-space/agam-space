'use client';

import { SearchX } from 'lucide-react';
import { Button } from '@/components/ui/button';

type Props = {
  query: string;
  onClear: () => void;
};

export function EmptySearchResults({ query, onClear }: Props) {
  return (
    <div className='flex flex-col items-center justify-center py-20 text-center text-muted-foreground'>
      <SearchX className='w-12 h-12 mb-4 text-muted' />
      <h2 className='text-lg font-semibold text-foreground'>No matches</h2>
      <p className='mb-4 text-sm'>
        Nothing here matches <span className='font-medium text-foreground'>{query}</span>.
      </p>
      <Button variant='outline' size='sm' onClick={onClear}>
        Clear filter
      </Button>
    </div>
  );
}
