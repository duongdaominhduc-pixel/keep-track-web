import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase';
import { AuthService } from './auth.service';
import {
  CalendarEventItem,
  CreateCalendarEventPayload,
  DailyCapacity,
  ProjectOption,
  QuickAddTaskPayload,
  SmartViewTab,
  TaskStatus,
  TodayTask,
  WeekdayCapacitySetting,
} from '../models/today.models';
import {
  parseNumericHours,
  validateBlocker,
  validateTaskTitle,
} from '../utils/validation.utils';

const VALID_TASK_STATUSES: ReadonlySet<TaskStatus> = new Set([
  'backlog',
  'todo',
  'in_progress',
  'blocked',
  'done',
  'overdue',
]);

const WEEKDAY_LABELS: ReadonlyArray<{ weekday: number; label: string }> = [
  { weekday: 1, label: 'Thứ 2' },
  { weekday: 2, label: 'Thứ 3' },
  { weekday: 3, label: 'Thứ 4' },
  { weekday: 4, label: 'Thứ 5' },
  { weekday: 5, label: 'Thứ 6' },
  { weekday: 6, label: 'Thứ 7' },
  { weekday: 0, label: 'Chủ nhật' },
];

function formatLocalDateIso(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDaysIso(baseIso: string, days: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + days);
  return formatLocalDateIso(dt);
}

@Injectable({
  providedIn: 'root',
})
export class TodayCapacityService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);

  private readonly _selectedDate = signal<string>(formatLocalDateIso());
  private readonly _activeSmartView = signal<SmartViewTab>('today');
  private readonly _contextFilter = signal<string>('all');
  private readonly _statusFilter = signal<string>('all');
  private readonly _deadlineFilter = signal<'all' | 'hard' | 'soft'>('all');
  private readonly _allOpenTasks = signal<TodayTask[]>([]);
  private readonly _capacity = signal<DailyCapacity | null>(null);
  private readonly _projects = signal<ProjectOption[]>([]);
  private readonly _calendarEvents = signal<CalendarEventItem[]>([]);
  private readonly _weekdaySettings = signal<WeekdayCapacitySetting[]>(
    WEEKDAY_LABELS.map((w) => ({ ...w, available_hours: 6 }))
  );
  private readonly _isLoading = signal<boolean>(false);
  private readonly _isSaving = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  readonly selectedDate = this._selectedDate.asReadonly();
  readonly activeSmartView = this._activeSmartView.asReadonly();
  readonly contextFilter = this._contextFilter.asReadonly();
  readonly statusFilter = this._statusFilter.asReadonly();
  readonly deadlineFilter = this._deadlineFilter.asReadonly();
  readonly capacity = this._capacity.asReadonly();
  readonly projects = this._projects.asReadonly();
  readonly calendarEvents = this._calendarEvents.asReadonly();
  readonly weekdaySettings = this._weekdaySettings.asReadonly();
  readonly isLoading = this._isLoading.asReadonly();
  readonly isSaving = this._isSaving.asReadonly();
  readonly error = this._error.asReadonly();

  readonly tasks = computed(() => {
    const dateStr = this._selectedDate();
    return this._allOpenTasks().filter(
      (t) => t.do_date === dateStr && t.status !== 'backlog'
    );
  });

  readonly overdueTasks = computed(() =>
    this._allOpenTasks().filter((t) => t.is_overdue)
  );

  readonly upcoming7Tasks = computed(() => {
    const startIso = formatLocalDateIso();
    const endIso = addDaysIso(startIso, 7);
    return this._allOpenTasks().filter((t) => {
      if (t.status === 'done') return false;
      const target = t.do_date ?? t.hard_deadline;
      return target !== null && target >= startIso && target <= endIso;
    });
  });

  readonly backlogTasks = computed(() =>
    this._allOpenTasks().filter((t) => t.status === 'backlog' || t.do_date === null)
  );

  readonly displayedTasks = computed(() => {
    let list: TodayTask[];
    switch (this._activeSmartView()) {
      case 'overdue':
        list = this.overdueTasks();
        break;
      case 'upcoming7':
        list = this.upcoming7Tasks();
        break;
      case 'backlog':
        list = this.backlogTasks();
        break;
      case 'today':
      default:
        list = this.tasks();
        break;
    }

    const ctx = this._contextFilter();
    const st = this._statusFilter();
    const dl = this._deadlineFilter();

    return list.filter((t) => {
      if (ctx !== 'all' && t.context_id !== ctx) return false;
      if (st !== 'all' && t.status !== st) return false;
      if (dl === 'hard' && !t.hard_deadline) return false;
      if (dl === 'soft' && !t.soft_deadline) return false;
      return true;
    });
  });

  readonly activeTasksCount = computed(
    () => this.tasks().filter((t) => t.status !== 'done').length
  );
  readonly doneTasksCount = computed(
    () => this.tasks().filter((t) => t.status === 'done').length
  );
  readonly overdueTasksCount = computed(() => this.overdueTasks().length);

  setSmartView(tab: SmartViewTab): void {
    this._activeSmartView.set(tab);
  }

  setContextFilter(ctxId: string): void {
    this._contextFilter.set(ctxId);
  }

  setStatusFilter(status: string): void {
    this._statusFilter.set(status);
  }

  setDeadlineFilter(mode: 'all' | 'hard' | 'soft'): void {
    this._deadlineFilter.set(mode);
  }

  async loadDayData(dateStr: string = this._selectedDate()): Promise<void> {
    this._selectedDate.set(dateStr);

    const user = this.authService.currentUser();
    const workspace = this.authService.activeWorkspace();
    if (!user || !workspace) {
      this._allOpenTasks.set([]);
      this._capacity.set(null);
      return;
    }

    this._isLoading.set(true);
    this._error.set(null);

    try {
      await Promise.all([
        this.loadDailyCapacity(dateStr),
        this.loadTodayTasks(workspace.id),
        this.loadOpenProjects(workspace.id),
        this.loadCalendarEvents(dateStr, user.id),
        this.loadWeekdayCapacities(user.id),
      ]);
    } catch {
      this._error.set('Không thể tải dữ liệu kế hoạch ngày. Vui lòng thử lại.');
    } finally {
      this._isLoading.set(false);
    }
  }

  private async loadDailyCapacity(dateStr: string): Promise<void> {
    const { data, error } = await this.supabase.client.rpc('get_daily_capacity', {
      p_date: dateStr,
    });
    if (error) {
      throw error;
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (row) {
      this._capacity.set({
        available_hours: Number(row.available_hours ?? 6),
        fixed_hours: Number(row.fixed_hours ?? 0),
        scheduled_hours: Number(row.scheduled_hours ?? 0),
        utilization_pct: Number(row.utilization_pct ?? 0),
        status_flag: row.status_flag ?? 'safe',
      });
    } else {
      this._capacity.set({
        available_hours: 6,
        fixed_hours: 0,
        scheduled_hours: 0,
        utilization_pct: 0,
        status_flag: 'safe',
      });
    }
  }

  private async loadTodayTasks(workspaceId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('tasks')
      .select(
        `
        id, workspace_id, owner_id, context_id, project_id, title, status, priority,
        do_date, soft_deadline, hard_deadline, est_hours, actual_hours, blocker_reason, pic_name,
        created_at, completed_at,
        projects ( id, name, is_archived, academic_terms ( is_archived ) ),
        contexts ( id, name, color_hex )
      `
      )
      .eq('workspace_id', workspaceId)
      .is('parent_task_id', null)
      .order('created_at', { ascending: false });

    if (error) {
      throw error;
    }

    const todayIso = formatLocalDateIso();
    const mapped: TodayTask[] = [];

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
        title: String(raw['title']),
        status,
        priority: raw['priority'] as TodayTask['priority'],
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

    this._allOpenTasks.set(mapped);
  }

  private async loadOpenProjects(workspaceId: string): Promise<void> {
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

  private async loadCalendarEvents(dateStr: string, userId: string): Promise<void> {
    const startOfDay = `${dateStr}T00:00:00`;
    const endOfDay = `${dateStr}T23:59:59`;

    const { data, error } = await this.supabase.client
      .from('calendar_events')
      .select('id, title, category, start_at, end_at')
      .eq('user_id', userId)
      .gte('start_at', startOfDay)
      .lte('start_at', endOfDay)
      .order('start_at', { ascending: true });

    if (error) {
      throw error;
    }

    this._calendarEvents.set((data ?? []) as CalendarEventItem[]);
  }

  async quickAddTask(payload: QuickAddTaskPayload): Promise<boolean> {
    const titleCheck = validateTaskTitle(payload.title);
    if (!titleCheck.valid || !titleCheck.value) {
      this._error.set(titleCheck.error ?? 'Vui lòng nhập tên công việc.');
      return false;
    }

    const hoursCheck = parseNumericHours(payload.est_hours, 'Thời lượng ước lượng');
    if (!hoursCheck.valid || hoursCheck.value === undefined) {
      this._error.set(hoursCheck.error ?? 'Thời lượng ước lượng không hợp lệ.');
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
        targetProject = await this.ensureDefaultProject(workspace.id, contexts[0].id);
      }

      if (targetProject.workspace_id !== workspace.id) {
        this._error.set('Dự án không thuộc không gian làm việc hiện tại (VAL-D01).');
        return false;
      }

      const { error } = await this.supabase.client.from('tasks').insert({
        workspace_id: workspace.id,
        owner_id: user.id,
        context_id: targetProject.context_id,
        project_id: targetProject.id,
        title: titleCheck.value,
        status: 'todo',
        priority: payload.priority,
        do_date: this._selectedDate(),
        est_hours: hoursCheck.value,
        hard_deadline: payload.hard_deadline || null,
      });

      if (error) {
        this._error.set('Không thể tạo công việc mới. Vui lòng thử lại.');
        return false;
      }

      await this.loadDayData(this._selectedDate());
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
    defaultContextId: string
  ): Promise<ProjectOption> {
    const { data, error } = await this.supabase.client
      .from('projects')
      .insert({
        workspace_id: workspaceId,
        context_id: defaultContextId,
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

  async updateTaskStatus(
    taskId: string,
    newStatus: TaskStatus,
    blockerReason = '',
    picName = ''
  ): Promise<boolean> {
    if (!VALID_TASK_STATUSES.has(newStatus)) {
      this._error.set('Trạng thái công việc không hợp lệ.');
      return false;
    }

    const blockerCheck = validateBlocker(newStatus, blockerReason, picName);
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
      const updatePayload: Record<string, unknown> = { status: newStatus };
      if (newStatus === 'blocked') {
        updatePayload['blocker_reason'] = blockerCheck.reason;
        updatePayload['pic_name'] = blockerCheck.pic;
      }

      const { error } = await this.supabase.client
        .from('tasks')
        .update(updatePayload)
        .eq('id', taskId);

      if (error) {
        this._error.set('Không thể cập nhật trạng thái công việc.');
        return false;
      }

      await this.loadDayData(this._selectedDate());
      return true;
    } catch {
      this._error.set('Không thể cập nhật trạng thái công việc.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async upsertDailyCapacityOverride(
    dateStr: string,
    availableHours: number
  ): Promise<boolean> {
    if (Number.isNaN(availableHours) || availableHours < 0 || availableHours > 24) {
      this._error.set('Số giờ khả dụng trong ngày phải từ 0 đến 24.');
      return false;
    }

    const user = this.authService.currentUser();
    if (!user) {
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { data: existing, error: findError } = await this.supabase.client
        .from('capacity_settings')
        .select('id')
        .eq('user_id', user.id)
        .eq('override_date', dateStr)
        .maybeSingle();

      if (findError) {
        this._error.set('Không thể lưu định mức giờ khả dụng.');
        return false;
      }

      if (existing?.id) {
        const { error: updError } = await this.supabase.client
          .from('capacity_settings')
          .update({ available_hours: availableHours })
          .eq('id', existing.id);
        if (updError) {
          this._error.set('Không thể lưu định mức giờ khả dụng.');
          return false;
        }
      } else {
        const { error: insError } = await this.supabase.client
          .from('capacity_settings')
          .insert({
            user_id: user.id,
            override_date: dateStr,
            available_hours: availableHours,
          });
        if (insError) {
          this._error.set('Không thể lưu định mức giờ khả dụng.');
          return false;
        }
      }

      await this.loadDailyCapacity(dateStr);
      return true;
    } catch {
      this._error.set('Không thể lưu định mức giờ khả dụng.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  clearError(): void {
    this._error.set(null);
  }

  async deferTask(taskId: string, targetDate: string): Promise<boolean> {
    if (!targetDate) {
      this._error.set('Vui lòng chọn ngày hoãn tới.');
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const existing = this._allOpenTasks().find((t) => t.id === taskId);
      const nextStatus: TaskStatus =
        existing?.status === 'backlog' ? 'todo' : existing?.status ?? 'todo';

      const { error } = await this.supabase.client
        .from('tasks')
        .update({ do_date: targetDate, status: nextStatus })
        .eq('id', taskId);

      if (error) {
        this._error.set('Không thể hoãn công việc.');
        return false;
      }

      await this.loadDayData(this._selectedDate());
      return true;
    } catch {
      this._error.set('Không thể hoãn công việc.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async deferAllOverdue(targetDate: string): Promise<boolean> {
    const overdueIds = this.overdueTasks().map((t) => t.id);
    if (overdueIds.length === 0) return true;

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client
        .from('tasks')
        .update({ do_date: targetDate })
        .in('id', overdueIds);

      if (error) {
        this._error.set('Không thể hoãn hàng loạt việc quá hạn.');
        return false;
      }

      await this.loadDayData(this._selectedDate());
      return true;
    } catch {
      this._error.set('Không thể hoãn hàng loạt việc quá hạn.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async createCalendarEvent(payload: CreateCalendarEventPayload): Promise<boolean> {
    const title = payload.title.trim();
    if (!title) {
      this._error.set('Vui lòng nhập tên lịch cố định.');
      return false;
    }

    const dateStr = this._selectedDate();
    const startAt = `${dateStr}T${payload.start_time}:00`;
    const endAt = `${dateStr}T${payload.end_time}:00`;

    if (endAt <= startAt) {
      this._error.set('Giờ kết thúc phải lớn hơn giờ bắt đầu (VAL-D04).');
      return false;
    }

    const user = this.authService.currentUser();
    const workspace = this.authService.activeWorkspace();
    if (!user || !workspace) {
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client.from('calendar_events').insert({
        user_id: user.id,
        workspace_id: workspace.id,
        title,
        category: payload.category,
        start_at: startAt,
        end_at: endAt,
      });

      if (error) {
        this._error.set('Không thể thêm lịch cố định.');
        return false;
      }

      await Promise.all([
        this.loadCalendarEvents(dateStr, user.id),
        this.loadDailyCapacity(dateStr),
      ]);
      return true;
    } catch {
      this._error.set('Không thể thêm lịch cố định.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async deleteCalendarEvent(eventId: string): Promise<boolean> {
    const user = this.authService.currentUser();
    if (!user) return false;

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client
        .from('calendar_events')
        .delete()
        .eq('id', eventId);

      if (error) {
        this._error.set('Không thể xóa lịch cố định.');
        return false;
      }

      const dateStr = this._selectedDate();
      await Promise.all([
        this.loadCalendarEvents(dateStr, user.id),
        this.loadDailyCapacity(dateStr),
      ]);
      return true;
    } catch {
      this._error.set('Không thể xóa lịch cố định.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  private async loadWeekdayCapacities(userId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('capacity_settings')
      .select('weekday, available_hours')
      .eq('user_id', userId)
      .is('override_date', null);

    if (error || !data) {
      return;
    }

    const map = new Map<number, number>();
    for (const row of data as Array<{ weekday: number | null; available_hours: number }>) {
      if (row.weekday !== null) {
        map.set(row.weekday, Number(row.available_hours));
      }
    }

    this._weekdaySettings.set(
      WEEKDAY_LABELS.map((w) => ({
        ...w,
        available_hours: map.get(w.weekday) ?? 6,
      }))
    );
  }

  async upsertWeekdayCapacity(
    weekday: number,
    availableHoursInput: number | string
  ): Promise<boolean> {
    if (weekday < 0 || weekday > 6) {
      this._error.set('Thứ trong tuần phải từ 0 đến 6 (VAL-D06).');
      return false;
    }

    const hoursCheck = parseNumericHours(availableHoursInput, 'Giờ khả dụng');
    if (!hoursCheck.valid || hoursCheck.value === undefined || hoursCheck.value > 24) {
      this._error.set('Số giờ khả dụng theo thứ phải từ 0 đến 24.');
      return false;
    }

    const user = this.authService.currentUser();
    if (!user) return false;

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { data: existing, error: findError } = await this.supabase.client
        .from('capacity_settings')
        .select('id')
        .eq('user_id', user.id)
        .eq('weekday', weekday)
        .is('override_date', null)
        .maybeSingle();

      if (findError) {
        this._error.set('Không thể lưu định mức theo thứ.');
        return false;
      }

      if (existing?.id) {
        const { error: updErr } = await this.supabase.client
          .from('capacity_settings')
          .update({ available_hours: hoursCheck.value })
          .eq('id', existing.id);
        if (updErr) {
          this._error.set('Không thể lưu định mức theo thứ.');
          return false;
        }
      } else {
        const { error: insErr } = await this.supabase.client
          .from('capacity_settings')
          .insert({
            user_id: user.id,
            weekday,
            override_date: null,
            available_hours: hoursCheck.value,
          });
        if (insErr) {
          this._error.set('Không thể lưu định mức theo thứ.');
          return false;
        }
      }

      await Promise.all([
        this.loadWeekdayCapacities(user.id),
        this.loadDailyCapacity(this._selectedDate()),
      ]);
      return true;
    } catch {
      this._error.set('Không thể lưu định mức theo thứ.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }
}
