// Kept apart from services/notebook so the shell does not load pdf-lib up front
export const NOTEBOOK_ACCEPT = 'application/pdf,.pdf,image/jpeg,image/png';

export const isPdfFile = (file: File) =>
  file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
