export interface ValidationResult<T = string> {
  valid: boolean;
  value?: T;
  error?: string;
}

/**
 * Chuẩn hóa số giờ (VAL-D05): tự động đổi dấu phẩy ',' sang dấu chấm '.'
 * và kiểm tra phạm vi hợp lệ [0, 999.99].
 */
export function parseNumericHours(
  raw: number | string | null | undefined,
  fieldLabel = 'Thời lượng'
): ValidationResult<number> {
  let num: number;

  if (typeof raw === 'string') {
    const normalized = raw.trim().replace(/,/g, '.');
    if (!normalized) {
      return { valid: false, error: `${fieldLabel} không được để trống.` };
    }
    num = Number(normalized);
  } else {
    num = Number(raw);
  }

  if (!Number.isFinite(num) || Number.isNaN(num)) {
    return { valid: false, error: `${fieldLabel} phải là số hợp lệ.` };
  }

  if (num < 0 || num > 999.99) {
    return {
      valid: false,
      error: `${fieldLabel} phải nằm trong khoảng từ 0 đến 999.99 giờ.`,
    };
  }

  return { valid: true, value: Number(num.toFixed(2)) };
}

/**
 * Kiểm tra tiêu đề công việc theo VAL-D01 (1–255 ký tự sau TRIM).
 */
export function validateTaskTitle(rawTitle: string): ValidationResult<string> {
  const trimmed = rawTitle.trim();
  if (trimmed.length === 0) {
    return { valid: false, error: 'Vui lòng nhập tên công việc.' };
  }
  if (trimmed.length > 255) {
    return { valid: false, error: 'Tên công việc tối đa 255 ký tự (VAL-D01).' };
  }
  return { valid: true, value: trimmed };
}

/**
 * Kiểm tra ràng buộc trạng thái Bị chặn (VAL-D03):
 * Bắt buộc có blocker_reason >= 3 ký tự hoặc có pic_name.
 */
export function validateBlocker(
  status: string,
  blockerReason?: string | null,
  picName?: string | null
): { valid: boolean; reason: string | null; pic: string | null; error?: string } {
  if (status !== 'blocked') {
    return { valid: true, reason: null, pic: null };
  }

  const reason = (blockerReason ?? '').trim();
  const pic = (picName ?? '').trim();

  if (reason.length < 3 && pic.length === 0) {
    return {
      valid: false,
      reason: null,
      pic: null,
      error:
        'Khi chuyển sang Bị chặn (blocked), cần nhập lý do tối thiểu 3 ký tự hoặc tên người phụ trách (VAL-D03).',
    };
  }

  return {
    valid: true,
    reason: reason || null,
    pic: pic || null,
  };
}

/**
 * Kiểm tra cảnh báo Hạn mềm > Hạn cứng (VAL-D04).
 */
export function getSoftDeadlineWarning(
  softDeadline?: string | null,
  hardDeadline?: string | null
): string | null {
  if (softDeadline && hardDeadline && softDeadline > hardDeadline) {
    return 'Cảnh báo: Hạn mềm đang trễ hơn Hạn cứng (VAL-D04).';
  }
  return null;
}

/**
 * Kiểm tra mật khẩu mạnh theo VAL-D08:
 * Tối thiểu 8 ký tự gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt.
 */
export function validateStrongPassword(password: string): { valid: boolean; error?: string } {
  if (password.length < 8) {
    return { valid: false, error: 'Mật khẩu cần tối thiểu 8 ký tự (VAL-D08).' };
  }

  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);

  if (!hasUpper || !hasLower || !hasDigit || !hasSpecial) {
    return {
      valid: false,
      error: 'Mật khẩu phải gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt.',
    };
  }

  return { valid: true };
}
