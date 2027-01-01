import { AppUser, UserRole } from '../types';

const SESSION_KEY = 'fleetops_user_session';
const USER_FILTER_KEY = 'fleetops_master_user_filter';

export async function hashPassword(password: string): Promise<string> {
  const data = new TextEncoder().encode(password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

export function getStoredSession(): AppUser | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AppUser;
  } catch {
    return null;
  }
}

export function setStoredSession(user: AppUser | null): void {
  if (user) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(user));
  } else {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(USER_FILTER_KEY);
  }
}

export function getSelectedUserFilter(): string | null {
  try {
    return localStorage.getItem(USER_FILTER_KEY) || null;
  } catch {
    return null;
  }
}

export function setSelectedUserFilter(userId: string | null): void {
  if (userId) {
    localStorage.setItem(USER_FILTER_KEY, userId);
  } else {
    localStorage.removeItem(USER_FILTER_KEY);
  }
}

export function getEffectiveUserFilterId(): string | null {
  const user = getStoredSession();
  if (!user) return null;
  if (user.role !== UserRole.MasterAdmin) {
    return user.id;
  }
  return getSelectedUserFilter();
}

export function getEffectiveCreatedById(): string | null {
  const user = getStoredSession();
  if (!user) return null;
  if (user.role !== UserRole.MasterAdmin) {
    return user.id;
  }
  return getSelectedUserFilter() || user.id;
}
