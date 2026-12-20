/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_ONESIGNAL_APP_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  google?: {
    accounts?: {
      id?: {
        initialize: (opts: {
          client_id: string;
          callback: (response: { credential?: string }) => void;
        }) => void;
        renderButton: (
          parent: HTMLElement,
          options: {
            theme?: string;
            size?: string;
            width?: number;
            text?: string;
            shape?: string;
            locale?: string;
          },
        ) => void;
      };
    };
  };
}

interface Window {
  google?: {
    accounts?: {
      id?: {
        initialize: (opts: {
          client_id: string;
          callback: (response: { credential?: string }) => void;
        }) => void;
        renderButton: (
          parent: HTMLElement,
          options: {
            theme?: string;
            size?: string;
            width?: number;
            text?: string;
            shape?: string;
            locale?: string;
          },
        ) => void;
      };
    };
  };
}
