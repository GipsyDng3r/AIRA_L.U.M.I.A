export type Privacy = "memory" | "incognito" | "local";
export type Mode = "chat" | "auto" | "agent" | "mission";
export type Strategy = "economy" | "balanced" | "quality";

export interface UserSettings {
  default_privacy: Privacy;
  default_mode: Mode;
  default_strategy: Strategy;
  use_memory: boolean;
  auto_memory: "off" | "suggest" | "auto";
  share_sensitive_memories: boolean;
  retention_days: number;
  notifications: boolean;
  prefer_local: boolean;
  prefer_onemin: boolean;
  simple_provider: "auto" | "mistral" | "openai" | "none";
  /** Fournisseur européen réglé pour les données du PC. */
  pc_provider: "none" | "mistral";
  city: string;
  image_model: string;
}
export interface User {
  id: string;
  email: string;
  display_name: string;
  role: "user" | "admin";
  is_active: boolean;
  settings: UserSettings;
}
export interface Routing {
  model: string;
  model_name: string;
  provider: string;
  is_local: boolean;
  forced: boolean;
  strategy: Strategy;
  task_label: string;
  complexity: number;
  reasons: string[];
  estimated_cost: number | null;
  alternative: { id: string; name: string } | null;
}
export type CostStatus = "confirmed" | "estimated" | "local" | "unknown";
export interface MessageMeta {
  routing?: Routing | null;
  cost_usd?: number | null;
  cost_status?: CostStatus;
  input_tokens?: number;
  output_tokens?: number;
  attempts?: { model: string; reason: string | null; cost_usd: number | null; wait_ms?: number | null; ms?: number }[];
  /** Temps mesurés par le serveur, depuis la réception de la question. */
  /** Mission proposée par Aira. `mission_id` apparaît une fois qu'elle est lancée. */
  proposal?: { title: string; steps: string[]; mission_id?: string };
  /** Action dans la maison qui attend un accord : heure de la demande, en secondes. */
  home_pending?: { at: number; used?: boolean };
  timing?: { prepare_ms: number; first_ms: number | null; tools_ms: number; total_ms: number };
  finish_reason?: string;
  suggestion?: { id: string; name: string } | null;
  memories?: string[];
  document_sources?: { document: string; location?: string; whole: boolean }[];
  web_sources?: string[];
  mission_id?: string;
  mission_status?: string;
  error?: string;
  error_code?: string;
}
export interface Attachment {
  id: string;
  name: string;
  kind: string;
  size?: number;
  /** Fichier d'une mission : il se lit dans son dossier de travail. */
  mission_id?: string;
  path?: string;
  /** Session incognito : le contenu n'existe que dans cette fenêtre. */
  data_b64?: string;
}
export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: "complete" | "interrupted" | "error" | "streaming";
  attachments: Attachment[];
  meta: MessageMeta;
  created_at: string;
}
export interface Conversation {
  id: string;
  title: string;
  project_id: string | null;
  privacy_mode: "memory" | "local";
  operating_mode: Mode;
  strategy: Strategy;
  forced_model: string | null;
  budget_usd: number | null;
  context: string;
  pinned: boolean;
  archived: boolean;
  updated_at: string;
}
export interface ConversationDetail extends Conversation {
  /** Ce qui remplace, pour Aira, les messages antérieurs à `summary_until`. */
  summary?: string;
  summary_until?: string | null;
  messages: Message[];
  documents: Doc[];
  spent_usd: number;
}
export interface Project {
  id: string;
  name: string;
  description: string;
}
export interface Doc {
  id: string;
  name: string;
  kind: string;
  mime: string;
  size: number;
  char_count: number;
  stored: boolean;
  project_id: string | null;
  conversation_id: string | null;
  local_only: boolean;
  created_at: string;
}
export interface Memory {
  id: string;
  category: string;
  content: string;
  source: string;
  sensitivity: "normal" | "sensitive";
  status: "active" | "archived" | "proposed";
  local_only: boolean;
  created_at: string;
  updated_at: string;
}
export interface Model {
  id: string;
  provider: string;
  model_id: string;
  name: string;
  capabilities: string[];
  context_window: number | null;
  input_per_million: number | null;
  output_per_million: number | null;
  price_source: string | null;
  price_updated_at: string | null;
  quality: number;
  quality_source: string;
  latency_ms: number | null;
  reasoning_level: number;
  enabled: boolean;
  available: boolean;
  is_local: boolean;
}
export interface BudgetState {
  policy: "block" | "confirm" | "downgrade" | "local_only";
  remaining_usd: number | null;
  scopes: { scope: "monthly" | "daily" | "conversation" | "mission"; limit_usd: number; spent_usd: number; percent: number }[];
}
export type MissionStatus =
  | "queued" | "running" | "awaiting_plan" | "awaiting_approval" | "paused" | "completed" | "failed" | "cancelled";
export interface Task {
  id: string;
  title: string;
  description: string;
  agent: string;
  depends_on: string[];
  criterion: string;
  status: "pending" | "running" | "done" | "unverified" | "non_compliant";
  issues?: string[];
}
export interface Limits {
  max_steps: number;
  max_model_calls: number;
  timeout_seconds: number;
  max_corrections: number;
}
export interface Mission {
  id: string;
  title: string;
  objective: string;
  mode: "agent" | "mission";
  privacy_mode: "memory" | "local";
  strategy: Strategy;
  status: MissionStatus;
  control: "none" | "pause" | "cancel";
  plan: Task[];
  limits: Partial<Limits>;
  budget_usd: number | null;
  estimated_cost: number | null;
  spent_usd: number;
  steps: number;
  model_calls: number;
  current_agent: string | null;
  report: string;
  error: string;
  conversation_id: string | null;
  created_at: string;
}
export interface Approval {
  id: string;
  mission_id: string;
  mission_title?: string;
  kind: "tool" | "plan";
  tool: string;
  risk: "low" | "medium" | "high";
  args: Record<string, unknown>;
  status: "pending" | "approved" | "denied" | "consumed";
}
export interface MissionDetail extends Mission {
  approvals: Approval[];
  files: { path: string; size: number }[];
}
export interface MissionEvent {
  id: number;
  kind: string;
  agent: string;
  summary: string;
  data: Record<string, unknown>;
  created_at: string;
}
export interface Tool {
  name: string;
  label: string;
  description: string;
  parameters: { properties?: Record<string, { description?: string; type?: string }> };
  permissions: string[];
  risk: "low" | "medium" | "high";
  conditions: string;
  external: boolean;
  agents: string[];
  unavailable: string | null;
  policy: "allow" | "ask" | "deny";
  mcp: boolean;
}
export interface UsageRow {
  key: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  confirmed_usd: number;
  estimated_usd: number;
  unknown_price_calls: number;
}
export interface UsageSummary {
  total: UsageRow;
  series: { date: string; cost_usd: number; input_tokens: number; output_tokens: number }[];
  by_provider: UsageRow[];
  by_model: UsageRow[];
  by_agent: UsageRow[];
  month: { spent_usd: number; forecast_usd: number; forecast_reliable: boolean };
  budget: BudgetState;
}
export interface PrivacyStatus {
  local: { ready: boolean; reason: string | null; models: string[] };
  observability: boolean;
  semantic_search: boolean;
}
