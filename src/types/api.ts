export type MediaType = "image" | "audio" | "video" | "subtitle";

export type CostClass = "hosted_ai" | "future_gpu" | "deterministic";

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface Project {
  id: string;
  org_id?: string | null;
  name: string;
  slug?: string | null;
  status?: string | null;
  description: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  deleted_at?: string | null;
}

export interface Organisation {
  id: string;
  name: string;
}

export type ProvenanceKind = "original" | "derived" | "unknown";
export type AiProvenance = "none" | "generated" | "modified" | "inherited" | "unknown";

export interface Asset {
  id: string;
  project_id: string;
  filename: string;
  original_filename: string;
  media_type: MediaType;
  mime_type: string;
  extension: string;
  size_bytes: number;
  width?: number | null;
  height?: number | null;
  duration_seconds?: number | null;
  storage_path: string;
  checksum_sha256: string;
  source_asset_id: string | null;
  provenance_kind: ProvenanceKind;
  ai_provenance: AiProvenance;
  is_intermediate: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface JsonSchemaProperty {
  type?: "string" | "number" | "integer" | "boolean" | "array" | "object";
  enum?: string[];
  format?: string;
  description?: string;
  title?: string;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  // Backend-supplied unit for numeric fields (e.g. "px", "seconds", "dB").
  "x-unit"?: string;
  // Backend-supplied help text shown below the field.
  "x-help"?: string;
  // Backend-supplied description for each enum option, keyed by option value.
  "x-enum-descriptions"?: Record<string, string>;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
}

export interface JsonSchema {
  type?: "object";
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface Capability {
  id: string;
  title: string;
  description: string;
  // Backend-supplied explanation of what the job is for, shown in its dialog.
  summary?: string;
  input_schema: JsonSchema;
  output_schema: JsonSchema;
  supported_media_types: MediaType[];
  cost_class: CostClass;
  // Whether the backend can run the job; actions that aren't executable are
  // hidden from the actions panel. (The backend's `enabled` flag is not used.)
  availability?: {
    executable: boolean;
  };
}

export interface Job {
  id: string;
  project_id: string | null;
  asset_id: string | null;
  capability_id: string;
  status: JobStatus;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  error: string | null;
  progress: number;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface ShotDetectShot {
  index: number;
  start: number;
  end: number;
  start_frame: number;
  end_frame: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export type AgentPlanStatus = "proposed" | "approved" | "running" | "succeeded" | "failed";

export interface PlanStep {
  id: string;
  capability_id: string;
  params: Record<string, unknown>;
  asset: string | null;
  assets: string[];
  depends_on: string[];
}

export interface StepRun {
  step_id?: string;
  job_id?: string | null;
  status?: string;
  output_asset_id?: string | null;
  error?: string | null;
  [key: string]: unknown;
}

export interface AgentPlan {
  id: string;
  session_id: string;
  summary: string;
  status: AgentPlanStatus;
  steps: PlanStep[];
  step_runs: StepRun[];
  result_asset_ids: string[];
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface TranscriptMessage {
  role: string;
  content: string | null;
}

export interface AgentSession {
  id: string;
  project_id: string;
  asset_ids: string[];
  transcript: TranscriptMessage[];
  created_at: string;
  updated_at: string;
}

export type AgentMessageResponse =
  | { type: "clarification"; question: string | null; missing: string[]; plan?: null }
  | { type: "plan"; plan: AgentPlan; question?: null; missing?: string[] };
