import { create } from 'zustand';

export type ThumbnailStatus = 'queued' | 'failed';

interface ThumbnailState {
  revisions: Record<string, number>;
  status: Record<string, ThumbnailStatus>;
  setRevision: (fileId: string, revision: number) => void;
  setStatus: (fileId: string, status: ThumbnailStatus) => void;
  reset: () => void;
}

export const useThumbnailStore = create<ThumbnailState>(set => ({
  revisions: {},
  status: {},

  setRevision: (fileId, revision) =>
    set(state => {
      const status = { ...state.status };
      delete status[fileId];
      return { revisions: { ...state.revisions, [fileId]: revision }, status };
    }),

  setStatus: (fileId, status) => set(state => ({ status: { ...state.status, [fileId]: status } })),

  reset: () => set({ revisions: {}, status: {} }),
}));
