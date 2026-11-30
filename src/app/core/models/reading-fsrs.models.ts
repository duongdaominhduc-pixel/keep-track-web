import { TaskStatus } from './today.models';

export type StudyLayer = 1 | 2 | 3;

export type FsrsState = 'new' | 'learning' | 'review' | 'relearning';

export type FsrsRating = 'again' | 'hard' | 'good' | 'easy';

export type FocusMode = 'pomodoro' | 'stopwatch';

export interface BookProject {
  id: string;
  workspace_id: string;
  context_id: string;
  name: string;
  is_archived: boolean;
  created_at: string;
}

export interface FsrsCard {
  id: string;
  task_id: string;
  stability: number;
  difficulty: number;
  state: FsrsState;
  reps: number;
  lapses: number;
  due_date: string;
  task_title?: string;
  project_name?: string;
}

export interface BookChapterTask {
  id: string;
  workspace_id: string;
  owner_id: string;
  context_id: string;
  project_id: string;
  title: string;
  status: TaskStatus;
  study_layer: StudyLayer;
  est_hours: number;
  actual_hours: number;
  hard_deadline: string | null;
  created_at: string;
  fsrs_card: FsrsCard | null;
}

export interface RetrospectiveNote {
  id: string;
  user_id: string;
  project_id: string | null;
  task_id: string | null;
  went_well: string | null;
  to_improve: string | null;
  next_action: string | null;
  created_at: string;
}
