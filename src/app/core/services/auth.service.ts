import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { User } from '@supabase/supabase-js';
import { SupabaseService } from './supabase';
import { UserProfile, Workspace, WorkspaceContext } from '../models/auth.models';
import { validateStrongPassword } from '../utils/validation.utils';

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);

  private readonly _currentUser = signal<User | null>(null);
  private readonly _userProfile = signal<UserProfile | null>(null);
  private readonly _activeWorkspace = signal<Workspace | null>(null);
  private readonly _contexts = signal<WorkspaceContext[]>([]);
  private readonly _isLoading = signal<boolean>(false);
  private readonly _authError = signal<string | null>(null);

  private sessionInitialized = false;
  private initPromise: Promise<void> | null = null;
  private authSubscriptionRegistered = false;

  readonly currentUser = this._currentUser.asReadonly();
  readonly userProfile = this._userProfile.asReadonly();
  readonly activeWorkspace = this._activeWorkspace.asReadonly();
  readonly contexts = this._contexts.asReadonly();
  readonly isLoading = this._isLoading.asReadonly();
  readonly authError = this._authError.asReadonly();
  readonly isAuthenticated = computed(() => this._currentUser() !== null);

  async initSession(): Promise<void> {
    if (this.sessionInitialized) {
      return;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.runInitSession();
    return this.initPromise;
  }

  private async runInitSession(): Promise<void> {
    this._isLoading.set(true);
    try {
      const { data, error } = await this.supabase.client.auth.getSession();
      if (error) {
        this.clearLocalState();
        this._authError.set('Không thể khôi phục phiên đăng nhập.');
      } else if (data.session?.user) {
        this._currentUser.set(data.session.user);
        await this.loadProfileAndWorkspace(data.session.user.id);
      } else {
        this.clearLocalState();
      }
    } catch {
      this.clearLocalState();
      this._authError.set('Không thể khôi phục phiên đăng nhập.');
    }

    if (!this.authSubscriptionRegistered) {
      this.authSubscriptionRegistered = true;
      this.supabase.client.auth.onAuthStateChange((_event, session) => {
        if (session?.user) {
          this._currentUser.set(session.user);
          void this.loadProfileAndWorkspace(session.user.id);
        } else {
          this.clearLocalState();
        }
      });
    }

    this.sessionInitialized = true;
    this._isLoading.set(false);
    this.initPromise = null;
  }

  async signIn(email: string, password: string): Promise<boolean> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      this._authError.set('Vui lòng nhập đầy đủ email và mật khẩu.');
      return false;
    }

    this._isLoading.set(true);
    this._authError.set(null);

    try {
      const { data, error } = await this.supabase.client.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (error || !data.user) {
        this._authError.set(this.mapAuthError(error?.message ?? ''));
        this._isLoading.set(false);
        return false;
      }

      this._currentUser.set(data.user);
      await this.loadProfileAndWorkspace(data.user.id);
      this._isLoading.set(false);
      await this.router.navigate(['/']);
      return true;
    } catch {
      this._authError.set('Kết nối máy chủ thất bại. Vui lòng thử lại.');
      this._isLoading.set(false);
      return false;
    }
  }

  async signUp(
    email: string,
    password: string,
    displayName: string
  ): Promise<{ ok: boolean; needsEmailConfirmation: boolean }> {
    const normalizedEmail = email.trim().toLowerCase();
    const trimmedName = displayName.trim();

    if (!trimmedName) {
      this._authError.set('Vui lòng nhập tên hiển thị.');
      return { ok: false, needsEmailConfirmation: false };
    }
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      this._authError.set('Email không đúng định dạng.');
      return { ok: false, needsEmailConfirmation: false };
    }
    const pwdCheck = validateStrongPassword(password);
    if (!pwdCheck.valid) {
      this._authError.set(pwdCheck.error ?? 'Mật khẩu chưa đủ mạnh.');
      return { ok: false, needsEmailConfirmation: false };
    }

    this._isLoading.set(true);
    this._authError.set(null);

    try {
      const { data, error } = await this.supabase.client.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          data: {
            display_name: trimmedName,
          },
        },
      });

      if (error) {
        this._authError.set(this.mapAuthError(error.message));
        this._isLoading.set(false);
        return { ok: false, needsEmailConfirmation: false };
      }

      if (data.session && data.user) {
        this._currentUser.set(data.user);
        await this.loadProfileAndWorkspace(data.user.id);
        this._isLoading.set(false);
        await this.router.navigate(['/']);
        return { ok: true, needsEmailConfirmation: false };
      }

      this._authError.set(null);
      this._isLoading.set(false);
      return { ok: true, needsEmailConfirmation: true };
    } catch {
      this._authError.set('Không thể tạo tài khoản lúc này. Vui lòng thử lại.');
      this._isLoading.set(false);
      return { ok: false, needsEmailConfirmation: false };
    }
  }

  async loadProfileAndWorkspace(userId: string): Promise<void> {
    try {
      const { data: profileData, error: profileError } = await this.supabase.client
        .from('user_profiles')
        .select('id, email, username, display_name, system_role, timezone, created_at')
        .eq('id', userId)
        .maybeSingle();

      if (!profileError && profileData) {
        this._userProfile.set(profileData as UserProfile);
      } else {
        this._userProfile.set(null);
      }

      const { data: wsList, error: wsError } = await this.supabase.client
        .from('workspaces')
        .select('id, owner_id, name, ws_type, visibility, created_at')
        .order('ws_type', { ascending: true })
        .order('created_at', { ascending: true });

      if (!wsError && wsList && wsList.length > 0) {
        const primaryWorkspace = wsList[0] as Workspace;
        this._activeWorkspace.set(primaryWorkspace);

        const { data: ctxList, error: ctxError } = await this.supabase.client
          .from('contexts')
          .select('id, workspace_id, name, color_hex, icon, sort_order')
          .eq('workspace_id', primaryWorkspace.id)
          .order('sort_order', { ascending: true });

        if (!ctxError && ctxList) {
          this._contexts.set(ctxList as WorkspaceContext[]);
        } else {
          this._contexts.set([]);
        }
      } else {
        this._activeWorkspace.set(null);
        this._contexts.set([]);
      }
    } catch {
      this._authError.set('Không thể tải dữ liệu hồ sơ và không gian làm việc.');
    }
  }

  async signOut(): Promise<void> {
    this._isLoading.set(true);
    try {
      await this.supabase.client.auth.signOut();
    } catch {
      // Vẫn dọn phiên cục bộ nếu signOut từ xa gặp lỗi mạng
    }
    this.clearLocalState();
    this._isLoading.set(false);
    await this.router.navigate(['/auth']);
  }

  clearError(): void {
    this._authError.set(null);
  }

  async requestPasswordReset(email: string): Promise<boolean> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      this._authError.set('Vui lòng nhập email hợp lệ để khôi phục mật khẩu.');
      return false;
    }

    this._isLoading.set(true);
    this._authError.set(null);

    try {
      const redirectTo =
        typeof window !== 'undefined' ? `${window.location.origin}/auth` : undefined;
      const { error } = await this.supabase.client.auth.resetPasswordForEmail(
        normalizedEmail,
        redirectTo ? { redirectTo } : undefined
      );
      if (error) {
        this._authError.set('Không thể gửi yêu cầu khôi phục mật khẩu lúc này.');
        return false;
      }
      return true;
    } catch {
      this._authError.set('Không thể gửi yêu cầu khôi phục mật khẩu lúc này.');
      return false;
    } finally {
      this._isLoading.set(false);
    }
  }

  private clearLocalState(): void {
    this._currentUser.set(null);
    this._userProfile.set(null);
    this._activeWorkspace.set(null);
    this._contexts.set([]);
    this._authError.set(null);
  }

  private mapAuthError(message: string): string {
    if (message.includes('Invalid login credentials')) {
      return 'Email hoặc mật khẩu chưa đúng.';
    }
    if (message.includes('User already registered')) {
      return 'Email này đã được đăng ký tài khoản.';
    }
    if (message.includes('Email not confirmed')) {
      return 'Tài khoản chưa xác nhận email.';
    }
    if (message.includes('Password should be')) {
      return 'Mật khẩu cần tối thiểu 6 ký tự.';
    }
    return 'Đã xảy ra lỗi xác thực. Vui lòng thử lại.';
  }
}
