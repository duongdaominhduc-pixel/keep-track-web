import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { TasksManagerService } from '../../core/services/tasks-manager.service';
import { AuthService } from '../../core/services/auth.service';
import { TaskPriority, TaskStatus } from '../../core/models/today.models';
import { ProjectType, TaskDetail, TaskViewMode } from '../../core/models/tasks-manager.models';
import { getSoftDeadlineWarning } from '../../core/utils/validation.utils';

@Component({
  selector: 'app-tasks-page',
  imports: [],
  templateUrl: './tasks-page.component.html',
})
export class TasksPageComponent implements OnInit {
  protected readonly tasksService = inject(TasksManagerService);
  protected readonly authService = inject(AuthService);

  protected readonly viewMode = signal<TaskViewMode>('kanban');

  // Create Task Modal (nhậpNhanhTask.html)
  protected readonly isCreateModalOpen = signal<boolean>(false);
  protected readonly newTitle = signal<string>('');
  protected readonly newSection = signal<string>('');
  protected readonly newStatus = signal<TaskStatus>('backlog');
  protected readonly newPriority = signal<TaskPriority>('medium');
  protected readonly newProjectId = signal<string>('');
  protected readonly newContextId = signal<string>('');
  protected readonly newDoDate = signal<string>('');
  protected readonly newSoftDeadline = signal<string>('');
  protected readonly newHardDeadline = signal<string>('');
  protected readonly newEstHours = signal<string>('1');
  protected readonly newBlockerReason = signal<string>('');
  protected readonly newPicName = signal<string>('');

  // Slide-over Detail Drawer (nhậpNhanhTask.html SCR-02)
  protected readonly selectedTask = signal<TaskDetail | null>(null);
  protected readonly editTitle = signal<string>('');
  protected readonly editSection = signal<string>('');
  protected readonly editStatus = signal<TaskStatus>('todo');
  protected readonly editPriority = signal<TaskPriority>('medium');
  protected readonly editProjectId = signal<string>('');
  protected readonly editContextId = signal<string>('');
  protected readonly editDoDate = signal<string>('');
  protected readonly editSoftDeadline = signal<string>('');
  protected readonly editHardDeadline = signal<string>('');
  protected readonly editEstHours = signal<string>('1');
  protected readonly editActualHours = signal<string>('0');
  protected readonly editBlockerReason = signal<string>('');
  protected readonly editPicName = signal<string>('');
  protected readonly newSubtaskTitle = signal<string>('');

  protected readonly createSoftDeadlineWarning = computed(() =>
    getSoftDeadlineWarning(this.newSoftDeadline(), this.newHardDeadline())
  );

  protected readonly editSoftDeadlineWarning = computed(() =>
    getSoftDeadlineWarning(this.editSoftDeadline(), this.editHardDeadline())
  );

  // Create Project Modal
  protected readonly isProjectModalOpen = signal<boolean>(false);
  protected readonly projectName = signal<string>('');
  protected readonly projectContextId = signal<string>('');
  protected readonly projectType = signal<ProjectType>('course');

  protected readonly activeContextLabel = computed(() => {
    const id = this.tasksService.selectedContextId();
    if (id === 'all') return 'Tất cả Bối cảnh';
    return this.authService.contexts().find((c) => c.id === id)?.name ?? 'Bối cảnh';
  });

  ngOnInit(): void {
    void this.tasksService.loadWorkspaceTasks();
  }

  protected setViewMode(mode: TaskViewMode): void {
    this.viewMode.set(mode);
  }

  protected openCreateModal(defaultStatus: TaskStatus = 'backlog'): void {
    this.tasksService.openQuickAdd(defaultStatus);
  }

  protected closeCreateModal(): void {
    this.isCreateModalOpen.set(false);
    this.tasksService.clearError();
  }

  protected async submitCreateTask(event: Event): Promise<void> {
    event.preventDefault();
    const ok = await this.tasksService.createTask({
      title: this.newTitle(),
      section: this.newSection(),
      status: this.newStatus(),
      priority: this.newPriority(),
      project_id: this.newProjectId() || undefined,
      context_id: this.newContextId() || undefined,
      do_date: this.newDoDate() || null,
      soft_deadline: this.newSoftDeadline() || null,
      hard_deadline: this.newHardDeadline() || null,
      est_hours: this.newEstHours(),
      blocker_reason: this.newBlockerReason(),
      pic_name: this.newPicName(),
    });
    if (ok) {
      this.closeCreateModal();
    }
  }

  protected openDetailDrawer(task: TaskDetail): void {
    this.tasksService.clearError();
    this.selectedTask.set(task);
    this.editTitle.set(task.title);
    this.editSection.set(task.section ?? '');
    this.editStatus.set(task.status);
    this.editPriority.set(task.priority);
    this.editProjectId.set(task.project_id);
    this.editContextId.set(task.context_id);
    this.editDoDate.set(task.do_date ?? '');
    this.editSoftDeadline.set(task.soft_deadline ?? '');
    this.editHardDeadline.set(task.hard_deadline ?? '');
    this.editEstHours.set(String(task.est_hours));
    this.editActualHours.set(String(task.actual_hours ?? 0));
    this.editBlockerReason.set(task.blocker_reason ?? '');
    this.editPicName.set(task.pic_name ?? '');
    this.newSubtaskTitle.set('');
    void this.tasksService.loadDeadlineHistory(task.id);
  }

  protected closeDetailDrawer(): void {
    this.selectedTask.set(null);
    this.tasksService.clearError();
  }

  protected async submitUpdateTask(event: Event): Promise<void> {
    event.preventDefault();
    const task = this.selectedTask();
    if (!task) return;

    const ok = await this.tasksService.updateTask(task.id, {
      title: this.editTitle(),
      section: this.editSection(),
      status: this.editStatus(),
      priority: this.editPriority(),
      project_id: this.editProjectId(),
      context_id: this.editContextId(),
      do_date: this.editDoDate() || null,
      soft_deadline: this.editSoftDeadline() || null,
      hard_deadline: this.editHardDeadline() || null,
      est_hours: this.editEstHours(),
      actual_hours: this.editActualHours(),
      blocker_reason: this.editBlockerReason(),
      pic_name: this.editPicName(),
    });

    if (ok) {
      const updated = this.tasksService.allTasks().find((t) => t.id === task.id) ?? null;
      this.selectedTask.set(updated);
    }
  }

  protected async onAddSubtask(event: Event): Promise<void> {
    event.preventDefault();
    const task = this.selectedTask();
    if (!task) return;
    const ok = await this.tasksService.createSubtask(task, this.newSubtaskTitle());
    if (ok) {
      this.newSubtaskTitle.set('');
    }
  }

  protected async onToggleSubtask(subtask: TaskDetail): Promise<void> {
    await this.tasksService.toggleSubtaskDone(subtask);
  }

  protected async onDeleteSelectedTask(): Promise<void> {
    const task = this.selectedTask();
    if (!task) return;
    const ok = await this.tasksService.deleteTask(task.id);
    if (ok) {
      this.closeDetailDrawer();
    }
  }

  protected openProjectModal(): void {
    this.tasksService.clearError();
    this.projectName.set('');
    this.projectContextId.set(this.authService.contexts()[0]?.id ?? '');
    this.projectType.set('course');
    this.isProjectModalOpen.set(true);
  }

  protected closeProjectModal(): void {
    this.isProjectModalOpen.set(false);
    this.tasksService.clearError();
  }

  protected async submitCreateProject(event: Event): Promise<void> {
    event.preventDefault();
    const ok = await this.tasksService.createProject(
      this.projectName(),
      this.projectContextId(),
      this.projectType()
    );
    if (ok) {
      this.closeProjectModal();
    }
  }

  protected statusLabel(status: TaskStatus): string {
    switch (status) {
      case 'backlog':
        return 'Backlog';
      case 'todo':
        return 'Cần làm';
      case 'in_progress':
        return 'Đang làm';
      case 'blocked':
        return 'Bị chặn';
      case 'done':
        return 'Hoàn thành';
      case 'overdue':
        return 'Quá hạn';
    }
  }

  protected priorityLabel(priority: TaskPriority): string {
    if (priority === 'high') return 'Cao';
    if (priority === 'low') return 'Thấp';
    return 'Trung bình';
  }

  protected fieldChangedLabel(field: 'do_date' | 'soft_deadline' | 'hard_deadline'): string {
    if (field === 'do_date') return 'Ngày làm (Do-Date)';
    if (field === 'soft_deadline') return 'Hạn mềm (Soft DL)';
    return 'Hạn cứng (Hard DL)';
  }

  protected subtaskStats(taskId: string): { done: number; total: number } {
    const subs = this.tasksService.subtasksMap()[taskId] ?? [];
    return {
      done: subs.filter((s) => s.status === 'done').length,
      total: subs.length,
    };
  }
}
