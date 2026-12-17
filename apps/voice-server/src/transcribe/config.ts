// One transcription connection and concurrency budget, supplied by wiring (tests supply local transports).
import type { AlertConfig } from "../push/index";
export type CloudSpeechScope = "hybrid" | "mai";
export interface MaiTransport {
  baseUrl: string;
  slots: number;
}
export interface IdentityConfig {
  IDENTITY_SECRET?: string;
  IDENTITY_URL?: string;
}
export interface TranscriptionConfig extends IdentityConfig, AlertConfig {
  LIFE_CLOUD_SPEECH_SCOPE?: CloudSpeechScope;
  // biome-ignore lint/style/useNamingConvention: host environment variable
  LIFE_REMOTE_DICTATION_GRANTED?: "1";
  mai: MaiTransport;
  OPENROUTER_API_KEY?: string;
}
