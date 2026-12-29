import { useOutletContext } from 'react-router';
import type { DocumentSummary, VocabFolderWithProgress } from '../../types/erd';

/** 'error' only while nothing has loaded yet; a failed refresh keeps what is shown. */
export type StudyLoadStatus = 'loading' | 'ready' | 'error';

export interface StudyOutletContext {
  folders: VocabFolderWithProgress[];
  status: StudyLoadStatus;
  pdfDocsForImport: DocumentSummary[];
  refreshFolders: () => Promise<void>;
}

export function useStudyContext(): StudyOutletContext {
  return useOutletContext<StudyOutletContext>();
}
