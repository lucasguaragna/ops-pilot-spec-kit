/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The default API address baked in at build time; the engineer can change it in settings. */
  readonly VITE_OPSPILOT_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
