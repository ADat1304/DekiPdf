import type { AnnotationItem } from '../../types/erd';

type ScanState = Pick<AnnotationItem, 'is_flagged' | 'in_deck' | 'last_extracted_at' | 'updated_at'>;

/** Changing a scanned note, or turning its flag off and on, asks for another scan. */
export const isChangedSinceScan = (a: ScanState): boolean =>
  a.last_extracted_at !== null && a.updated_at > a.last_extracted_at;

/** A note whose card is in a deck is done: a scan would keep that card anyway. */
export const needsScan = (a: ScanState): boolean =>
  a.is_flagged && !a.in_deck && (a.last_extracted_at === null || isChangedSinceScan(a));
