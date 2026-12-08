import { useOutletContext } from 'react-router';
import type { DocumentSummary, StudyOverview, VocabFolderWithProgress } from '../../types/erd';

export interface StudyOutletContext {
  overview: StudyOverview | null;
  folders: VocabFolderWithProgress[];
  pdfDocsForImport: DocumentSummary[];
  refreshFolders: () => Promise<void>;
}

export function useStudyContext(): StudyOutletContext {
  return useOutletContext<StudyOutletContext>();
}
