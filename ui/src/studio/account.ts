import { lazy } from 'react';
import { apiClient } from '../services/apiService';
import { medicalDocumentAPI } from '../services/medicalDocumentAPI';
import type { Snapshot } from './model';

// Only the authenticated app imports these capabilities. The standalone
// entry point has no API client, credential storage, or document editor.
export const accountTools = {
  async load(signal: AbortSignal) {
    const { data } = await apiClient.get<{ data: Snapshot }>('/api/evidence', { signal });
    if (data.data.schema !== 'aide.evidence.v1' || !Array.isArray(data.data.records)) {
      throw new Error('Unexpected snapshot');
    }
    return data.data;
  },
  document: (id: string) => medicalDocumentAPI.get(id),
  Editor: lazy(() => import('../components/health-record-dialogs').then(m => ({ default: m.HealthRecordFormDialog }))),
};
export type AccountTools = typeof accountTools;
