/** What every platform adapter provides. Adapters live apart from each other and from the rest of the app. */

/** Set to true for a platform only after an upload with an authorized account has been confirmed by that platform. */
export type Capabilities = {
  platform: string;
  verifiedWithRealAccount: boolean;
  scopes: string[];
  privacyOptions: string[];
  /** Choices the person must make on every publication; there is no default. */
  explicitChoices: string[];
  limits: Record<string, string | number>;
  notes: string[];
};

export type PublishRequest = {
  title: string;
  description: string;
  privacy: "private" | "unlisted" | "public";
  madeForKids: boolean;
  /** Whether the content must be flagged as AI-made or synthetic, as chosen by the person at approval. */
  aiGenerated: boolean;
};

export type UploadResult = { videoId: string; url: string; privacy: string | null };

/** Safe to retry only by asking the platform first: the upload may have gone through. */
export class RetryableError extends Error {}
/** The platform refused. Nothing was created. */
export class PermanentError extends Error {}
/** The saved upload session no longer exists, so whether a video was created is unknown. */
export class SessionExpiredError extends Error {}

export interface PlatformAdapter {
  platform: string;
  capabilities: Capabilities;
  /** Interactive sign-in. `onUrl` receives the address the person must open. */
  login(onUrl: (url: string) => void, options?: { timeoutMs?: number; analytics?: boolean }): Promise<{ refreshToken: string; scope: string }>;
  /** Present only when the platform exposes metrics for the owner. Returns only the numbers the platform returned. */
  readonly metricsScope?: string;
  metrics?(input: { accessToken: string; videoId: string }): Promise<Record<string, number>>;
  accessToken(refreshToken: string): Promise<string>;
  revoke(refreshToken: string): Promise<void>;
  upload(input: {
    accessToken: string;
    file: string;
    request: PublishRequest;
    /** A session saved by an earlier attempt: the platform is asked about it before anything is sent. */
    sessionUri?: string | null;
    /** Called with the session as soon as the platform opens it, before the file is sent. */
    onSession: (sessionUri: string, bytesTotal: number) => void | Promise<void>;
  }): Promise<UploadResult>;
}
