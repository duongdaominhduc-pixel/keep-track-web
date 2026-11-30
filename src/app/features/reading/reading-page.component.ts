import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { ReadingFsrsService } from '../../core/services/reading-fsrs.service';
import {
  BookChapterTask,
  FocusMode,
  FsrsRating,
  StudyLayer,
} from '../../core/models/reading-fsrs.models';
import { TaskStatus } from '../../core/models/today.models';

@Component({
  selector: 'app-reading-page',
  imports: [],
  templateUrl: './reading-page.component.html',
})
export class ReadingPageComponent implements OnInit {
  protected readonly readingService = inject(ReadingFsrsService);
  private readonly destroyRef = inject(DestroyRef);

  // Add Book Modal
  protected readonly isBookModalOpen = signal<boolean>(false);
  protected readonly newBookName = signal<string>('');

  // Add Chapter Modal
  protected readonly isChapterModalOpen = signal<boolean>(false);
  protected readonly newChapterTitle = signal<string>('');
  protected readonly newChapterLayer = signal<StudyLayer>(1);
  protected readonly newChapterHours = signal<number>(1);

  // Retrospective Modal
  protected readonly isRetroModalOpen = signal<boolean>(false);
  protected readonly retroWentWell = signal<string>('');
  protected readonly retroToImprove = signal<string>('');
  protected readonly retroNextAction = signal<string>('');

  // Focus Timer State
  protected readonly focusMode = signal<FocusMode>('pomodoro');
  protected readonly focusDurationMinutes = signal<number>(25);
  protected readonly focusSecondsLeft = signal<number>(25 * 60);
  protected readonly focusRunning = signal<boolean>(false);
  protected readonly focusTaskId = signal<string>('');
  private timerHandle: ReturnType<typeof setInterval> | null = null;

  protected readonly activeDueCard = computed(
    () => this.readingService.dueCards()[0] ?? null
  );

  protected readonly formattedTimer = computed(() => {
    const total = this.focusSecondsLeft();
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  });

  protected readonly selectedFocusTask = computed(() => {
    const id = this.focusTaskId();
    const chapters = this.readingService.chapters();
    return chapters.find((c) => c.id === id) ?? chapters[0] ?? null;
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.stopTimerInterval();
    });
  }

  ngOnInit(): void {
    void this.readingService.loadReadingData();
  }

  protected async onSelectBook(bookId: string): Promise<void> {
    await this.readingService.selectBook(bookId);
  }

  protected openBookModal(): void {
    this.readingService.clearError();
    this.newBookName.set('');
    this.isBookModalOpen.set(true);
  }

  protected closeBookModal(): void {
    this.isBookModalOpen.set(false);
    this.readingService.clearError();
  }

  protected async submitCreateBook(event: Event): Promise<void> {
    event.preventDefault();
    const ok = await this.readingService.createBook(this.newBookName());
    if (ok) {
      this.closeBookModal();
    }
  }

  protected openChapterModal(): void {
    this.readingService.clearError();
    this.newChapterTitle.set('');
    this.newChapterLayer.set(1);
    this.newChapterHours.set(1);
    this.isChapterModalOpen.set(true);
  }

  protected closeChapterModal(): void {
    this.isChapterModalOpen.set(false);
    this.readingService.clearError();
  }

  protected async submitAddChapter(event: Event): Promise<void> {
    event.preventDefault();
    const book = this.readingService.selectedBook();
    if (!book) return;
    const ok = await this.readingService.addChapter(
      book.id,
      this.newChapterTitle(),
      this.newChapterLayer(),
      Number(this.newChapterHours())
    );
    if (ok) {
      this.closeChapterModal();
    }
  }

  protected async toggleChapterDone(chapter: BookChapterTask): Promise<void> {
    const nextStatus: TaskStatus = chapter.status === 'done' ? 'todo' : 'done';
    await this.readingService.updateChapterLayerOrStatus(
      chapter.id,
      chapter.study_layer,
      nextStatus
    );
  }

  protected async changeChapterLayer(chapter: BookChapterTask, layerStr: string): Promise<void> {
    const layer = Number(layerStr) as StudyLayer;
    await this.readingService.updateChapterLayerOrStatus(
      chapter.id,
      layer,
      chapter.status
    );
  }

  protected async onCreateFsrsCard(chapterId: string): Promise<void> {
    await this.readingService.createFsrsCard(chapterId);
  }

  protected async onRateFsrs(rating: FsrsRating): Promise<void> {
    const card = this.activeDueCard();
    if (!card) return;
    await this.readingService.reviewFsrsCard(card, rating);
  }

  protected setFocusMode(mode: FocusMode): void {
    this.stopTimerInterval();
    this.focusRunning.set(false);
    this.focusMode.set(mode);
    if (mode === 'pomodoro') {
      this.focusDurationMinutes.set(25);
      this.focusSecondsLeft.set(25 * 60);
    } else {
      this.focusDurationMinutes.set(15);
      this.focusSecondsLeft.set(0);
    }
  }

  protected toggleFocusTimer(): void {
    if (this.focusRunning()) {
      this.stopTimerInterval();
      this.focusRunning.set(false);
      return;
    }

    this.focusRunning.set(true);
    this.timerHandle = setInterval(() => {
      if (this.focusMode() === 'pomodoro') {
        const left = this.focusSecondsLeft();
        if (left > 0) {
          this.focusSecondsLeft.set(left - 1);
        } else {
          this.stopTimerInterval();
          this.focusRunning.set(false);
        }
      } else {
        this.focusSecondsLeft.update((v) => v + 1);
      }
    }, 1000);
  }

  protected async onCompleteFocusSession(): Promise<void> {
    const target = this.selectedFocusTask();
    if (!target) {
      return;
    }
    this.stopTimerInterval();
    this.focusRunning.set(false);
    const minutes = Math.max(1, Number(this.focusDurationMinutes()) || 25);
    await this.readingService.logFocusSession(target.id, this.focusMode(), minutes);
  }

  private stopTimerInterval(): void {
    if (this.timerHandle !== null) {
      clearInterval(this.timerHandle);
      this.timerHandle = null;
    }
  }

  protected openRetroModal(): void {
    this.readingService.clearError();
    this.retroWentWell.set('');
    this.retroToImprove.set('');
    this.retroNextAction.set('');
    this.isRetroModalOpen.set(true);
  }

  protected closeRetroModal(): void {
    this.isRetroModalOpen.set(false);
    this.readingService.clearError();
  }

  protected async submitRetrospective(event: Event): Promise<void> {
    event.preventDefault();
    const book = this.readingService.selectedBook();
    if (!book) return;
    const ok = await this.readingService.saveRetrospectiveNote(
      book.id,
      this.retroWentWell(),
      this.retroToImprove(),
      this.retroNextAction()
    );
    if (ok) {
      this.retroWentWell.set('');
      this.retroToImprove.set('');
      this.retroNextAction.set('');
    }
  }

  protected layerLabel(layer: StudyLayer): string {
    if (layer === 1) return 'L1: Đọc';
    if (layer === 2) return 'L2: Recall';
    return 'L3: Thực hành';
  }
}
