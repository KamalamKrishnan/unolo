import type { ChangePasswordInput, ForgotPasswordInput, LoginInput, ResetPasswordInput, SessionDTO } from '@fieldops/shared';
import { api, apiRequest } from './api';

export const authApi = {
  /** Returns the session, or null when not signed in (tries one refresh first). */
  me: async (): Promise<SessionDTO | null> => {
    try {
      return await apiRequest<SessionDTO>('/auth/me', { quietUnauthorized: true });
    } catch (e) {
      if ((e as { status?: number }).status === 401) return null;
      throw e;
    }
  },
  login: (input: LoginInput) => api.post<SessionDTO>('/auth/login', input),
  logout: () => api.post<void>('/auth/logout'),
  changePassword: (input: ChangePasswordInput) => api.post<void>('/auth/change-password', input),
  forgotPassword: (input: ForgotPasswordInput) => api.post<{ message: string }>('/auth/forgot-password', input),
  resetPassword: (input: ResetPasswordInput) => api.post<void>('/auth/reset-password', input),
};
