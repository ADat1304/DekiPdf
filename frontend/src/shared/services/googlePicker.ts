import type { GdrivePickerToken } from '../api/authApi';

interface GooglePickerDoc {
  id: string;
  name?: string;
  mimeType?: string;
}

interface GooglePickerCallbackData {
  action: string;
  docs?: GooglePickerDoc[];
}

interface GooglePickerApi {
  Action: { PICKED: string; CANCEL: string };
  Feature: { MULTISELECT_ENABLED: string; NAV_HIDDEN: string };
  ViewId: { DOCS: string; FOLDERS: string };
  DocsView: new (viewId?: string) => {
    setIncludeFolders: (v: boolean) => unknown;
    setSelectFolderEnabled: (v: boolean) => unknown;
    setMimeTypes: (mimeTypes: string) => unknown;
    setMode: (mode: string) => unknown;
    setParent: (parentId: string) => unknown;
  };
  DocsViewMode: { LIST: string; GRID: string };
  PickerBuilder: new () => {
    setTitle: (title: string) => unknown;
    setDeveloperKey: (key: string) => unknown;
    setAppId: (appId: string) => unknown;
    setOAuthToken: (token: string) => unknown;
    setLocale: (locale: string) => unknown;
    enableFeature: (feature: string) => unknown;
    addView: (view: unknown) => unknown;
    setCallback: (cb: (data: GooglePickerCallbackData) => void) => unknown;
    build: () => { setVisible: (visible: boolean) => void };
  };
}

interface GooglePickerWindow {
  gapi?: {
    load: (name: string, options: { callback: () => void; onerror?: () => void }) => void;
  };
  google?: {
    picker?: GooglePickerApi;
  };
}

function getPickerWin(): GooglePickerWindow {
  return window as unknown as GooglePickerWindow;
}

let pickerLoadPromise: Promise<void> | null = null;

function loadGooglePickerApi(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Picker chỉ chạy trên trình duyệt.'));
  }
  if (getPickerWin().google?.picker) return Promise.resolve();
  if (pickerLoadPromise) return pickerLoadPromise;

  pickerLoadPromise = new Promise<void>((resolve, reject) => {
    const loadPickerModule = () => {
      const gapi = getPickerWin().gapi;
      if (!gapi) {
        reject(new Error('Không tải được Google API script.'));
        return;
      }
      gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => reject(new Error('Không thể khởi tạo Google Picker module.')),
      });
    };

    if (getPickerWin().gapi) {
      loadPickerModule();
      return;
    }

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://apis.google.com/js/api.js"]',
    );
    if (existing) {
      existing.addEventListener('load', loadPickerModule, { once: true });
      existing.addEventListener('error', () => reject(new Error('Lỗi tải Google API script.')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = loadPickerModule;
    script.onerror = () => reject(new Error('Không thể tải https://apis.google.com/js/api.js'));
    document.head.appendChild(script);
  });

  return pickerLoadPromise;
}

export interface DrivePdfPickerResult {
  fileIds: string[];
  folderId: string | null;
}

/**
 * Open Google Drive Picker so user can navigate into any folder and select
 * one or more PDF files (or pick a folder) while keeping the non-sensitive `drive.file` scope.
 */
export async function openDrivePdfPicker(
  tokenConfig: GdrivePickerToken,
): Promise<DrivePdfPickerResult | null> {
  await loadGooglePickerApi();
  const picker = getPickerWin().google?.picker;
  if (!picker) throw new Error('Google Picker chưa sẵn sàng.');

  return new Promise<DrivePdfPickerResult | null>((resolve) => {
    const pdfView = new picker.DocsView(picker.ViewId.DOCS);
    pdfView.setIncludeFolders(true);
    pdfView.setSelectFolderEnabled(false);
    pdfView.setMimeTypes(
      'application/pdf,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    pdfView.setMode(picker.DocsViewMode.LIST);

    const folderView = new picker.DocsView(picker.ViewId.FOLDERS);
    folderView.setIncludeFolders(true);
    folderView.setSelectFolderEnabled(true);
    folderView.setMimeTypes('application/vnd.google-apps.folder');

    const builder = new picker.PickerBuilder();
    builder.setTitle('Chọn file PDF, Flashcard (.json/.xlsx) hoặc thư mục từ Google Drive');
    builder.setDeveloperKey(tokenConfig.developer_key);
    if (tokenConfig.app_id) {
      builder.setAppId(tokenConfig.app_id);
    }
    builder.setOAuthToken(tokenConfig.access_token);
    builder.setLocale('vi');
    builder.enableFeature(picker.Feature.MULTISELECT_ENABLED);
    builder.addView(pdfView);
    builder.addView(folderView);
    builder.setCallback((data: GooglePickerCallbackData) => {
      if (data.action === picker.Action.CANCEL) {
        resolve(null);
        return;
      }
      if (data.action === picker.Action.PICKED) {
        const docs = data.docs || [];
        const fileIds: string[] = [];
        let folderId: string | null = null;
        for (const d of docs) {
          if (d.mimeType === 'application/vnd.google-apps.folder') {
            folderId = d.id;
          } else if (d.id) {
            fileIds.push(d.id);
          }
        }
        resolve({ fileIds, folderId });
      }
    });

    builder.build().setVisible(true);
  });
}

/**
 * Open Google Drive Picker in Folder-only mode so user can choose a root sync folder.
 */
export async function openDriveFolderPicker(
  tokenConfig: GdrivePickerToken,
): Promise<{ id: string; name: string } | null> {
  await loadGooglePickerApi();
  const picker = getPickerWin().google?.picker;
  if (!picker) throw new Error('Google Picker chưa sẵn sàng.');

  return new Promise<{ id: string; name: string } | null>((resolve) => {
    const folderView = new picker.DocsView(picker.ViewId.FOLDERS);
    folderView.setIncludeFolders(true);
    folderView.setSelectFolderEnabled(true);
    folderView.setMimeTypes('application/vnd.google-apps.folder');

    const builder = new picker.PickerBuilder();
    builder.setTitle('Chọn thư mục gốc lưu trữ DekiPdf trên Google Drive');
    builder.setDeveloperKey(tokenConfig.developer_key);
    if (tokenConfig.app_id) {
      builder.setAppId(tokenConfig.app_id);
    }
    builder.setOAuthToken(tokenConfig.access_token);
    builder.setLocale('vi');
    builder.addView(folderView);
    builder.setCallback((data: GooglePickerCallbackData) => {
      if (data.action === picker.Action.CANCEL) {
        resolve(null);
        return;
      }
      if (data.action === picker.Action.PICKED) {
        const chosen = (data.docs || [])[0];
        if (chosen?.id) {
          resolve({ id: chosen.id, name: chosen.name || chosen.id });
        } else {
          resolve(null);
        }
      }
    });

    builder.build().setVisible(true);
  });
}
