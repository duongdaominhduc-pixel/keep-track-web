import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'app-auth-page',
  imports: [RouterLink],
  templateUrl: './auth-page.component.html',
})
export class AuthPageComponent {
  protected readonly authService = inject(AuthService);

  protected readonly mode = signal<'login' | 'register' | 'forgot'>('login');
  protected readonly email = signal<string>('');
  protected readonly password = signal<string>('');
  protected readonly displayName = signal<string>('');
  protected readonly showPassword = signal<boolean>(false);
  protected readonly confirmationNotice = signal<string | null>(null);

  protected switchMode(nextMode: 'login' | 'register' | 'forgot'): void {
    this.mode.set(nextMode);
    this.authService.clearError();
    this.confirmationNotice.set(null);
  }

  protected togglePasswordVisibility(): void {
    this.showPassword.update((visible) => !visible);
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.confirmationNotice.set(null);

    if (this.mode() === 'login') {
      await this.authService.signIn(this.email(), this.password());
      return;
    }

    if (this.mode() === 'forgot') {
      const sent = await this.authService.requestPasswordReset(this.email());
      if (sent) {
        this.confirmationNotice.set(
          'Nếu email tồn tại trong hệ thống, liên kết đặt lại mật khẩu (hết hạn sau 60 phút) đã được gửi tới hộp thư của bạn.'
        );
      }
      return;
    }

    const result = await this.authService.signUp(
      this.email(),
      this.password(),
      this.displayName()
    );

    if (result.ok && result.needsEmailConfirmation) {
      this.confirmationNotice.set(
        'Đăng ký thành công! Vui lòng kiểm tra hộp thư email để xác nhận tài khoản trước khi đăng nhập.'
      );
    }
  }
}
