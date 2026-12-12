import type { SearchResult } from '@agam-space/client';
import { create } from 'zustand';

export type SearchStatus = 'idle' | 'locked' | 'building' | 'ready' | 'error';

export interface SearchProgress {
  done: number;
  total: number;
}

interface SearchState {
  open: boolean;
  query: string;
  results: SearchResult[];
  status: SearchStatus;
  progress: SearchProgress;
  error: string | null;

  setOpen: (open: boolean) => void;
  setQuery: (query: string) => void;
  setResults: (results: SearchResult[]) => void;
  setStatus: (status: SearchStatus) => void;
  setProgress: (progress: SearchProgress) => void;
  setError: (error: string | null) => void;
  reset: () => void;
}

const initialState = {
  open: false,
  query: '',
  results: [] as SearchResult[],
  status: 'idle' as SearchStatus,
  progress: { done: 0, total: 0 },
  error: null,
};

export const useSearchStore = create<SearchState>(set => ({
  ...initialState,

  setOpen: open => set({ open }),
  setQuery: query => set({ query }),
  setResults: results => set({ results }),
  setStatus: status => set({ status }),
  setProgress: progress => set({ progress }),
  setError: error => set({ error }),

  reset: () => set({ ...initialState, results: [], progress: { done: 0, total: 0 } }),
}));
