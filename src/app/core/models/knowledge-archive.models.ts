export type ResourceType = 'url' | 'file';

export type WishlistStatus = 'idea' | 'planned' | 'learning' | 'done';

export type ItemPriority = 'low' | 'medium' | 'high';

export interface ResourceItem {
  id: string;
  workspace_id: string;
  project_id: string | null;
  task_id: string | null;
  title: string;
  resource_type: ResourceType;
  url_or_storage_path: string;
  created_at: string;
  project_name?: string;
  project_is_archived?: boolean;
  task_title?: string;
}

export interface WishlistItem {
  id: string;
  user_id: string;
  title: string;
  rationale: string | null;
  source_url: string | null;
  status: WishlistStatus;
  priority: ItemPriority;
  converted_project_id: string | null;
  converted_task_id: string | null;
  created_at: string;
}

export interface QuickNoteItem {
  id: string;
  user_id: string;
  title: string;
  content: string;
  tag: string;
  pinned: boolean;
  updated_at: string;
}

export interface AcademicTerm {
  id: string;
  workspace_id: string;
  name: string;
  start_date: string;
  end_date: string;
  is_archived: boolean;
  archived_at: string | null;
}

export interface ActiveProjectOption {
  id: string;
  workspace_id: string;
  context_id: string;
  term_id: string | null;
  name: string;
  project_type: string;
  is_archived: boolean;
}

export interface ActiveTaskOption {
  id: string;
  project_id: string;
  title: string;
  status: string;
}

export interface ArchivePrecheckSummary {
  termId: string;
  termName: string;
  projectCount: number;
  openTaskCount: number;
}

export interface ArchivedTaskRow {
  id: string;
  project_id: string;
  title: string;
  status: string;
  priority: ItemPriority;
  do_date: string | null;
  hard_deadline: string | null;
}

export interface ArchivedTermSnapshot {
  term: AcademicTerm;
  projects: ActiveProjectOption[];
  tasks: ArchivedTaskRow[];
  resources: ResourceItem[];
  is_read_only: true;
}
