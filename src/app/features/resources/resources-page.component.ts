import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { KnowledgeArchiveService } from '../../core/services/knowledge-archive.service';
import {
  ArchivePrecheckSummary,
  ItemPriority,
  ResourceItem,
  WishlistItem,
  WishlistStatus,
} from '../../core/models/knowledge-archive.models';

type KnowledgeTab = 'resources' | 'wishlist' | 'archive';
type WishlistFilter = 'all' | WishlistStatus;

@Component({
  selector: 'app-resources-page',
  imports: [FormsModule],
  templateUrl: './resources-page.component.html',
})
export class ResourcesPageComponent implements OnInit {
  protected readonly service = inject(KnowledgeArchiveService);
  protected readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly activeTab = signal<KnowledgeTab>('wishlist');
  protected readonly searchQuery = signal<string>('');
  protected readonly wishlistFilter = signal<WishlistFilter>('all');

  // Modals visibility
  protected readonly showWishlistModal = signal<boolean>(false);
  protected readonly showNoteModal = signal<boolean>(false);
  protected readonly showResourceModal = signal<boolean>(false);
  protected readonly showConvertModal = signal<boolean>(false);
  protected readonly showTermModal = signal<boolean>(false);
  protected readonly archiveConfirmSummary = signal<ArchivePrecheckSummary | null>(null);

  // Wishlist form
  protected readonly newWishTitle = signal<string>('');
  protected readonly newWishRationale = signal<string>('');
  protected readonly newWishUrl = signal<string>('');
  protected readonly newWishPriority = signal<ItemPriority>('medium');

  // Quick note form
  protected readonly newNoteTitle = signal<string>('');
  protected readonly newNoteContent = signal<string>('');
  protected readonly newNoteTag = signal<string>('');

  // Resource form
  protected readonly resourceMode = signal<'url' | 'file'>('url');
  protected readonly newResTitle = signal<string>('');
  protected readonly newResUrl = signal<string>('');
  protected readonly newResProjectId = signal<string>('');
  protected readonly newResTaskId = signal<string>('');
  protected readonly selectedFile = signal<File | null>(null);

  // Convert wishlist modal state
  protected readonly convertingItem = signal<WishlistItem | null>(null);
  protected readonly convertContextId = signal<string>('');
  protected readonly convertProjectId = signal<string>('');

  // Academic term form
  protected readonly newTermName = signal<string>('');
  protected readonly newTermStart = signal<string>('');
  protected readonly newTermEnd = signal<string>('');

  // Archive search
  protected readonly archiveSearchQuery = signal<string>('');

  protected readonly filteredWishlist = computed(() => {
    const filter = this.wishlistFilter();
    const q = this.searchQuery().trim().toLowerCase();
    return this.service.wishlistItems().filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.rationale ?? '').toLowerCase().includes(q)
      );
    });
  });

  protected readonly filteredQuickNotes = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    return this.service.quickNotes().filter((note) => {
      if (!q) return true;
      return (
        note.title.toLowerCase().includes(q) ||
        note.content.toLowerCase().includes(q) ||
        note.tag.toLowerCase().includes(q)
      );
    });
  });

  protected readonly filteredResources = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    return this.service.resources().filter((res) => {
      if (!q) return true;
      return (
        res.title.toLowerCase().includes(q) ||
        (res.project_name ?? '').toLowerCase().includes(q) ||
        (res.task_title ?? '').toLowerCase().includes(q)
      );
    });
  });

  protected readonly filteredConvertProjects = computed(() => {
    const ctxId = this.convertContextId();
    const all = this.service.activeProjects();
    if (!ctxId) return all;
    return all.filter((p) => p.context_id === ctxId);
  });

  protected readonly filteredTasksForResource = computed(() => {
    const projId = this.newResProjectId();
    const all = this.service.activeTasks();
    if (!projId) return all;
    return all.filter((t) => t.project_id === projId);
  });

  async ngOnInit(): Promise<void> {
    await this.service.loadKnowledgeData();
  }

  protected switchTab(tab: KnowledgeTab): void {
    this.activeTab.set(tab);
    this.service.clearError();
  }

  protected setWishlistFilter(filter: WishlistFilter): void {
    this.wishlistFilter.set(filter);
  }

  // --- Wishlist ---
  protected openWishlistModal(): void {
    this.service.clearError();
    this.newWishTitle.set('');
    this.newWishRationale.set('');
    this.newWishUrl.set('');
    this.newWishPriority.set('medium');
    this.showWishlistModal.set(true);
  }

  protected async submitWishlist(): Promise<void> {
    const ok = await this.service.createWishlistItem({
      title: this.newWishTitle(),
      rationale: this.newWishRationale(),
      source_url: this.newWishUrl(),
      priority: this.newWishPriority(),
      status: 'idea',
    });
    if (ok) {
      this.showWishlistModal.set(false);
    }
  }

  protected async onChangeWishlistStatus(itemId: string, status: WishlistStatus): Promise<void> {
    await this.service.updateWishlistStatus(itemId, status);
  }

  protected onWishlistActionClick(item: WishlistItem): void {
    if (item.converted_task_id) {
      void this.router.navigate(['/tasks']);
      return;
    }

    this.service.clearError();
    this.convertingItem.set(item);
    const contexts = this.authService.contexts();
    const defaultCtxId = contexts[0]?.id ?? '';
    this.convertContextId.set(defaultCtxId);
    const matchingProj = this.service
      .activeProjects()
      .find((p) => !defaultCtxId || p.context_id === defaultCtxId);
    this.convertProjectId.set(matchingProj?.id ?? '');
    this.showConvertModal.set(true);
  }

  protected onConvertContextChange(ctxId: string): void {
    this.convertContextId.set(ctxId);
    const firstProj = this.service.activeProjects().find((p) => p.context_id === ctxId);
    this.convertProjectId.set(firstProj?.id ?? '');
  }

  protected async confirmConvertWishlist(): Promise<void> {
    const item = this.convertingItem();
    if (!item) return;

    const taskId = await this.service.convertWishlistToTask(
      item.id,
      this.convertContextId(),
      this.convertProjectId()
    );
    if (taskId) {
      this.showConvertModal.set(false);
      this.convertingItem.set(null);
    }
  }

  // --- Quick Notes ---
  protected openNoteModal(): void {
    this.service.clearError();
    this.newNoteTitle.set('');
    this.newNoteContent.set('');
    this.newNoteTag.set('');
    this.showNoteModal.set(true);
  }

  protected submitQuickNote(): void {
    const ok = this.service.createQuickNote(
      this.newNoteTitle(),
      this.newNoteContent(),
      this.newNoteTag()
    );
    if (ok) {
      this.showNoteModal.set(false);
    }
  }

  protected async onPromoteNote(noteId: string): Promise<void> {
    await this.service.promoteQuickNoteToWishlist(noteId);
  }

  // --- Resources ---
  protected openResourceModal(mode: 'url' | 'file' = 'url'): void {
    this.service.clearError();
    this.resourceMode.set(mode);
    this.newResTitle.set('');
    this.newResUrl.set('');
    this.newResProjectId.set(this.service.activeProjects()[0]?.id ?? '');
    this.newResTaskId.set('');
    this.selectedFile.set(null);
    this.showResourceModal.set(true);
  }

  protected onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    this.selectedFile.set(file);
    if (file && !this.newResTitle().trim()) {
      this.newResTitle.set(file.name);
    }
  }

  protected async submitResource(): Promise<void> {
    let ok = false;
    if (this.resourceMode() === 'url') {
      ok = await this.service.addUrlResource({
        title: this.newResTitle(),
        url: this.newResUrl(),
        project_id: this.newResProjectId() || null,
        task_id: this.newResTaskId() || null,
      });
    } else {
      ok = await this.service.uploadFileResource({
        file: this.selectedFile(),
        title: this.newResTitle(),
        project_id: this.newResProjectId() || null,
        task_id: this.newResTaskId() || null,
      });
    }
    if (ok) {
      this.showResourceModal.set(false);
    }
  }

  protected async openResourceItem(resource: ResourceItem): Promise<void> {
    const url = await this.service.resolveResourceOpenUrl(resource);
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }

  protected async deleteResourceItem(resource: ResourceItem): Promise<void> {
    await this.service.deleteResource(resource);
  }

  // --- Academic Terms & Archive ---
  protected openTermModal(): void {
    this.service.clearError();
    const today = new Date().toISOString().slice(0, 10);
    this.newTermName.set('');
    this.newTermStart.set(today);
    this.newTermEnd.set(today);
    this.showTermModal.set(true);
  }

  protected async submitAcademicTerm(): Promise<void> {
    const ok = await this.service.createAcademicTerm(
      this.newTermName(),
      this.newTermStart(),
      this.newTermEnd()
    );
    if (ok) {
      this.showTermModal.set(false);
    }
  }

  protected async requestArchiveTerm(termId: string): Promise<void> {
    const summary = await this.service.precheckArchiveTerm(termId);
    if (summary) {
      this.archiveConfirmSummary.set(summary);
    }
  }

  protected async confirmArchiveTerm(): Promise<void> {
    const summary = this.archiveConfirmSummary();
    if (!summary) return;
    const ok = await this.service.archiveAcademicTerm(summary.termId);
    if (ok) {
      this.archiveConfirmSummary.set(null);
      this.activeTab.set('archive');
    }
  }

  protected async selectArchivedTerm(termId: string): Promise<void> {
    await this.service.openArchivedTermView(termId, this.archiveSearchQuery());
  }

  protected async onArchiveSearchChange(query: string): Promise<void> {
    this.archiveSearchQuery.set(query);
    const current = this.service.archivedSnapshot()?.term;
    if (current) {
      await this.service.openArchivedTermView(current.id, query);
    }
  }

  protected statusLabel(status: WishlistStatus): string {
    switch (status) {
      case 'idea':
        return 'Ý tưởng';
      case 'planned':
        return 'Đã lên kế hoạch';
      case 'learning':
        return 'Đang học';
      case 'done':
        return 'Hoàn thành';
    }
  }

  protected priorityLabel(priority: ItemPriority): string {
    switch (priority) {
      case 'high':
        return 'Cao';
      case 'medium':
        return 'Trung bình';
      case 'low':
        return 'Thấp';
    }
  }
}
