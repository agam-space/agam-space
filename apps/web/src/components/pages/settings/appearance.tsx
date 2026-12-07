'use client';

import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ThemeService, type ThemePalette } from '@/services/theme.service';

const THEMES: Array<{
  id: ThemePalette;
  name: string;
  desc: string;
  swatches: string[];
}> = [
  {
    id: 'default',
    name: 'Default',
    desc: 'The original Agam Space look.',
    swatches: ['#0f172a', '#1e293b', '#f8fafc'],
  },
  {
    id: 'nebula',
    name: 'Nebula',
    desc: 'Neutral charcoal with amethyst and gold accents.',
    swatches: ['#151515', '#9b6cf0', '#e8b04b'],
  },
];

export function AppearanceSettingsSection() {
  const [palette, setPalette] = useState<ThemePalette>('default');

  useEffect(() => {
    setPalette(ThemeService.getStoredPalette());
  }, []);

  const select = (id: ThemePalette) => {
    setPalette(id);
    ThemeService.setPalette(id);
  };

  return (
    <div className='space-y-6'>
      <h2 className='text-xl font-semibold'>Appearance</h2>

      <div className='grid gap-4 sm:grid-cols-2'>
        {THEMES.map(theme => (
          <button
            key={theme.id}
            type='button'
            onClick={() => select(theme.id)}
            className={cn(
              'border rounded-xl p-4 text-left transition-colors',
              palette === theme.id
                ? 'border-primary ring-2 ring-ring/40'
                : 'hover:border-muted-foreground/40'
            )}
          >
            <div className='flex items-center justify-between'>
              <span className='font-medium'>{theme.name}</span>
              {palette === theme.id && <Check className='w-4 h-4 text-primary' />}
            </div>
            <p className='text-sm text-muted-foreground mt-1'>{theme.desc}</p>
            <div className='flex gap-2 mt-3'>
              {theme.swatches.map((c, i) => (
                <span
                  key={i}
                  className='w-8 h-8 rounded-lg border border-border'
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </button>
        ))}
      </div>

      <p className='text-sm text-muted-foreground'>
        Light / dark / system is toggled from the top bar. Nebula applies to dark mode.
      </p>
    </div>
  );
}
