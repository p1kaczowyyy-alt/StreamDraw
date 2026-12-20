export type GiveawayAnimation = "wheel" | "case";

export type ConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "ended"
  | "error";

export interface PublicApiError {
  code: string;
  message: string;
}
