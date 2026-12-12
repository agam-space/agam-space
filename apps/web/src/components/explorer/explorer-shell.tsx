'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { useAccessBootstrap } from '@/hooks/useAccessBootstrap';
import { ExplorerPage } from '@/components/explorer/explorer-page';

export default function ExplorerShell() {
  const status = useAccessBootstrap('unlocked');

  const router = useRouter();
  const [folderId, setFolderId] = useState<string | null>(null);

  useEffect(() => {
    if (!router.isReady || status !== 'ready') return;

    const raw = router.query.folderId;
    const maybeId = Array.isArray(raw) ? raw.join('/') : (raw ?? '');
    const nextFolderId = maybeId || 'root';

    setFolderId(prev => (prev === nextFolderId ? prev : nextFolderId));
  }, [router.isReady, router.query.folderId, status]);

  if (!folderId) return null; // or loading spinner

  return <ExplorerPage folderId={folderId} />;
}
