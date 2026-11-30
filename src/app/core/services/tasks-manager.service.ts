import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase';
import { AuthService } from './auth.service';
import { ProjectOption, TaskStatus } from '../models/today.models';
import {
  CreateTaskPayload,
  DeadlineHistoryItem,
  ProjectType,
  TaskDetail,
  UpdateTaskPayload,
} from '../models/tasks-manager.models';
import {
  parseNumericHours,
  validateBlocker,
  validateTaskTitle,
} from '../utils/validation.utils';

function formatLocalDateIso(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

@Injectable({
  providedIn: 'root',
})
export class TasksManagerService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);

  private readonly _allTasks = signal<TaskDetail[]>([]);
  private readonly _projects = signal<ProjectOption[]>([]);
  private readonly _deadlineHistory = signal<DeadlineHistoryItem[]>([]);
  private readonly _selectedContextId = signal<string>('all');
  private readonly _selectedStatusFilter = signal<TaskStatus | 'all'>('all');
  private readonly _searchQuery = signal<string>('');
  private readonly _isLoading = signal<boolean>(false);
  private readonly _isSaving = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);
  private readonly _quickAddOpen = signal<boolean>(false);
  private readonly _quickAddDefaultStatus = signal<TaskStatus>('todo');

  readonly allTasks = this._allTasks.asReadonly();
  readonly projects = this._projects.asReadonly();
  readonly deadlineHistory = this._deadlineHistory.asReadonly();
  readonly selectedContextId = this._selectedContextId.asReadonly();
  readonly selectedStatusFilter = this._selectedStatusFilter.asReadonly();
  readonly searchQuery = this._searchQuery.asReadonly();
  readonly isLoading = this._isLoading.asReadonly();
  readonly isSaving = this._isSaving.asReadonly();
  readonly error = this._error.asReadonly();
  readonly quickAddOpen = this._quickAddOpen.asReadonly();
  readonly quickAddDefaultStatus = this._quickAddDefaultStatus.asReadonly();

  readonly filteredTasks = computed(() => {
    const ctxId = this._selectedContextId();
    const statusFilter = this._selectedStatusFilter();
    const q = this._searchQuery().trim().toLowerCase();

    return this._allTasks().filter((task) => {
      if (ctxId !== 'all' && task.context_id !== ctxId) {
        return false;
      }
      if (statusFilter !== 'all' && task.status !== statusFilter) {
        return false;
      }
      if (q) {
        const haystack = `${task.title} ${task.project_name} ${task.context_name} ${task.pic_name ?? ''}`.toLowerCase();
        if (!haystack.includes(q)) {
          return false;
        }
      }
      return true;
    });
  });

  readonly mainTasks = computed(() =>
    this.filteredTasks().filter((t) => !t.parent_task_id)
  );

  readonly subtasksMap = computed(() => {
    const map: Record<string, TaskDetail[]> = {};
    for (const task of this._allTasks()) {
      if (task.parent_task_id) {
        if (!map[task.parent_task_id]) {
          map[task.parent_task_id] = [];
        }
        map[task.parent_task_id].push(task);
      }
    }
    return map;
  });

  readonly calendarGroupedTasks = computed(() => {
    const groups = new Map<string, TaskDetail[]>();
    for (const task of this.mainTasks()) {
      const dateKey = task.do_date || task.hard_deadline || 'Chưa xếp lịch';
      const list = groups.get(dateKey) ?? [];
      list.push(task);
      groups.set(dateKey, list);
    }
    return Array.from(groups.entries())
      .sort(([a], [b]) => {
        if (a === 'Chưa xếp lịch') return 1;
        if (b === 'Chưa xếp lịch') return -1;
        return a.localeCompare(b);
      })
      .map(([date, tasks]) => ({ date, tasks }));
  });

  readonly backlogTasks = computed(() =>
    this.mainTasks().filter((t) => t.status === 'backlog')
  );
  readonly todoTasks = computed(() =>
    this.mainTasks().filter((t) => t.status === 'todo')
  );
  readonly inProgressTasks = computed(() =>
    this.mainTasks().filter((t) => t.status === 'in_progress')
  );
  readonly blockedTasks = computed(() =>
    this.mainTasks().filter((t) => t.status === 'blocked' || t.status === 'overdue')
  );
  readonly doneTasks = computed(() =>
    this.mainTasks().filter((t) => t.status === 'done')
  );

  readonly contextCounts = computed(() => {
    const counts: Record<string, number> = {};
    for (const task of this._allTasks()) {
      counts[task.context_id] = (counts[task.context_id] ?? 0) + 1;
    }
    return counts;
  });

  setContextFilter(contextId: string): void {
    this._selectedContextId.set(contextId);
  }

  setStatusFilter(status: TaskStatus | 'all'): void {
    this._selectedStatusFilter.set(status);
  }

  setSearchQuery(query: string): void {
    this._searchQuery.set(query);
  }

  clearError(): void {
    this._error.set(null);
  }

  openQuickAdd(defaultStatus: TaskStatus = 'todo'): void {
    this._error.set(null);
    this._quickAddDefaultStatus.set(defaultStatus);
    this._quickAddOpen.set(true);
    if (this._projects().length === 0) {
      void this.loadWorkspaceTasks();
    }
  }

  closeQuickAdd(): void {
    this._quickAddOpen.set(false);
    this._error.set(null);
  }

  async loadWorkspaceTasks(): Promise<void> {
    const user = this.authService.currentUser();
    const workspace = this.authService.activeWorkspace();
    if (!user || !workspace) {
      this._allTasks.set([]);
      this._projects.set([]);
      return;
    }

    this._isLoading.set(true);
    this._error.set(null);

    try {
      await Promise.all([
        this.fetchAllTasks(workspace.id),
        this.fetchOpenProjects(workspace.id),
      ]);
    } catch {
      this._error.set('Không thể tải dữ liệu không gian việc. Vui lòng thử lại.');
    } finally {
      this._isLoading.set(false);
    }
  }

  private async fetchAllTasks(workspaceId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('tasks')
      .select(
        `
        id, workspace_id, owner_id, context_id, project_id, parent_task_id, title, section, status, priority,
        do_date, soft_deadline, hard_deadline, est_hours, actual_hours, blocker_reason, pic_name,
        created_at, completed_at,
        projects ( id, name, is_archived, academic_terms ( is_archived ) ),
        contexts ( id, name, color_hex )
      `
      )
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false });

    if (error) {
      throw error;
    }

    const todayIso = formatLocalDateIso();
    const mapped: TaskDetail[] = [];

    for (const raw of (data ?? []) as Array<Record<string, unknown>>) {
      const project = raw['projects'] as
        | {
            id: string;
            name: string;
            is_archived: boolean;
            academic_terms?: { is_archived: boolean } | null;
          }
        | null;
      const context = raw['contexts'] as
        | { id: string; name: string; color_hex: string }
        | null;

      if (project?.is_archived || project?.academic_terms?.is_archived) {
        continue;
      }

      const status = raw['status'] as TaskStatus;
      const hardDeadline = (raw['hard_deadline'] as string | null) ?? null;
      const isOverdue =
        hardDeadline !== null && hardDeadline < todayIso && status !== 'done';

      mapped.push({
        id: String(raw['id']),
        workspace_id: String(raw['workspace_id']),
        owner_id: String(raw['owner_id']),
        context_id: String(raw['context_id']),
        project_id: String(raw['project_id']),
        parent_task_id: (raw['parent_task_id'] as string | null) ?? null,
        title: String(raw['title']),
        section: (raw['section'] as string | null) ?? null,
        status,
        priority: raw['priority'] as TaskDetail['priority'],
        do_date: (raw['do_date'] as string | null) ?? null,
        soft_deadline: (raw['soft_deadline'] as string | null) ?? null,
        hard_deadline: hardDeadline,
        est_hours: Number(raw['est_hours'] ?? 0),
        actual_hours: Number(raw['actual_hours'] ?? 0),
        blocker_reason: (raw['blocker_reason'] as string | null) ?? null,
        pic_name: (raw['pic_name'] as string | null) ?? null,
        created_at: String(raw['created_at']),
        completed_at: (raw['completed_at'] as string | null) ?? null,
        project_name: project?.name ?? 'Học tập chung',
        context_name: context?.name ?? 'UniSubjects',
        context_color: context?.color_hex ?? '#2F5D8C',
        is_overdue: isOverdue,
      });
    }

    this._allTasks.set(mapped);
  }

  private async fetchOpenProjects(workspaceId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('projects')
      .select(
        'id, workspace_id, context_id, name, project_type, is_archived, academic_terms ( is_archived )'
      )
      .eq('workspace_id', workspaceId)
      .eq('is_archived', false)
      .order('created_at', { ascending: true });

    if (error) {
      throw error;
    }

    const openProjects: ProjectOption[] = [];
    for (const raw of (data ?? []) as Array<Record<string, unknown>>) {
      const term = raw['academic_terms'] as { is_archived: boolean } | null;
      if (term?.is_archived) {
        continue;
      }
      openProjects.push({
        id: String(raw['id']),
        workspace_id: String(raw['workspace_id']),
        context_id: String(raw['context_id']),
        name: String(raw['name']),
        project_type: raw['project_type'] as ProjectOption['project_type'],
        is_archived: Boolean(raw['is_archived']),
      });
    }

    this._projects.set(openProjects);
  }

  async createTask(payload: CreateTaskPayload): Promise<boolean> {
    const titleCheck = validateTaskTitle(payload.title);
    if (!titleCheck.valid || !titleCheck.value) {
      this._error.set(titleCheck.error ?? 'Vui lòng nhập tên công việc.');
      return false;
    }

    const hoursCheck = parseNumericHours(payload.est_hours, 'Thời lượng dự kiến');
    if (!hoursCheck.valid || hoursCheck.value === undefined) {
      this._error.set(hoursCheck.error ?? 'Thời lượng dự kiến không hợp lệ.');
      return false;
    }

    const blockerCheck = validateBlocker(
      payload.status,
      payload.blocker_reason,
      payload.pic_name
    );
    if (!blockerCheck.valid) {
      this._error.set(
        blockerCheck.error ?? 'Trạng thái Bị chặn bắt buộc có lý do hoặc người phụ trách.'
      );
      return false;
    }

    const user = this.authService.currentUser();
    const workspace = this.authService.activeWorkspace();
    const contexts = this.authService.contexts();
    if (!user || !workspace || contexts.length === 0) {
      this._error.set('Chưa sẵn sàng không gian làm việc.');
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      let targetProject = this._projects().find((p) => p.id === payload.project_id);
      if (!targetProject && this._projects().length > 0) {
        targetProject = this._projects()[0];
      }
      if (!targetProject) {
        const defaultCtxId = payload.context_id || contexts[0].id;
        targetProject = await this.ensureDefaultProject(workspace.id, defaultCtxId);
      }

      if (targetProject.workspace_id !== workspace.id) {
        this._error.set('Dự án không thuộc không gian làm việc hiện tại (VAL-D01).');
        return false;
      }

      const contextId = targetProject.context_id;
      const doDate = payload.status === 'backlog' ? null : payload.do_date || null;

      const { error } = await this.supabase.client.from('tasks').insert({
        workspace_id: workspace.id,
        owner_id: user.id,
        context_id: contextId,
        project_id: targetProject.id,
        parent_task_id: payload.parent_task_id || null,
        title: titleCheck.value,
        section: payload.section?.trim() || null,
        status: payload.status,
        priority: payload.priority,
        do_date: doDate,
        soft_deadline: payload.soft_deadline || null,
        hard_deadline: payload.hard_deadline || null,
        est_hours: hoursCheck.value,
        actual_hours: 0,
        blocker_reason: blockerCheck.reason,
        pic_name: blockerCheck.pic,
      });

      if (error) {
        this._error.set('Không thể tạo công việc mới. Vui lòng thử lại.');
        return false;
      }

      await this.loadWorkspaceTasks();
      return true;
    } catch {
      this._error.set('Không thể tạo công việc mới. Vui lòng thử lại.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  private async ensureDefaultProject(
    workspaceId: string,
    contextId: string
  ): Promise<ProjectOption> {
    const { data, error } = await this.supabase.client
      .from('projects')
      .insert({
        workspace_id: workspaceId,
        context_id: contextId,
        name: 'Học tập chung',
        project_type: 'course',
      })
      .select('id, workspace_id, context_id, name, project_type, is_archived')
      .single();

    if (error || !data) {
      throw error ?? new Error('Failed to create default project');
    }

    const created = data as ProjectOption;
    this._projects.update((prev) => [...prev, created]);
    return created;
  }

  async updateTask(taskId: string, payload: UpdateTaskPayload): Promise<boolean> {
    const titleCheck = validateTaskTitle(payload.title);
    if (!titleCheck.valid || !titleCheck.value) {
      this._error.set(titleCheck.error ?? 'Vui lòng nhập tên công việc.');
      return false;
    }

    const estCheck = parseNumericHours(payload.est_hours, 'Thời lượng dự kiến');
    if (!estCheck.valid || estCheck.value === undefined) {
      this._error.set(estCheck.error ?? 'Thời lượng dự kiến không hợp lệ.');
      return false;
    }

    const actualCheck = parseNumericHours(payload.actual_hours ?? 0, 'Giờ thực tế');
    if (!actualCheck.valid || actualCheck.value === undefined) {
      this._error.set(actualCheck.error ?? 'Giờ thực tế không hợp lệ.');
      return false;
    }

    const blockerCheck = validateBlocker(
      payload.status,
      payload.blocker_reason,
      payload.pic_name
    );
    if (!blockerCheck.valid) {
      this._error.set(
        blockerCheck.error ??
          'Chuyển sang trạng thái Đang bị chặn (blocked) bắt buộc nhập lý do hoặc người phụ trách.'
      );
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const existing = this._allTasks().find((t) => t.id === taskId);
      const targetProject = this._projects().find((p) => p.id === payload.project_id);
      const syncedContextId = targetProject ? targetProject.context_id : payload.context_id;
      const nextDoDate = payload.do_date || null;
      const nextSoftDeadline = payload.soft_deadline || null;
      const nextHardDeadline = payload.hard_deadline || null;

      const updateFields: Record<string, unknown> = {
        title: titleCheck.value,
        section: payload.section?.trim() || null,
        status: payload.status,
        priority: payload.priority,
        project_id: payload.project_id,
        context_id: syncedContextId,
        est_hours: estCheck.value,
        actual_hours: actualCheck.value,
        blocker_reason: blockerCheck.reason,
        pic_name: blockerCheck.pic,
      };

      // Chỉ gửi các cột ngày nếu thực sự thay đổi để tránh kích hoạt trigger
      // trg_tasks_deadline_history không cần thiết khi sửa thông tin khác.
      if (!existing || existing.do_date !== nextDoDate) {
        updateFields['do_date'] = nextDoDate;
      }
      if (!existing || existing.soft_deadline !== nextSoftDeadline) {
        updateFields['soft_deadline'] = nextSoftDeadline;
      }
      if (!existing || existing.hard_deadline !== nextHardDeadline) {
        updateFields['hard_deadline'] = nextHardDeadline;
      }

      const { error } = await this.supabase.client
        .from('tasks')
        .update(updateFields)
        .eq('id', taskId);

      if (error) {
        this._error.set('Không thể cập nhật công việc.');
        return false;
      }

      await Promise.all([this.loadWorkspaceTasks(), this.loadDeadlineHistory(taskId)]);
      return true;
    } catch {
      this._error.set('Không thể cập nhật công việc.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async deleteTask(taskId: string): Promise<boolean> {
    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client
        .from('tasks')
        .delete()
        .eq('id', taskId);

      if (error) {
        this._error.set('Không thể xóa công việc.');
        return false;
      }

      await this.loadWorkspaceTasks();
      return true;
    } catch {
      this._error.set('Không thể xóa công việc.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async loadDeadlineHistory(taskId: string): Promise<void> {
    this._deadlineHistory.set([]);
    try {
      const { data, error } = await this.supabase.client
        .from('deadline_history')
        .select('id, task_id, field_changed, old_date, new_date, changed_at')
        .eq('task_id', taskId)
        .order('changed_at', { ascending: false });

      if (!error && data) {
        this._deadlineHistory.set(data as DeadlineHistoryItem[]);
      }
    } catch {
      this._deadlineHistory.set([]);
    }
  }

  async createSubtask(parentTask: TaskDetail, title: string): Promise<boolean> {
    return this.createTask({
      title,
      project_id: parentTask.project_id,
      context_id: parentTask.context_id,
      parent_task_id: parentTask.id,
      status: 'todo',
      priority: 'medium',
      est_hours: 0.5,
    });
  }

  async toggleSubtaskDone(subtask: TaskDetail): Promise<boolean> {
    const nextStatus: TaskStatus = subtask.status === 'done' ? 'todo' : 'done';
    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client
        .from('tasks')
        .update({ status: nextStatus })
        .eq('id', subtask.id);

      if (error) {
        this._error.set('Không thể cập nhật trạng thái việc con.');
        return false;
      }

      await this.loadWorkspaceTasks();
      return true;
    } catch {
      this._error.set('Không thể cập nhật trạng thái việc con.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async createProject(
    name: string,
    contextId: string,
    projectType: ProjectType = 'course'
  ): Promise<boolean> {
    const trimmed = name.trim();
    if (!trimmed) {
      this._error.set('Vui lòng nhập tên môn học / dự án.');
      return false;
    }

    const workspace = this.authService.activeWorkspace();
    if (!workspace) {
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client.from('projects').insert({
        workspace_id: workspace.id,
        context_id: contextId,
        name: trimmed,
        project_type: projectType,
      });

      if (error) {
        this._error.set('Không thể tạo môn học / dự án mới.');
        return false;
      }

      await this.fetchOpenProjects(workspace.id);
      return true;
    } catch {
      this._error.set('Không thể tạo môn học / dự án mới.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }
}
