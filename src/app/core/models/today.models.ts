export type TaskStatus =
  | 'backlog'
  | 'todo'
  | 'in_progress'
  | 'blocked'
  | 'done'
  | 'overdue';

export type TaskPriority = 'low' | 'medium' | 'high';

export type CapacityStatusFlag = 'safe' | 'warning' | 'overload';

export type SmartViewTab = 'overdue' | 'today' | 'upcoming7' | 'backlog';

export interface WeekdayCapacitySetting {
  weekday: number;
  label: string;
  available_hours: number;
}

export interface CreateCalendarEventPayload {
  title: string;
  category: 'class' | 'meeting' | 'personal';
  start_time: string;
  end_time: string;
}

export interface DailyCapacity {
  available_hours: number;
  fixed_hours: number;
  scheduled_hours: number;
  utilization_pct: number;
  status_flag: CapacityStatusFlag;
}

export interface ProjectOption {
  id: string;
  workspace_id: string;
  context_id: string;
  name: string;
  project_type: 'course' | 'book' | 'club' | 'personal';
  is_archived: boolean;
}

export interface TodayTask {
  id: string;
  workspace_id: string;
  owner_id: string;
  context_id: string;
  project_id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  do_date: string | null;
  soft_deadline?: string | null;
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

export interface CalendarEventItem {
  id: string;
  title: string;
  category: 'class' | 'meeting' | 'personal';
  start_at: string;
  end_at: string;
}

export interface QuickAddTaskPayload {
  title: string;
  est_hours: number | string;
  priority: TaskPriority;
  project_id?: string;
  hard_deadline?: string | null;
}
