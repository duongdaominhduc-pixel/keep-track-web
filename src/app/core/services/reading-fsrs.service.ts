import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase';
import { AuthService } from './auth.service';
import { TaskStatus } from '../models/today.models';
import {
  BookChapterTask,
  BookProject,
  FocusMode,
  FsrsCard,
  FsrsRating,
  FsrsState,
  RetrospectiveNote,
  StudyLayer,
} from '../models/reading-fsrs.models';

@Injectable({
  providedIn: 'root',
})
export class ReadingFsrsService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);

  private readonly _books = signal<BookProject[]>([]);
  private readonly _selectedBookId = signal<string>('');
  private readonly _chapters = signal<BookChapterTask[]>([]);
  private readonly _fsrsCards = signal<FsrsCard[]>([]);
  private readonly _retroNotes = signal<RetrospectiveNote[]>([]);
  private readonly _isLoading = signal<boolean>(false);
  private readonly _isSaving = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  readonly books = this._books.asReadonly();
  readonly selectedBookId = this._selectedBookId.asReadonly();
  readonly chapters = this._chapters.asReadonly();
  readonly fsrsCards = this._fsrsCards.asReadonly();
  readonly retroNotes = this._retroNotes.asReadonly();
  readonly isLoading = this._isLoading.asReadonly();
  readonly isSaving = this._isSaving.asReadonly();
  readonly error = this._error.asReadonly();

  readonly selectedBook = computed(() => {
    const id = this._selectedBookId();
    return this._books().find((b) => b.id === id) ?? this._books()[0] ?? null;
  });

  readonly dueCards = computed(() => {
    const nowMs = Date.now();
    return this._fsrsCards().filter((card) => new Date(card.due_date).getTime() <= nowMs);
  });

  readonly bookProgressPct = computed(() => {
    const list = this._chapters();
    if (list.length === 0) return 0;
    const doneCount = list.filter((c) => c.status === 'done').length;
    return Math.round((doneCount / list.length) * 100);
  });

  readonly completedChaptersCount = computed(
    () => this._chapters().filter((c) => c.status === 'done').length
  );

  clearError(): void {
    this._error.set(null);
  }

  async selectBook(bookId: string): Promise<void> {
    this._selectedBookId.set(bookId);
    await Promise.all([
      this.loadBookChapters(bookId),
      this.loadRetrospectiveNotes(bookId),
    ]);
  }

  async loadReadingData(): Promise<void> {
    const user = this.authService.currentUser();
    const workspace = this.authService.activeWorkspace();
    if (!user || !workspace) {
      this._books.set([]);
      this._chapters.set([]);
      this._fsrsCards.set([]);
      this._retroNotes.set([]);
      return;
    }

    this._isLoading.set(true);
    this._error.set(null);

    try {
      await this.loadBooks(workspace.id);
      const books = this._books();

      if (books.length > 0) {
        const currentValid = books.some((b) => b.id === this._selectedBookId());
        const targetId = currentValid ? this._selectedBookId() : books[0].id;
        this._selectedBookId.set(targetId);

        await Promise.all([
          this.loadBookChapters(targetId),
          this.loadRetrospectiveNotes(targetId),
        ]);
      } else {
        this._selectedBookId.set('');
        this._chapters.set([]);
        this._retroNotes.set([]);
      }

      await this.loadFsrsQueue(workspace.id);
    } catch {
      this._error.set('Không thể tải dữ liệu đọc sách & FSRS.');
    } finally {
      this._isLoading.set(false);
    }
  }

  private async loadBooks(workspaceId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('projects')
      .select(
        'id, workspace_id, context_id, name, is_archived, created_at, academic_terms(is_archived)'
      )
      .eq('workspace_id', workspaceId)
      .eq('project_type', 'book')
      .eq('is_archived', false)
      .order('created_at', { ascending: true });

    if (error) {
      throw error;
    }

    const filtered: BookProject[] = [];
    for (const raw of (data ?? []) as Array<Record<string, unknown>>) {
      const term = raw['academic_terms'] as { is_archived: boolean } | null;
      if (term?.is_archived) {
        continue;
      }
      filtered.push({
        id: String(raw['id']),
        workspace_id: String(raw['workspace_id']),
        context_id: String(raw['context_id']),
        name: String(raw['name']),
        is_archived: Boolean(raw['is_archived']),
        created_at: String(raw['created_at']),
      });
    }

    this._books.set(filtered);
  }

  private async loadBookChapters(bookId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('tasks')
      .select(
        `
        id, workspace_id, owner_id, context_id, project_id, title, status,
        study_layer, est_hours, actual_hours, hard_deadline, created_at,
        fsrs_cards ( id, task_id, stability, difficulty, state, reps, lapses, due_date )
      `
      )
      .eq('project_id', bookId)
      .order('created_at', { ascending: true });

    if (error) {
      throw error;
    }

    const mapped: BookChapterTask[] = [];
    for (const raw of (data ?? []) as Array<Record<string, unknown>>) {
      const rawCard = raw['fsrs_cards'];
      const cardObj = Array.isArray(rawCard) ? rawCard[0] : rawCard;

      mapped.push({
        id: String(raw['id']),
        workspace_id: String(raw['workspace_id']),
        owner_id: String(raw['owner_id']),
        context_id: String(raw['context_id']),
        project_id: String(raw['project_id']),
        title: String(raw['title']),
        status: raw['status'] as TaskStatus,
        study_layer: ((raw['study_layer'] as number | null) ?? 1) as StudyLayer,
        est_hours: Number(raw['est_hours'] ?? 0),
        actual_hours: Number(raw['actual_hours'] ?? 0),
        hard_deadline: (raw['hard_deadline'] as string | null) ?? null,
        created_at: String(raw['created_at']),
        fsrs_card: cardObj
          ? {
              id: String((cardObj as Record<string, unknown>)['id']),
              task_id: String((cardObj as Record<string, unknown>)['task_id']),
              stability: Number((cardObj as Record<string, unknown>)['stability'] ?? 0),
              difficulty: Number((cardObj as Record<string, unknown>)['difficulty'] ?? 5),
              state: (cardObj as Record<string, unknown>)['state'] as FsrsState,
              reps: Number((cardObj as Record<string, unknown>)['reps'] ?? 0),
              lapses: Number((cardObj as Record<string, unknown>)['lapses'] ?? 0),
              due_date: String((cardObj as Record<string, unknown>)['due_date']),
            }
          : null,
      });
    }

    this._chapters.set(mapped);
  }

  private async loadFsrsQueue(workspaceId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('fsrs_cards')
      .select(
        `
        id, task_id, stability, difficulty, state, reps, lapses, due_date,
        tasks!inner ( id, title, workspace_id, project_id, projects ( name, is_archived ) )
      `
      )
      .eq('tasks.workspace_id', workspaceId)
      .order('due_date', { ascending: true });

    if (error) {
      throw error;
    }

    const cards: FsrsCard[] = [];
    for (const raw of (data ?? []) as Array<Record<string, unknown>>) {
      const task = raw['tasks'] as
        | {
            id: string;
            title: string;
            projects?: { name: string; is_archived: boolean } | null;
          }
        | null;

      if (task?.projects?.is_archived) {
        continue;
      }

      cards.push({
        id: String(raw['id']),
        task_id: String(raw['task_id']),
        stability: Number(raw['stability'] ?? 0),
        difficulty: Number(raw['difficulty'] ?? 5),
        state: raw['state'] as FsrsState,
        reps: Number(raw['reps'] ?? 0),
        lapses: Number(raw['lapses'] ?? 0),
        due_date: String(raw['due_date']),
        task_title: task?.title ?? 'Chương sách',
        project_name: task?.projects?.name ?? '',
      });
    }

    this._fsrsCards.set(cards);
  }

  private async loadRetrospectiveNotes(bookId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('retrospective_notes')
      .select('id, user_id, project_id, task_id, went_well, to_improve, next_action, created_at')
      .eq('project_id', bookId)
      .order('created_at', { ascending: false });

    if (!error && data) {
      this._retroNotes.set(data as RetrospectiveNote[]);
    }
  }

  async createBook(name: string): Promise<boolean> {
    const trimmed = name.trim();
    if (!trimmed) {
      this._error.set('Vui lòng nhập tên đầu sách.');
      return false;
    }

    const workspace = this.authService.activeWorkspace();
    const contexts = this.authService.contexts();
    if (!workspace || contexts.length === 0) {
      this._error.set('Chưa sẵn sàng không gian làm việc.');
      return false;
    }

    const readingCtx =
      contexts.find((c) => c.name.toLowerCase() === 'reading') ?? contexts[0];

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { data, error } = await this.supabase.client
        .from('projects')
        .insert({
          workspace_id: workspace.id,
          context_id: readingCtx.id,
          name: trimmed,
          project_type: 'book',
        })
        .select('id')
        .single();

      if (error || !data) {
        this._error.set('Không thể tạo đầu sách mới.');
        return false;
      }

      this._selectedBookId.set(String(data.id));
      await this.loadReadingData();
      return true;
    } catch {
      this._error.set('Không thể tạo đầu sách mới.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async addChapter(
    bookId: string,
    title: string,
    studyLayer: StudyLayer = 1,
    estHours = 1
  ): Promise<boolean> {
    const trimmed = title.trim();
    if (!trimmed) {
      this._error.set('Vui lòng nhập tên chương sách.');
      return false;
    }

    const user = this.authService.currentUser();
    const book = this._books().find((b) => b.id === bookId);
    if (!user || !book) {
      this._error.set('Vui lòng chọn đầu sách trước.');
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client.from('tasks').insert({
        workspace_id: book.workspace_id,
        owner_id: user.id,
        context_id: book.context_id,
        project_id: book.id,
        title: trimmed,
        status: 'todo',
        priority: 'medium',
        study_layer: studyLayer,
        est_hours: Math.max(0, estHours),
      });

      if (error) {
        this._error.set('Không thể thêm chương sách mới.');
        return false;
      }

      await this.loadReadingData();
      return true;
    } catch {
      this._error.set('Không thể thêm chương sách mới.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async updateChapterLayerOrStatus(
    chapterId: string,
    studyLayer: StudyLayer,
    status: TaskStatus
  ): Promise<boolean> {
    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client
        .from('tasks')
        .update({ study_layer: studyLayer, status })
        .eq('id', chapterId);

      if (error) {
        this._error.set('Không thể cập nhật tiến độ chương.');
        return false;
      }

      await this.loadReadingData();
      return true;
    } catch {
      this._error.set('Không thể cập nhật tiến độ chương.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async createFsrsCard(taskId: string): Promise<boolean> {
    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client.from('fsrs_cards').insert({
        task_id: taskId,
        stability: 0,
        difficulty: 5.0,
        state: 'new',
        reps: 0,
        lapses: 0,
        due_date: new Date().toISOString(),
      });

      if (error) {
        this._error.set('Không thể tạo thẻ FSRS cho chương này.');
        return false;
      }

      await this.loadReadingData();
      return true;
    } catch {
      this._error.set('Không thể tạo thẻ FSRS cho chương này.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async reviewFsrsCard(card: FsrsCard, rating: FsrsRating): Promise<boolean> {
    let nextLapses = card.lapses;
    const nextReps = card.reps + 1;
    let nextDifficulty = card.difficulty;
    let nextStability = card.stability;
    let nextState: FsrsState = card.state;
    let intervalDays = 1;

    if (rating === 'again') {
      nextLapses += 1;
      nextDifficulty = Math.min(10.0, card.difficulty + 0.8);
      nextStability = Math.max(0.5, card.stability * 0.5);
      nextState = card.reps > 0 ? 'relearning' : 'learning';
      intervalDays = 0;
    } else if (rating === 'hard') {
      nextDifficulty = Math.min(10.0, card.difficulty + 0.3);
      nextStability = Math.max(1.0, card.stability * 1.2 + 0.5);
      nextState = 'learning';
      intervalDays = 1;
    } else if (rating === 'good') {
      nextDifficulty = Math.max(1.0, card.difficulty - 0.1);
      nextStability = Math.max(2.0, card.stability * 2.1 + 1.5);
      nextState = nextReps >= 2 ? 'review' : 'learning';
      intervalDays = Math.round(nextStability);
    } else {
      nextDifficulty = Math.max(1.0, card.difficulty - 0.4);
      nextStability = Math.max(4.0, card.stability * 2.8 + 3.0);
      nextState = 'review';
      intervalDays = Math.round(nextStability);
    }

    const dueMs =
      intervalDays === 0
        ? Date.now() + 10 * 60 * 1000
        : Date.now() + intervalDays * 24 * 60 * 60 * 1000;
    const nextDueDate = new Date(dueMs).toISOString();

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client
        .from('fsrs_cards')
        .update({
          stability: Number(nextStability.toFixed(2)),
          difficulty: Number(nextDifficulty.toFixed(2)),
          state: nextState,
          reps: nextReps,
          lapses: nextLapses,
          due_date: nextDueDate,
        })
        .eq('id', card.id);

      if (error) {
        this._error.set('Không thể lưu kết quả ôn tập FSRS.');
        return false;
      }

      await this.loadReadingData();
      return true;
    } catch {
      this._error.set('Không thể lưu kết quả ôn tập FSRS.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async logFocusSession(
    taskId: string,
    mode: FocusMode,
    durationMinutes: number
  ): Promise<boolean> {
    if (Number.isNaN(durationMinutes) || durationMinutes <= 0) {
      this._error.set('Thời lượng phiên tập trung phải lớn hơn 0 phút.');
      return false;
    }

    const user = this.authService.currentUser();
    if (!user) {
      return false;
    }

    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - durationMinutes * 60 * 1000);

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client.from('focus_sessions').insert({
        task_id: taskId,
        user_id: user.id,
        mode,
        started_at: startedAt.toISOString(),
        ended_at: endedAt.toISOString(),
        duration_minutes: Math.round(durationMinutes),
      });

      if (error) {
        this._error.set('Không thể lưu phiên tập trung.');
        return false;
      }

      await this.loadReadingData();
      return true;
    } catch {
      this._error.set('Không thể lưu phiên tập trung.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async saveRetrospectiveNote(
    bookId: string,
    wentWell: string,
    toImprove: string,
    nextAction: string
  ): Promise<boolean> {
    const w = wentWell.trim();
    const i = toImprove.trim();
    const n = nextAction.trim();

    if (!w && !i && !n) {
      this._error.set('Vui lòng nhập ít nhất một nội dung rút kinh nghiệm.');
      return false;
    }

    const user = this.authService.currentUser();
    if (!user) {
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client.from('retrospective_notes').insert({
        user_id: user.id,
        project_id: bookId,
        went_well: w || null,
        to_improve: i || null,
        next_action: n || null,
      });

      if (error) {
        this._error.set('Không thể lưu nhật ký rút kinh nghiệm.');
        return false;
      }

      await this.loadRetrospectiveNotes(bookId);
      return true;
    } catch {
      this._error.set('Không thể lưu nhật ký rút kinh nghiệm.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }
}
