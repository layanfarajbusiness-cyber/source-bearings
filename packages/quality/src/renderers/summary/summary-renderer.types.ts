export type SummaryRenderMode = "compact" | "detailed";

export type SummaryRendererOptions = {
  mode?: SummaryRenderMode;
  useColor?: boolean;
  includeStats?: boolean;
  includeRecommendations?: boolean;
  includeWarnings?: boolean;
  includeErrors?: boolean;
  maxRecommendations?: number;
  maxTopFiles?: number;
  showMetadata?: boolean;
};

export type NormalizedSummaryOptions = Required<SummaryRendererOptions>;

export type SummarySection = {
  title: string;
  lines: string[];
  rendered: string;
};

export type SummaryRenderResult = {
  ok: boolean;
  format: "summary";
  contentType: "text/plain";
  extension: ".txt";
  rendered: string;
  bytes: number;
  durationMs: number;
  error?: string;
};
