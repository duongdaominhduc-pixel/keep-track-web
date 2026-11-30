import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TodayCapacityService } from '../../core/services/today-capacity.service';
import { AuthService } from '../../core/services/auth.service';
import { TasksManagerService } from '../../core/services/tasks-manager.service';
import {
  SmartViewTab,
  TaskPriority,
  TaskStatus,
  TodayTask,
} from '../../core/models/today.models';

@Component({
  selector: 'app-today-page',
  imports: [],
  templateUrl: './today-page.component.html',
})
export class TodayPageComponent implements OnInit {
  protected readonly todayService = inject(TodayCapacityService);
  protected readonly authService = inject(AuthService);
  protected readonly tasksService = inject(TasksManagerService);
  private readonly router = inject(Router);

  protected readonly quickTitle = signal<string>('');
  protected readonly quickHours = signal<string>('1');
  protected readonly quickPriority = signal<TaskPriority>('medium');
  protected readonly quickProjectId = signal<string>('');
  protected readonly quickHardDeadline = signal<string>('');

  protected readonly overrideHours = signal<number>(6);
  protected readonly blockingTask = signal<TodayTask | null>(null);
  protected readonly blockerReason = signal<string>('');
  protected readonly blockerPic = signal<string>('');

  // Fixed Calendar Event Form (FR-12)
  protected readonly isEventFormOpen = signal<boolean>(false);
  protected readonly newEventTitle = signal<string>('');
  protected readonly newEventCategory = signal<'class' | 'meeting' | 'personal'>('class');
  protected readonly newEventStart = signal<string>('08:00');
  protected readonly newEventEnd = signal<string>('10:00');

  // Weekday Capacity Editor (FR-11)
  protected readonly isWeekdayConfigOpen = signal<boolean>(false);
  protected readonly selectedWeekday = signal<number>(1);
  protected readonly weekdayHours = signal<string>('6');

  protected readonly capacityBadge = computed(() => {
    const cap = this.todayService.capacity();
    if (!cap) {
      return {
        label: 'An toàn (safe)',
        classes: 'bg-leaf-soft text-leaf border-leaf/25',
        barClass: 'bg-leaf',
      };
    }
    if (cap.status_flag === 'overload') {
      return {
        label: 'Quá tải (overload)',
        classes: 'bg-coral/15 text-coral border-coral/35',
        barClass: 'bg-coral',
      };
    }
    if (cap.status_flag === 'warning') {
      return {
        label: 'Cảnh báo (warning)',
        classes: 'bg-butter text-ink border-ink/20',
        barClass: 'bg-amber-500',
      };
    }
    return {
      label: 'An toàn (safe)',
      classes: 'bg-leaf-soft text-leaf border-leaf/25',
      barClass: 'bg-leaf',
    };
  });

  protected readonly capacityBarWidth = computed(() => {
    const pct = this.todayService.capacity()?.utilization_pct ?? 0;
    return Math.min(Math.max(pct, 0), 100);
  });

  protected readonly netAvailableHours = computed(() => {
    const cap = this.todayService.capacity();
    if (!cap) return 6;
    return Math.max(Number((cap.available_hours - cap.fixed_hours).toFixed(2)), 0);
  });

  constructor() {
    effect(() => {
      const cap = this.todayService.capacity();
      if (cap) {
        this.overrideHours.set(cap.available_hours);
      }
    });
  }

  ngOnInit(): void {
    void this.todayService.loadDayData();
  }

  protected async onDateChange(dateStr: string): Promise<void> {
    if (!dateStr) return;
    await this.todayService.loadDayData(dateStr);
  }

  protected async onQuickAddSubmit(event: Event): Promise<void> {
    event.preventDefault();
    const ok = await this.todayService.quickAddTask({
      title: this.quickTitle(),
      est_hours: this.quickHours(),
      priority: this.quickPriority(),
      project_id: this.quickProjectId() || undefined,
      hard_deadline: this.quickHardDeadline() || null,
    });

    if (ok) {
      this.quickTitle.set('');
      this.quickHours.set('1');
      this.quickHardDeadline.set('');
    }
  }

  protected setSmartView(tab: SmartViewTab): void {
    this.todayService.setSmartView(tab);
  }

  protected async onDeferToTomorrow(task: TodayTask): Promise<void> {
    const base = this.todayService.selectedDate();
    const [y, m, d] = base.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    dt.setDate(dt.getDate() + 1);
    const tomorrowIso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    await this.todayService.deferTask(task.id, tomorrowIso);
  }

  protected async onDeferAllOverdue(): Promise<void> {
    const base = this.todayService.selectedDate();
    const [y, m, d] = base.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    dt.setDate(dt.getDate() + 1);
    const tomorrowIso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    await this.todayService.deferAllOverdue(tomorrowIso);
  }

  protected startFocusSession(): void {
    void this.router.navigate(['/reading']);
  }

  protected async onCreateCalendarEvent(event: Event): Promise<void> {
    event.preventDefault();
    const ok = await this.todayService.createCalendarEvent({
      title: this.newEventTitle(),
      category: this.newEventCategory(),
      start_time: this.newEventStart(),
      end_time: this.newEventEnd(),
    });
    if (ok) {
      this.newEventTitle.set('');
      this.isEventFormOpen.set(false);
    }
  }

  protected async onDeleteCalendarEvent(eventId: string): Promise<void> {
    await this.todayService.deleteCalendarEvent(eventId);
  }

  protected async onSaveWeekdayCapacity(event: Event): Promise<void> {
    event.preventDefault();
    await this.todayService.upsertWeekdayCapacity(
      this.selectedWeekday(),
      this.weekdayHours()
    );
  }

  protected async onSaveCapacityOverride(): Promise<void> {
    await this.todayService.upsertDailyCapacityOverride(
      this.todayService.selectedDate(),
      Number(this.overrideHours())
    );
  }

  protected async onStatusSelectChange(task: TodayTask, nextStatus: string): Promise<void> {
    const status = nextStatus as TaskStatus;
    if (status === 'blocked') {
      this.openBlockerModal(task);
      return;
    }
    await this.todayService.updateTaskStatus(task.id, status);
  }

  protected async toggleDone(task: TodayTask): Promise<void> {
    const nextStatus: TaskStatus = task.status === 'done' ? 'todo' : 'done';
    await this.todayService.updateTaskStatus(task.id, nextStatus);
  }

  protected openBlockerModal(task: TodayTask): void {
    this.todayService.clearError();
    this.blockingTask.set(task);
    this.blockerReason.set(task.blocker_reason ?? '');
    this.blockerPic.set(task.pic_name ?? '');
  }

  protected closeBlockerModal(): void {
    this.blockingTask.set(null);
    this.blockerReason.set('');
    this.blockerPic.set('');
    this.todayService.clearError();
  }

  protected async confirmBlockedStatus(event: Event): Promise<void> {
    event.preventDefault();
    const task = this.blockingTask();
    if (!task) return;

    const ok = await this.todayService.updateTaskStatus(
      task.id,
      'blocked',
      this.blockerReason(),
      this.blockerPic()
    );
    if (ok) {
      this.closeBlockerModal();
    }
  }

  protected priorityLabel(priority: TaskPriority): string {
    if (priority === 'high') return 'Cao';
    if (priority === 'low') return 'Thấp';
    return 'Trung bình';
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
}
