import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase';
import { AuthService } from './auth.service';
import {
  AcademicTerm,
  ActiveProjectOption,
  ActiveTaskOption,
  ArchivePrecheckSummary,
  ArchivedTaskRow,
  ArchivedTermSnapshot,
  ItemPriority,
  QuickNoteItem,
  ResourceItem,
  WishlistItem,
  WishlistStatus,
} from '../models/knowledge-archive.models';

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB (VAL-D07)
const ALLOWED_EXTENSIONS = ['pdf', 'docx', 'xlsx', 'png', 'jpg', 'jpeg', 'md', 'zip'] as const;
const RESOURCES_BUCKET = 'resources';
const QUICK_NOTES_STORAGE_PREFIX = 'kt_quick_notes_';

@Injectable({
  providedIn: 'root',
})
export class KnowledgeArchiveService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);

  private readonly _resources = signal<ResourceItem[]>([]);
  private readonly _wishlistItems = signal<WishlistItem[]>([]);
  private readonly _quickNotes = signal<QuickNoteItem[]>([]);
  private readonly _academicTerms = signal<AcademicTerm[]>([]);
  private readonly _activeProjects = signal<ActiveProjectOption[]>([]);
  private readonly _activeTasks = signal<ActiveTaskOption[]>([]);
  private readonly _archivedSnapshot = signal<ArchivedTermSnapshot | null>(null);
  private readonly _isLoading = signal<boolean>(false);
  private readonly _isSaving = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  readonly resources = this._resources.asReadonly();
  readonly wishlistItems = this._wishlistItems.asReadonly();
  readonly quickNotes = this._quickNotes.asReadonly();
  readonly academicTerms = this._academicTerms.asReadonly();
  readonly activeProjects = this._activeProjects.asReadonly();
  readonly activeTasks = this._activeTasks.asReadonly();
  readonly archivedSnapshot = this._archivedSnapshot.asReadonly();
  readonly isLoading = this._isLoading.asReadonly();
  readonly isSaving = this._isSaving.asReadonly();
  readonly error = this._error.asReadonly();

  readonly activeTerms = computed(() =>
    this._academicTerms().filter((t) => !t.is_archived)
  );

  readonly archivedTerms = computed(() =>
    this._academicTerms().filter((t) => t.is_archived)
  );

  readonly totalResourcesCount = computed(() => this._resources().length);
  readonly totalWishlistCount = computed(() => this._wishlistItems().length);

  clearError(): void {
    this._error.set(null);
  }

  async loadKnowledgeData(): Promise<void> {
    const user = this.authService.currentUser();
    const workspace = this.authService.activeWorkspace();
    if (!user || !workspace) {
      this._resources.set([]);
      this._wishlistItems.set([]);
      this._quickNotes.set([]);
      this._academicTerms.set([]);
      this._activeProjects.set([]);
      this._activeTasks.set([]);
      this._archivedSnapshot.set(null);
      return;
    }

    this._isLoading.set(true);
    this._error.set(null);

    try {
      await Promise.all([
        this.loadResources(workspace.id),
        this.loadWishlistItems(user.id),
        this.loadAcademicTerms(workspace.id),
        this.loadActiveProjectsAndTasks(workspace.id),
      ]);
      this.loadQuickNotesFromStorage(user.id);

      const archived = this.archivedTerms();
      if (archived.length > 0 && !this._archivedSnapshot()) {
        await this.openArchivedTermView(archived[0].id, '');
      }
    } catch {
      this._error.set('Không thể tải dữ liệu Kho tri thức, Wishlist & Lưu trữ.');
    } finally {
      this._isLoading.set(false);
    }
  }

  // =========================================================================
  // PHẦN 1: THƯ VIỆN TÀI LIỆU (RESOURCES) — FR-19, RULE-05, RULE-08, VAL-D07
  // =========================================================================

  validateUrl(rawUrl: string): { valid: boolean; normalizedUrl?: string; error?: string } {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      return { valid: false, error: 'Vui lòng nhập đường dẫn URL.' };
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { valid: false, error: 'URL phải bắt đầu bằng http:// hoặc https://.' };
      }
      return { valid: true, normalizedUrl: trimmed };
    } catch {
      return {
        valid: false,
        error: 'Định dạng URL không hợp lệ (ví dụ: https://angular.dev/guide/signals).',
      };
    }
  }

  validateUploadFile(file: File | null): { valid: boolean; error?: string } {
    if (!file) {
      return { valid: false, error: 'Vui lòng chọn tệp tài liệu.' };
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      return { valid: false, error: 'Dung lượng tệp vượt quá giới hạn 20 MB.' };
    }
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED_EXTENSIONS.includes(ext as (typeof ALLOWED_EXTENSIONS)[number])) {
      return {
        valid: false,
        error: 'Định dạng tệp không hỗ trợ. Chỉ nhận PDF, DOCX, XLSX, PNG, JPG, MD, ZIP.',
      };
    }
    return { valid: true };
  }

  async addUrlResource(payload: {
    title: string;
    url: string;
    project_id: string | null;
    task_id: string | null;
  }): Promise<boolean> {
    const title = payload.title.trim();
    if (title.length < 1 || title.length > 200) {
      this._error.set('Tiêu đề tài liệu phải từ 1 đến 200 ký tự.');
      return false;
    }

    const urlCheck = this.validateUrl(payload.url);
    if (!urlCheck.valid || !urlCheck.normalizedUrl) {
      this._error.set(urlCheck.error ?? 'URL không hợp lệ.');
      return false;
    }

    const workspace = this.authService.activeWorkspace();
    if (!workspace) {
      this._error.set('Chưa sẵn sàng không gian làm việc.');
      return false;
    }

    if (payload.project_id) {
      const targetProj = this._activeProjects().find((p) => p.id === payload.project_id);
      if (targetProj?.is_archived) {
        this._error.set('Không thể thêm tài liệu vào Dự án đã lưu trữ (Read-only).');
        return false;
      }
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      // RULE-05 & VAL-F05: Chỉ INSERT vào bảng resources, tuyệt đối không tạo task hay cộng giờ tải
      const { error } = await this.supabase.client.from('resources').insert({
        workspace_id: workspace.id,
        project_id: payload.project_id || null,
        task_id: payload.task_id || null,
        title,
        resource_type: 'url',
        url_or_storage_path: urlCheck.normalizedUrl,
      });

      if (error) {
        this._error.set('Không thể lưu tài liệu URL.');
        return false;
      }

      await this.loadResources(workspace.id);
      return true;
    } catch {
      this._error.set('Không thể lưu tài liệu URL.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async uploadFileResource(payload: {
    file: File | null;
    title: string;
    project_id: string | null;
    task_id: string | null;
  }): Promise<boolean> {
    const fileCheck = this.validateUploadFile(payload.file);
    if (!fileCheck.valid || !payload.file) {
      this._error.set(fileCheck.error ?? 'Tệp không hợp lệ.');
      return false;
    }

    const user = this.authService.currentUser();
    const workspace = this.authService.activeWorkspace();
    if (!user || !workspace) {
      this._error.set('Vui lòng đăng nhập để tải tệp lên.');
      return false;
    }

    if (payload.project_id) {
      const targetProj = this._activeProjects().find((p) => p.id === payload.project_id);
      if (targetProj?.is_archived) {
        this._error.set('Không thể tải tệp lên Dự án đã lưu trữ.');
        return false;
      }
    }

    const rawTitle = payload.title.trim() || payload.file.name;
    const title = rawTitle.slice(0, 200);
    const safeName = payload.file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${user.id}/${Date.now()}_${safeName}`;

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error: uploadError } = await this.supabase.client.storage
        .from(RESOURCES_BUCKET)
        .upload(storagePath, payload.file);

      if (uploadError) {
        this._error.set(`Lỗi tải tệp lên Supabase Storage: ${uploadError.message}`);
        return false;
      }

      const { error: insertError } = await this.supabase.client.from('resources').insert({
        workspace_id: workspace.id,
        project_id: payload.project_id || null,
        task_id: payload.task_id || null,
        title,
        resource_type: 'file',
        url_or_storage_path: storagePath,
      });

      if (insertError) {
        // Dọn tệp mồ côi nếu ghi DB thất bại
        await this.supabase.client.storage.from(RESOURCES_BUCKET).remove([storagePath]);
        this._error.set('Không thể lưu thông tin tài liệu vào cơ sở dữ liệu.');
        return false;
      }

      await this.loadResources(workspace.id);
      return true;
    } catch {
      this._error.set('Lỗi hệ thống khi tải tệp tài liệu.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async resolveResourceOpenUrl(resource: ResourceItem): Promise<string | null> {
    if (resource.resource_type === 'url') {
      return resource.url_or_storage_path;
    }

    const { data, error } = await this.supabase.client.storage
      .from(RESOURCES_BUCKET)
      .createSignedUrl(resource.url_or_storage_path, 3600);

    if (error || !data?.signedUrl) {
      this._error.set('Không thể tạo liên kết tải tệp an toàn (Signed URL).');
      return null;
    }
    return data.signedUrl;
  }

  async deleteResource(resource: ResourceItem): Promise<boolean> {
    if (resource.project_is_archived) {
      this._error.set('Tài liệu thuộc học kỳ đã lưu trữ (chỉ đọc), không thể xóa.');
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client
        .from('resources')
        .delete()
        .eq('id', resource.id);

      if (error) {
        this._error.set('Không thể xóa tài liệu.');
        return false;
      }

      if (resource.resource_type === 'file') {
        await this.supabase.client.storage
          .from(RESOURCES_BUCKET)
          .remove([resource.url_or_storage_path]);
      }

      this._resources.update((list) => list.filter((item) => item.id !== resource.id));
      return true;
    } catch {
      this._error.set('Không thể xóa tài liệu.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  // =========================================================================
  // PHẦN 2: WISHLIST, GHI CHÚ NHANH & CONVERT 1 CHẠM — FR-20, FR-21, RULE-06
  // =========================================================================

  async createWishlistItem(payload: {
    title: string;
    rationale?: string;
    source_url?: string;
    priority?: ItemPriority;
    status?: WishlistStatus;
  }): Promise<boolean> {
    const title = payload.title.trim();
    if (title.length < 1 || title.length > 200) {
      this._error.set('Tiêu đề Wishlist phải từ 1 đến 200 ký tự.');
      return false;
    }

    let normalizedSourceUrl: string | null = null;
    if (payload.source_url && payload.source_url.trim().length > 0) {
      const urlCheck = this.validateUrl(payload.source_url);
      if (!urlCheck.valid || !urlCheck.normalizedUrl) {
        this._error.set(urlCheck.error ?? 'URL tham khảo không hợp lệ.');
        return false;
      }
      normalizedSourceUrl = urlCheck.normalizedUrl;
    }

    const user = this.authService.currentUser();
    if (!user) {
      this._error.set('Vui lòng đăng nhập để thêm Wishlist.');
      return false;
    }

    const validStatuses: WishlistStatus[] = ['idea', 'planned', 'learning', 'done'];
    const status: WishlistStatus =
      payload.status && validStatuses.includes(payload.status) ? payload.status : 'idea';

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client.from('wishlist_items').insert({
        user_id: user.id,
        title,
        rationale: payload.rationale?.trim() || null,
        source_url: normalizedSourceUrl,
        priority: payload.priority ?? 'medium',
        status,
      });

      if (error) {
        this._error.set('Không thể thêm mục Wishlist.');
        return false;
      }

      await this.loadWishlistItems(user.id);
      return true;
    } catch {
      this._error.set('Không thể thêm mục Wishlist.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async updateWishlistStatus(itemId: string, status: WishlistStatus): Promise<boolean> {
    const validStatuses: WishlistStatus[] = ['idea', 'planned', 'learning', 'done'];
    if (!validStatuses.includes(status)) {
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client
        .from('wishlist_items')
        .update({ status })
        .eq('id', itemId);

      if (error) {
        this._error.set('Không thể cập nhật trạng thái Wishlist.');
        return false;
      }

      this._wishlistItems.update((list) =>
        list.map((item) => (item.id === itemId ? { ...item, status } : item))
      );
      return true;
    } catch {
      this._error.set('Không thể cập nhật trạng thái Wishlist.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async convertWishlistToTask(
    wishlistId: string,
    contextId: string,
    projectId: string
  ): Promise<string | null> {
    const targetItem = this._wishlistItems().find((w) => w.id === wishlistId);
    if (!targetItem) {
      this._error.set('Không tìm thấy mục Wishlist.');
      return null;
    }

    // VAL-D09 & RULE-06: Chống nhân bản nếu đã gắn Task trước đó
    if (targetItem.converted_task_id) {
      return targetItem.converted_task_id;
    }

    const targetProject = this._activeProjects().find((p) => p.id === projectId);
    if (!targetProject || targetProject.is_archived) {
      this._error.set('Vui lòng chọn Môn học/Dự án đang hoạt động để chuyển đổi.');
      return null;
    }

    const user = this.authService.currentUser();
    const workspace = this.authService.activeWorkspace();
    if (!user || !workspace) {
      this._error.set('Chưa sẵn sàng không gian làm việc.');
      return null;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      // RULE-06 & VAL-F06: Gọi RPC nguyên tử ACID convert_wishlist_to_task
      const { data, error } = await this.supabase.client.rpc('convert_wishlist_to_task', {
        p_wishlist_id: wishlistId,
        p_workspace_id: workspace.id,
        p_context_id: contextId,
        p_project_id: projectId,
      });

      if (error || !data) {
        this._error.set('Lỗi chuyển đổi Wishlist sang Task. Dữ liệu đã được giữ nguyên an toàn.');
        return null;
      }

      await this.loadWishlistItems(user.id);
      return String(data);
    } catch {
      this._error.set('Lỗi chuyển đổi Wishlist sang Task. Dữ liệu đã được giữ nguyên an toàn.');
      return null;
    } finally {
      this._isSaving.set(false);
    }
  }

  createQuickNote(title: string, content: string, tag: string): boolean {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      this._error.set('Ghi chú nhanh bắt buộc có tiêu đề.');
      return false;
    }

    const user = this.authService.currentUser();
    if (!user) {
      return false;
    }

    const newNote: QuickNoteItem = {
      id: crypto.randomUUID ? crypto.randomUUID() : `note_${Date.now()}`,
      user_id: user.id,
      title: trimmedTitle,
      content: content.trim(),
      tag: tag.trim().replace(/^#/, '') || 'GhiChú',
      pinned: false,
      updated_at: new Date().toISOString(),
    };

    const next = this.sortQuickNotes([newNote, ...this._quickNotes()]);
    this._quickNotes.set(next);
    this.saveQuickNotesToStorage(user.id, next);
    return true;
  }

  togglePinQuickNote(noteId: string): void {
    const user = this.authService.currentUser();
    if (!user) return;

    const next = this.sortQuickNotes(
      this._quickNotes().map((n) =>
        n.id === noteId
          ? { ...n, pinned: !n.pinned, updated_at: new Date().toISOString() }
          : n
      )
    );
    this._quickNotes.set(next);
    this.saveQuickNotesToStorage(user.id, next);
  }

  deleteQuickNote(noteId: string): void {
    const user = this.authService.currentUser();
    if (!user) return;

    const next = this._quickNotes().filter((n) => n.id !== noteId);
    this._quickNotes.set(next);
    this.saveQuickNotesToStorage(user.id, next);
  }

  async promoteQuickNoteToWishlist(noteId: string): Promise<boolean> {
    const note = this._quickNotes().find((n) => n.id === noteId);
    if (!note) return false;

    return this.createWishlistItem({
      title: note.title.slice(0, 200),
      rationale: note.content,
      priority: 'medium',
      status: 'idea',
    });
  }

  // =========================================================================
  // PHẦN 3: HỌC KỲ, LƯU TRỮ & TRA CỨU CHỈ ĐỌC — FR-22, RULE-07, VAL-F07
  // =========================================================================

  async createAcademicTerm(name: string, startDate: string, endDate: string): Promise<boolean> {
    const trimmedName = name.trim();
    if (!trimmedName) {
      this._error.set('Tên học kỳ không được để trống.');
      return false;
    }
    if (!startDate || !endDate || endDate < startDate) {
      this._error.set('Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.');
      return false;
    }

    const workspace = this.authService.activeWorkspace();
    if (!workspace) {
      this._error.set('Chưa sẵn sàng không gian làm việc.');
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const { error } = await this.supabase.client.from('academic_terms').insert({
        workspace_id: workspace.id,
        name: trimmedName,
        start_date: startDate,
        end_date: endDate,
        is_archived: false,
      });

      if (error) {
        this._error.set('Không thể tạo học kỳ mới (có thể tên học kỳ đã tồn tại).');
        return false;
      }

      await this.loadAcademicTerms(workspace.id);
      return true;
    } catch {
      this._error.set('Không thể tạo học kỳ mới.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async precheckArchiveTerm(termId: string): Promise<ArchivePrecheckSummary | null> {
    const term = this._academicTerms().find((t) => t.id === termId);
    if (!term) return null;

    const { data: projectsData } = await this.supabase.client
      .from('projects')
      .select('id')
      .eq('term_id', termId);

    const projectIds = (projectsData ?? []).map((p: { id: string }) => p.id);
    if (projectIds.length === 0) {
      return { termId, termName: term.name, projectCount: 0, openTaskCount: 0 };
    }

    const { count } = await this.supabase.client
      .from('tasks')
      .select('id', { count: 'exact', head: true })
      .in('project_id', projectIds)
      .neq('status', 'done');

    return {
      termId,
      termName: term.name,
      projectCount: projectIds.length,
      openTaskCount: count ?? 0,
    };
  }

  async archiveAcademicTerm(termId: string): Promise<boolean> {
    const term = this._academicTerms().find((t) => t.id === termId);
    const workspace = this.authService.activeWorkspace();
    if (!term || term.is_archived || !workspace) {
      return false;
    }

    this._isSaving.set(true);
    this._error.set(null);

    try {
      const archivedAt = new Date().toISOString();

      const { error: termErr } = await this.supabase.client
        .from('academic_terms')
        .update({ is_archived: true, archived_at: archivedAt })
        .eq('id', termId);

      if (termErr) {
        this._error.set('Không thể lưu trữ học kỳ.');
        return false;
      }

      // RULE-07 & VAL-F07: Đánh dấu lưu trữ toàn bộ dự án thuộc kỳ để ẩn khỏi Today/Active
      await this.supabase.client
        .from('projects')
        .update({ is_archived: true })
        .eq('term_id', termId);

      await Promise.all([
        this.loadAcademicTerms(workspace.id),
        this.loadActiveProjectsAndTasks(workspace.id),
        this.loadResources(workspace.id),
      ]);
      await this.openArchivedTermView(termId, '');
      return true;
    } catch {
      this._error.set('Không thể lưu trữ học kỳ.');
      return false;
    } finally {
      this._isSaving.set(false);
    }
  }

  async openArchivedTermView(termId: string, searchQuery: string): Promise<void> {
    const term = this._academicTerms().find((t) => t.id === termId);
    if (!term || !term.is_archived) {
      this._archivedSnapshot.set(null);
      return;
    }

    const { data: projectsRaw } = await this.supabase.client
      .from('projects')
      .select('id, workspace_id, context_id, term_id, name, project_type, is_archived')
      .eq('term_id', termId)
      .order('created_at', { ascending: true });

    const allProjects = (projectsRaw ?? []) as ActiveProjectOption[];
    const projectIds = allProjects.map((p) => p.id);

    let allTasks: ArchivedTaskRow[] = [];
    if (projectIds.length > 0) {
      const { data: tasksRaw } = await this.supabase.client
        .from('tasks')
        .select('id, project_id, title, status, priority, do_date, hard_deadline')
        .in('project_id', projectIds)
        .order('created_at', { ascending: false });
      allTasks = (tasksRaw ?? []) as ArchivedTaskRow[];
    }

    const taskIds = new Set(allTasks.map((t) => t.id));
    const projectIdSet = new Set(projectIds);
    const allResources = this._resources().filter(
      (r) =>
        (r.project_id && projectIdSet.has(r.project_id)) ||
        (r.task_id && taskIds.has(r.task_id))
    );

    const q = searchQuery.trim().toLowerCase();
    const filteredProjects = q
      ? allProjects.filter((p) => p.name.toLowerCase().includes(q))
      : allProjects;
    const filteredTasks = q
      ? allTasks.filter((t) => t.title.toLowerCase().includes(q))
      : allTasks;
    const filteredResources = q
      ? allResources.filter((r) => r.title.toLowerCase().includes(q))
      : allResources;

    this._archivedSnapshot.set({
      term,
      projects: filteredProjects,
      tasks: filteredTasks,
      resources: filteredResources,
      is_read_only: true,
    });
  }

  // =========================================================================
  // PRIVATE HELPERS
  // =========================================================================

  private async loadResources(workspaceId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('resources')
      .select(
        'id, workspace_id, project_id, task_id, title, resource_type, url_or_storage_path, created_at, projects(name, is_archived), tasks(title)'
      )
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false });

    if (error) {
      throw error;
    }

    const mapped: ResourceItem[] = (data ?? []).map((row: Record<string, unknown>) => {
      const proj = row['projects'] as { name?: string; is_archived?: boolean } | null;
      const tsk = row['tasks'] as { title?: string } | null;
      return {
        id: String(row['id']),
        workspace_id: String(row['workspace_id']),
        project_id: row['project_id'] ? String(row['project_id']) : null,
        task_id: row['task_id'] ? String(row['task_id']) : null,
        title: String(row['title']),
        resource_type: (row['resource_type'] as 'url' | 'file') ?? 'url',
        url_or_storage_path: String(row['url_or_storage_path']),
        created_at: String(row['created_at']),
        project_name: proj?.name,
        project_is_archived: Boolean(proj?.is_archived),
        task_title: tsk?.title,
      };
    });

    this._resources.set(mapped);
  }

  private async loadWishlistItems(userId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('wishlist_items')
      .select(
        'id, user_id, title, rationale, source_url, status, priority, converted_project_id, converted_task_id, created_at'
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      throw error;
    }

    this._wishlistItems.set((data ?? []) as WishlistItem[]);
  }

  private async loadAcademicTerms(workspaceId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('academic_terms')
      .select('id, workspace_id, name, start_date, end_date, is_archived, archived_at')
      .eq('workspace_id', workspaceId)
      .order('start_date', { ascending: false });

    if (error) {
      throw error;
    }

    this._academicTerms.set((data ?? []) as AcademicTerm[]);
  }

  private async loadActiveProjectsAndTasks(workspaceId: string): Promise<void> {
    const { data: projectsData, error: projErr } = await this.supabase.client
      .from('projects')
      .select('id, workspace_id, context_id, term_id, name, project_type, is_archived')
      .eq('workspace_id', workspaceId)
      .eq('is_archived', false)
      .order('created_at', { ascending: true });

    if (projErr) {
      throw projErr;
    }

    const activeProjects = (projectsData ?? []) as ActiveProjectOption[];
    this._activeProjects.set(activeProjects);

    const projectIds = activeProjects.map((p) => p.id);
    if (projectIds.length === 0) {
      this._activeTasks.set([]);
      return;
    }

    const { data: tasksData } = await this.supabase.client
      .from('tasks')
      .select('id, project_id, title, status')
      .in('project_id', projectIds)
      .order('created_at', { ascending: false })
      .limit(100);

    this._activeTasks.set((tasksData ?? []) as ActiveTaskOption[]);
  }

  private loadQuickNotesFromStorage(userId: string): void {
    try {
      const raw = localStorage.getItem(`${QUICK_NOTES_STORAGE_PREFIX}${userId}`);
      if (!raw) {
        this._quickNotes.set([]);
        return;
      }
      const parsed = JSON.parse(raw) as QuickNoteItem[];
      this._quickNotes.set(this.sortQuickNotes(Array.isArray(parsed) ? parsed : []));
    } catch {
      this._quickNotes.set([]);
    }
  }

  private saveQuickNotesToStorage(userId: string, notes: QuickNoteItem[]): void {
    try {
      localStorage.setItem(`${QUICK_NOTES_STORAGE_PREFIX}${userId}`, JSON.stringify(notes));
    } catch {
      // Bỏ qua nếu bộ nhớ trình duyệt bị giới hạn
    }
  }

  private sortQuickNotes(notes: QuickNoteItem[]): QuickNoteItem[] {
    return [...notes].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updated_at.localeCompare(a.updated_at);
    });
  }
}
