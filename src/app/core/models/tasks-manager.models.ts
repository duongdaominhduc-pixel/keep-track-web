import { ProjectOption, TaskPriority, TaskStatus } from './today.models';

export type TaskViewMode = 'kanban' | 'list' | 'table' | 'calendar';

export interface TaskDetail {
  id: string;
  workspace_id: string;
  owner_id: string;
  context_id: string;
  project_id: string;
  parent_task_id: string | null;
  title: string;
  section: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  do_date: string | null;
  soft_deadline: string | null;
  hard_deadline: string | null;
  est_hours: number;
  actual_hours: number;
  blocker_reason: string | null;
  pic_name: string | null;
  created_at: string;
  completed_at: string | null;
  project_name: string;
  context_name: string;
  context_color: string;
  is_overdue: boolean;
}

export interface DeadlineHistoryItem {
  id: string;
  task_id: string;
  field_changed: 'do_date' | 'soft_deadline' | 'hard_deadline';
  old_date: string | null;
  new_date: string | null;
  changed_at: string;
}

export interface CreateTaskPayload {
  title: string;
  section?: string | null;
  parent_task_id?: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  project_id?: string;
  context_id?: string;
  do_date?: string | null;
  soft_deadline?: string | null;
  hard_deadline?: string | null;
  est_hours: number | string;
  blocker_reason?: string;
  pic_name?: string;
}

export interface UpdateTaskPayload {
  title: string;
  section?: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  project_id: string;
  context_id: string;
  do_date: string | null;
  soft_deadline: string | null;
  hard_deadline: string | null;
  est_hours: number | string;
  actual_hours?: number | string;
  blocker_reason?: string;
  pic_name?: string;
}

export type ProjectType = ProjectOption['project_type'];
