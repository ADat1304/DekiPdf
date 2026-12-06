import Dexie, { type Table } from 'dexie';
import type {
  AnnotationItem,
  ExportPreset,
  ExtractionApiResponse,
  ExtractionBatch,
  FlashcardDraft,
  PdfDocument,
} from '../types/erd';

export class DekiPdfDB extends Dexie {
  pdf_documents!: Table<PdfDocument, string>;
  annotation_items!: Table<AnnotationItem, string>;
  extraction_batches!: Table<ExtractionBatch, string>;
  flashcard_drafts!: Table<FlashcardDraft, string>;
  export_presets!: Table<ExportPreset, string>;

  constructor() {
    super('DekiPdfDB');
    this.version(1).stores({
      pdf_documents: 'id, &file_hash, last_opened_at, last_export_preset_id',
      annotation_items: 'id, document_id, [document_id+is_flagged], [document_id+page_number], updated_at',
      extraction_batches: 'id, document_id, [document_id+created_at]',
      flashcard_drafts: 'id, document_id, batch_id, annotation_id, [document_id+review_status+sort_order]',
      export_presets: 'id, is_default, updated_at',
    });
  }
}

export const db = new DekiPdfDB();

export const DEFAULT_PRESETS: ExportPreset[] = [
  {
    id: 'preset-quizlet-tab',
    name: 'Quizlet (Tab / Xuống dòng)',
    export_format: 'txt',
    term_def_delimiter: '\t',
    card_delimiter: '\n',
    include_header: false,
    escape_strategy: 'replace',
    is_default: true,
    updated_at: new Date().toISOString(),
  },
  {
    id: 'preset-xlsx-standard',
    name: 'Excel Chuẩn (.xlsx)',
    export_format: 'xlsx',
    term_def_delimiter: '\t',
    card_delimiter: '\n',
    include_header: true,
    escape_strategy: 'quote',
    is_default: false,
    updated_at: new Date().toISOString(),
  },
  {
    id: 'preset-anki-semicolon',
    name: 'Anki / Text (Chấm phẩy ;)',
    export_format: 'txt',
    term_def_delimiter: ';',
    card_delimiter: '\n',
    include_header: false,
    escape_strategy: 'quote',
    is_default: false,
    updated_at: new Date().toISOString(),
  },
  {
    id: 'preset-csv-standard',
    name: 'CSV Phẩy (Excel UTF-8)',
    export_format: 'csv',
    term_def_delimiter: ',',
    card_delimiter: '\n',
    include_header: true,
    escape_strategy: 'quote',
    is_default: false,
    updated_at: new Date().toISOString(),
  },
];

export async function ensureDefaultPresets(): Promise<ExportPreset[]> {
  const existing = await db.export_presets.toArray();
  if (existing.length === 0) {
    await db.export_presets.bulkAdd(DEFAULT_PRESETS);
    return DEFAULT_PRESETS;
  }
  return existing;
}

export async function computeSha256(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function upsertPdfDocument(params: {
  fileHash: string;
  fileName: string;
  fileSizeBytes: number;
  totalPages: number;
  hasTextLayer: boolean;
}): Promise<{ doc: PdfDocument; isRestored: boolean }> {
  const now = new Date().toISOString();
  const existing = await db.pdf_documents.where('file_hash').equals(params.fileHash).first();
  if (existing) {
    const updated: PdfDocument = {
      ...existing,
      total_pages: params.totalPages,
      has_text_layer: params.hasTextLayer,
      last_opened_at: now,
    };
    await db.pdf_documents.put(updated);
    return { doc: updated, isRestored: true };
  }

  const created: PdfDocument = {
    id: crypto.randomUUID(),
    file_hash: params.fileHash,
    file_name: params.fileName,
    title: params.fileName.replace(/\.pdf$/i, ''),
    file_size_bytes: params.fileSizeBytes,
    total_pages: params.totalPages,
    has_text_layer: params.hasTextLayer,
    last_export_preset_id: 'preset-quizlet-tab',
    created_at: now,
    last_opened_at: now,
  };
  await db.pdf_documents.add(created);
  return { doc: created, isRestored: false };
}

export async function saveExtractionResult(params: {
  documentId: string;
  scannedAnnotationIds: string[];
  response: ExtractionApiResponse;
  preserveEdited: boolean;
}): Promise<{ batch: ExtractionBatch; addedCount: number; skippedEditedCount: number }> {
  const now = new Date().toISOString();
  const batch: ExtractionBatch = {
    id: params.response.batch_id,
    document_id: params.documentId,
    ai_model: params.response.ai_model,
    prompt_version: params.response.prompt_version,
    flagged_count: params.response.flagged_count,
    status: params.response.status,
    error_message: params.response.error_message,
    created_at: now,
    completed_at: now,
  };

  let addedCount = 0;
  let skippedEditedCount = 0;

  await db.transaction(
    'rw',
    [db.extraction_batches, db.flashcard_drafts, db.annotation_items],
    async () => {
      await db.extraction_batches.put(batch);
      if (params.response.status === 'failed') {
        return;
      }

      const existingDrafts = await db.flashcard_drafts
        .where('document_id')
        .equals(params.documentId)
        .toArray();

      const activeDrafts = existingDrafts.filter((d) => d.review_status !== 'superseded');
      let maxOrder = activeDrafts.reduce((max, d) => Math.max(max, d.sort_order), 0);

      const editedAnnotationIds = new Set(
        activeDrafts
          .filter((d) => d.review_status === 'edited' && d.annotation_id)
          .map((d) => d.annotation_id as string),
      );

      // Supersede old draft cards for re-scanned annotations
      const draftsToSupersede = activeDrafts.filter((d) => {
        if (!d.annotation_id || !params.scannedAnnotationIds.includes(d.annotation_id)) {
          return false;
        }
        if (params.preserveEdited && d.review_status === 'edited') {
          return false;
        }
        return true;
      });

      for (const oldDraft of draftsToSupersede) {
        await db.flashcard_drafts.update(oldDraft.id, {
          review_status: 'superseded',
          updated_at: now,
        });
      }

      const newDrafts: FlashcardDraft[] = [];
      for (const item of params.response.drafts) {
        if (params.preserveEdited && editedAnnotationIds.has(item.annotation_id)) {
          skippedEditedCount += 1;
          continue;
        }
        maxOrder += 1;
        newDrafts.push({
          id: crypto.randomUUID(),
          document_id: params.documentId,
          batch_id: batch.id,
          annotation_id: item.annotation_id,
          term: item.term,
          definition: item.definition,
          page_number: item.page_number,
          source_type: item.source_type,
          is_selected: true,
          review_status: 'draft',
          sort_order: maxOrder,
          created_at: now,
          updated_at: now,
        });
      }

      if (newDrafts.length > 0) {
        await db.flashcard_drafts.bulkAdd(newDrafts);
      }
      addedCount = newDrafts.length;

      // Update last_extracted_at on scanned annotations
      for (const annId of params.scannedAnnotationIds) {
        await db.annotation_items.update(annId, { last_extracted_at: now });
      }
    },
  );

  return { batch, addedCount, skippedEditedCount };
}
