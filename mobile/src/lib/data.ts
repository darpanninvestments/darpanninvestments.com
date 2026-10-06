import { useQuery, useQueryClient } from '@tanstack/react-query';

import { api, type Row } from './api';
import { useAuth } from './auth';

export type Meta = {
  statuses: { id: number; name: string; color: string; category: string; requires_reason: boolean; sub_statuses: { id: number; name: string }[] }[];
  sources: { id: number; name: string }[];
  projects: { id: number; name: string }[];
  users: { id: number; name: string }[];
  companies: { id: number; name: string }[];
  lookups: Record<string, { id: number; name: string; value: string }[]>;
  templates: { id: number; name: string; channel: string; subject?: string; body: string }[];
};

/** Dropdown data (statuses, sources, projects, …) – cached for 5 minutes. */
export function useMeta() {
  const { status } = useAuth();
  return useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/api/meta'), enabled: status === 'signedIn', staleTime: 5 * 60_000 });
}

/** Refresh everything that a lead change can affect. */
export function useInvalidateLeads() {
  const qc = useQueryClient();
  return () => ['leads', 'lead', 'timeline', 'followups', 'followup-counters', 'dashboard', 'schedule', 'notifications']
    .forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

export function fillTemplate(tpl: string, vars: Record<string, string | undefined | null>): string {
  return tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}

export type { Row };
