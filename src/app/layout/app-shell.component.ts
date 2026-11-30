import { Component, HostListener, OnInit, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { AuthService } from '../core/services/auth.service';
import { TodayCapacityService } from '../core/services/today-capacity.service';
import { TasksManagerService } from '../core/services/tasks-manager.service';
import { TaskPriority, TaskStatus } from '../core/models/today.models';
import { getSoftDeadlineWarning } from '../core/utils/validation.utils';

type ShellTab = 'today' | 'tasks' | 'reading' | 'resources';

interface ShellNavItem {
  key: ShellTab;
  label: string;
  icon: string;
  badge?: string;
}

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet],
  templateUrl: './app-shell.component.html',
})
export class AppShellComponent implements OnInit {
  protected readonly authService = inject(AuthService);
  protected readonly todayService = inject(TodayCapacityService);
  protected readonly tasksService = inject(TasksManagerService);
  private readonly router = inject(Router);
  protected readonly activeTab = signal<ShellTab>('today');
  protected readonly globalSearch = signal<string>('');

  // Global Quick Add Modal (Stitch nhậpNhanhTask.html SCR-M1)
  protected readonly qaTitle = signal<string>('');
  protected readonly qaContextId = signal<string>('');
  protected readonly qaProjectId = signal<string>('');
  protected readonly qaDoDate = signal<string>('');
  protected readonly qaDeadlineMode = signal<'soft' | 'hard'>('hard');
  protected readonly qaSoftDeadline = signal<string>('');
  protected readonly qaHardDeadline = signal<string>('');
  protected readonly qaEstHours = signal<string>('1.5');
  protected readonly qaPriority = signal<TaskPriority>('medium');
  protected readonly qaScheduleToday = signal<boolean>(true);

  protected readonly qaFilteredProjects = computed(() => {
    const ctxId = this.qaContextId();
    const all = this.tasksService.projects();
    if (!ctxId) return all;
    const matched = all.filter((p) => p.context_id === ctxId);
    return matched.length > 0 ? matched : all;
  });

  protected readonly qaSoftDeadlineWarning = computed(() =>
    getSoftDeadlineWarning(this.qaSoftDeadline(), this.qaHardDeadline())
  );

  constructor() {
    effect(() => {
      if (this.tasksService.quickAddOpen()) {
        const defaultStatus = this.tasksService.quickAddDefaultStatus();
        const contexts = this.authService.contexts();
        const projects = this.tasksService.projects();
        this.qaTitle.set('');
        this.qaContextId.set(contexts[0]?.id ?? '');
        this.qaProjectId.set(projects[0]?.id ?? '');
        this.qaScheduleToday.set(defaultStatus !== 'backlog');
        this.qaDoDate.set(
          defaultStatus === 'backlog' ? '' : this.todayService.selectedDate()
        );
        this.qaDeadlineMode.set('hard');
        this.qaSoftDeadline.set('');
        this.qaHardDeadline.set('');
        this.qaEstHours.set('1.5');
        this.qaPriority.set('medium');
      }
    });
  }

  protected readonly navItems: ShellNavItem[] = [
    { key: 'today', label: 'Hôm nay', icon: 'today' },
    { key: 'tasks', label: 'Công việc', icon: 'checklist' },
    { key: 'reading', label: 'Đọc & FSRS', icon: 'menu_book' },
    { key: 'resources', label: 'Kho tri thức', icon: 'folder_special' },
  ];

  protected readonly displayUserName = computed(() => {
    const profile = this.authService.userProfile();
    if (profile?.display_name) {
      return profile.display_name;
    }
    const email = this.authService.currentUser()?.email ?? '';
    return email ? email.split('@')[0] : 'Bạn';
  });

  protected readonly userInitial = computed(() => {
    const name = this.displayUserName().trim();
    return name ? name.charAt(0).toUpperCase() : 'K';
  });

  protected readonly activeTabLabel = computed(() => {
    const current = this.navItems.find((item) => item.key === this.activeTab());
    return current?.label ?? 'Hôm nay';
  });

  protected readonly headerCapacitySummary = computed(() => {
    const cap = this.todayService.capacity();
    if (!cap) return '0h / 6h';
    const net = Math.max(Number((cap.available_hours - cap.fixed_hours).toFixed(1)), 0);
    return `${cap.scheduled_hours}h / ${net}h`;
  });

  @HostListener('window:keydown', ['$event'])
  protected onWindowKeydown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.openQuickAddToday();
    } else if (event.key === 'Escape' && this.tasksService.quickAddOpen()) {
      this.closeQuickAddModal();
    }
  }

  protected openQuickAddToday(): void {
    this.tasksService.openQuickAdd('todo');
    setTimeout(() => {
      const el = document.getElementById('qa-modal-title-input') as HTMLInputElement | null;
      el?.focus();
    }, 60);
  }

  protected closeQuickAddModal(): void {
    this.tasksService.closeQuickAdd();
  }

  protected selectQaContext(contextId: string): void {
    this.qaContextId.set(contextId);
    const matched = this.tasksService.projects().find((p) => p.context_id === contextId);
    if (matched) {
      this.qaProjectId.set(matched.id);
    }
  }

  protected contextPillStyle(name: string, active: boolean): string {
    const n = name.toLowerCase();
    const ring = active ? 'ring-2 ring-primary/40 font-bold' : 'opacity-85 hover:opacity-100';
    if (n.includes('life') || n.includes('đoàn')) {
      return `bg-[#FFE4E6] text-[#9F1239] border-[#FECDD3] shadow-[0_2px_0_0_#FECDD3] ${ring}`;
    }
    if (n.includes('read') || n.includes('đọc')) {
      return `bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0] shadow-[0_2px_0_0_#BBF7D0] ${ring}`;
    }
    if (n.includes('personal') || n.includes('khóa')) {
      return `bg-[#FEF3C7] text-[#B45309] border-[#FDE68A] shadow-[0_2px_0_0_#FDE68A] ${ring}`;
    }
    return `bg-[#E0F2FE] text-[#0369A1] border-[#BAE6FD] shadow-[0_2px_0_0_#BAE6FD] ${ring}`;
  }

  protected async submitGlobalQuickAdd(event: Event): Promise<void> {
    event.preventDefault();
    const status: TaskStatus = this.qaScheduleToday()
      ? this.tasksService.quickAddDefaultStatus() === 'backlog'
        ? 'todo'
        : this.tasksService.quickAddDefaultStatus()
      : 'backlog';

    const ok = await this.tasksService.createTask({
      title: this.qaTitle(),
      context_id: this.qaContextId() || undefined,
      project_id: this.qaProjectId() || undefined,
      status,
      priority: this.qaPriority(),
      do_date: status === 'backlog' ? null : this.qaDoDate() || this.todayService.selectedDate(),
      soft_deadline: this.qaSoftDeadline() || null,
      hard_deadline: this.qaHardDeadline() || null,
      est_hours: this.qaEstHours(),
    });

    if (ok) {
      this.tasksService.closeQuickAdd();
      await this.todayService.loadDayData(this.todayService.selectedDate());
    }
  }

  protected onGlobalSearchInput(value: string): void {
    this.globalSearch.set(value);
    this.tasksService.setSearchQuery(value);
    if (value.trim() && !this.router.url.startsWith('/tasks')) {
      this.selectTab('tasks');
    }
  }

  ngOnInit(): void {
    if (this.router.url.startsWith('/tasks')) {
      this.activeTab.set('tasks');
    } else if (this.router.url.startsWith('/reading')) {
      this.activeTab.set('reading');
    } else if (this.router.url.startsWith('/resources')) {
      this.activeTab.set('resources');
    } else {
      this.activeTab.set('today');
    }
  }

  protected selectTab(tab: ShellTab): void {
    this.activeTab.set(tab);
    if (tab === 'today') {
      void this.router.navigate(['/today']);
    } else if (tab === 'tasks') {
      void this.router.navigate(['/tasks']);
    } else if (tab === 'reading') {
      void this.router.navigate(['/reading']);
    } else if (tab === 'resources') {
      void this.router.navigate(['/resources']);
    }
  }

  protected async onSignOut(): Promise<void> {
    await this.authService.signOut();
  }
}
