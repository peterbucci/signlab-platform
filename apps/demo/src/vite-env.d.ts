/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly SIGNLAB_COMPARISONS?: readonly string[];
  readonly SIGNLAB_EXPERIMENTAL_SHA256?: string;
  readonly SIGNLAB_EXPERIMENTAL_BYTES?: string;
  readonly SIGNLAB_HAND_ONLY?: boolean;
  readonly SIGNLAB_PROFILE?: boolean;
  readonly SIGNLAB_BENCHMARK?: boolean;
  readonly VITE_SIGNLAB_MODEL_BUNDLE_URL?: string;
  readonly VITE_SIGNLAB_TRUSTED_MODEL_MANIFEST_SHA256?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
