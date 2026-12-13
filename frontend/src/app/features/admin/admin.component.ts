import { Component, OnInit, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { AlertService } from 'src/app/core/services/alert.service';
import { AuthService } from 'src/app/auth/services/auth.service';
import { forkJoin } from 'rxjs';
import {
  AdminApiService,
  AdminUserRow,
  AdminUserDetail,
  PlatformStats,
  FeedbackAnalytics,
  FeedbackItem,
  FeedbackResponse,
} from './admin.service';

type AdminView = 'overview' | 'users' | 'feedback';

@Component({
  selector: 'app-admin',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './admin.component.html',
  styleUrls: ['./admin.component.scss'],
})
export class AdminComponent implements OnInit {
  private readonly adminApi = inject(AdminApiService);
  private readonly alerts = inject(AlertService);
  private readonly auth = inject(AuthService);

  readonly activeView     = signal<AdminView>('overview');
  readonly stats          = signal<PlatformStats | null>(null);
  readonly users          = signal<AdminUserRow[]>([]);
  readonly totalUsers     = signal<number>(0);
  readonly selectedUser   = signal<AdminUserDetail | null>(null);
  readonly searchQuery    = signal<string>('');
  readonly currentPage    = signal<number>(1);
  readonly pageCount      = computed(() => Math.max(1, Math.ceil(this.totalUsers() / 50)));
  readonly isLoadingStats = signal<boolean>(true);
  readonly isLoadingUsers = signal<boolean>(false);
  readonly isUpdatingRole = signal<string | null>(null);   // userId being updated
  readonly isUpdatingBypass = signal<string | null>(null);
  readonly showCreateUser = signal(false);
  readonly newUserName = signal('');
  readonly newUserEmail = signal('');
  readonly newUserRole = signal('USER');
  readonly isCreatingUser = signal(false);
  readonly createUserError = signal('');
  readonly createdTemporaryPassword = signal('');
  readonly deleteTarget = signal<AdminUserRow | null>(null);

  // Phase 15.3 — feedback
  readonly feedback         = signal<FeedbackResponse | null>(null);
  readonly feedbackAnalytics = signal<FeedbackAnalytics | null>(null);
  readonly isLoadingFeedback = signal<boolean>(false);
  readonly feedbackStatuses = ['new', 'reviewed', 'resolved'];
  readonly replyTarget = signal<FeedbackItem | null>(null);
  readonly replyMessage = signal('');
  readonly isSendingReply = signal(false);
  readonly replyError = signal('');

  readonly funnelMax = computed(() =>
    Math.max(...(this.stats()?.funnelSteps.map(s => s.count) ?? [1]), 1)
  );

  readonly dauMax = computed(() =>
    Math.max(...(this.stats()?.dailyActiveUsers.map(d => d.count) ?? [1]), 1)
  );

  readonly signupMax = computed(() =>
    Math.max(...(this.stats()?.dailySignups.map(d => d.count) ?? [1]), 1)
  );

  ngOnInit(): void {
    this.loadStats();
    this.loadUsers();
  }

  setView(v: AdminView): void {
    this.activeView.set(v);
    if (v === 'users' && this.users().length === 0) this.loadUsers();
    if (v === 'feedback' && !this.feedback()) this.loadFeedback();
  }

  loadFeedback(): void {
    this.isLoadingFeedback.set(true);
    forkJoin({ analytics: this.adminApi.getFeedbackAnalytics(), records: this.adminApi.getFeedbackRecords() }).subscribe({
      next: ({ analytics, records }) => {
        this.feedbackAnalytics.set(analytics);
        this.feedback.set(records);
        this.isLoadingFeedback.set(false);
        this.alerts.showAlert('Analytics loaded successfully.', 'success');
      },
      error: err => {
        this.isLoadingFeedback.set(false);
        this.alerts.showAlert(this.adminErrorMessage(err), 'error');
      },
    });
  }

  distributionCount(distribution: Record<string, number> | undefined, rating: number): number {
    return distribution?.[String(rating)] ?? 0;
  }

  distributionWidth(distribution: Record<string, number> | undefined, rating: number): number {
    const max = Math.max(1, ...Object.values(distribution ?? {}));
    return Math.round(this.distributionCount(distribution, rating) / max * 100);
  }

  trendHeight(count: number, trend: FeedbackAnalytics['trend']): number {
    const max = Math.max(1, ...trend.map(day => day.count));
    return count === 0 ? 4 : Math.max(8, Math.round(count / max * 100));
  }

  openFeedbackReply(item: FeedbackItem): void {
    this.replyTarget.set(item);
    this.replyMessage.set('');
    this.replyError.set('');
  }

  closeFeedbackReply(): void {
    if (this.isSendingReply()) return;
    this.replyTarget.set(null);
    this.replyMessage.set('');
    this.replyError.set('');
  }

  sendFeedbackReply(): void {
    const item = this.replyTarget();
    const message = this.replyMessage().trim();
    if (!item || !message || this.isSendingReply()) return;
    this.isSendingReply.set(true);
    this.replyError.set('');
    this.adminApi.replyToFeedback(item.id, message).subscribe({
      next: result => {
        this.feedback.update(response => response ? {
          ...response,
          data: response.data.map(record => record.id === item.id ? {
            ...record,
            repliedAt: result.repliedAt,
            repliedBy: result.repliedBy,
            replyMessage: result.replyMessage,
            status: 'resolved',
          } : record),
        } : response);
        this.isSendingReply.set(false);
        this.replyTarget.set(null);
        this.replyMessage.set('');
        this.alerts.showAlert('Response Mail Dispatched.', 'success');
      },
      error: err => {
        this.isSendingReply.set(false);
        this.replyError.set(this.adminErrorMessage(err));
        this.alerts.showAlert(this.adminErrorMessage(err), 'error');
      },
    });
  }

  setFeedbackStatus(item: FeedbackItem, status: string): void {
    const prev = item.status;
    // optimistic
    this.feedback.update(f => f ? { ...f, data: f.data.map(x => x.id === item.id ? { ...x, status } : x) } : f);
    this.adminApi.updateFeedbackStatus(item.id, status).subscribe({
      error: () => this.feedback.update(f => f ? { ...f, data: f.data.map(x => x.id === item.id ? { ...x, status: prev } : x) } : f),
    });
  }

  recommendClass(r: string): string {
    return r === 'yes' ? 'rec--yes' : r === 'no' ? 'rec--no' : 'rec--maybe';
  }
  pct(rate: number): string { return `${(rate * 100).toFixed(1)}%`; }

  loadStats(): void {
    this.isLoadingStats.set(true);
    this.adminApi.getStats().subscribe({
      next:  s  => { this.stats.set(s); this.isLoadingStats.set(false); },
      error: () => this.isLoadingStats.set(false),
    });
  }

  loadUsers(): void {
    this.isLoadingUsers.set(true);
    this.adminApi.getUsers(this.currentPage(), 50, this.searchQuery()).subscribe({
      next: res => {
        this.users.set(res.data);
        this.totalUsers.set(res.total);
        this.isLoadingUsers.set(false);
      },
      error: () => this.isLoadingUsers.set(false),
    });
  }

  onSearch(): void {
    this.currentPage.set(1);
    this.loadUsers();
  }

  openUserDetail(userId: string): void {
    this.adminApi.getUserDetail(userId).subscribe({
      next:  u  => this.selectedUser.set(u),
      error: () => {},
    });
  }

  closeUserDetail(): void {
    this.selectedUser.set(null);
  }

  changeRole(userId: string, newRole: string): void {
    this.isUpdatingRole.set(userId);
    this.adminApi.updateUserRole(userId, newRole).subscribe({
      next: res => {
        this.users.update(list =>
          list.map(u => u.id === userId ? { ...u, role: res.role } : u)
        );
        if (this.selectedUser()?.id === userId) {
          this.selectedUser.update(u => u ? { ...u, role: res.role } : null);
        }
        this.isUpdatingRole.set(null);
      },
      error: err => {
        this.isUpdatingRole.set(null);
        this.alerts.showAlert(this.adminErrorMessage(err), 'error');
      },
    });
  }

  createUser(): void {
    const name = this.newUserName().trim();
    const email = this.newUserEmail().trim();
    if (!name || !email || this.isCreatingUser()) {
      this.createUserError.set('Enter a name and valid email address.');
      return;
    }
    this.isCreatingUser.set(true);
    this.createUserError.set('');
    this.adminApi.createUser({ name, email, role: this.newUserRole() }).subscribe({
      next: result => {
        this.createdTemporaryPassword.set(result.temporaryPassword);
        this.isCreatingUser.set(false);
        this.loadUsers();
        this.loadStats();
        this.alerts.showAlert('User successfully created.', 'success');
      },
      error: err => {
        this.isCreatingUser.set(false);
        this.createUserError.set(this.adminErrorMessage(err));
        this.alerts.showAlert(this.adminErrorMessage(err), 'error');
      },
    });
  }

  async copyTemporaryPassword(): Promise<void> {
    const password = this.createdTemporaryPassword();
    if (!password) return;
    try {
      await navigator.clipboard.writeText(password);
      this.alerts.showAlert('Temporary password copied.', 'success');
    } catch {
      this.alerts.showAlert('Clipboard access is unavailable. Select and copy the password manually.', 'warning');
    }
  }

  closeCreateUser(): void {
    this.showCreateUser.set(false);
    this.newUserName.set('');
    this.newUserEmail.set('');
    this.newUserRole.set('USER');
    this.createUserError.set('');
    this.createdTemporaryPassword.set('');
  }

  requestDelete(user: AdminUserRow): void {
    if (user.id === this.auth.user()?.id) {
      this.alerts.showAlert('You cannot delete your own admin account.', 'warning');
      return;
    }
    this.deleteTarget.set(user);
  }

  confirmDelete(): void {
    const user = this.deleteTarget();
    if (!user) return;
    this.adminApi.deleteUser(user.id).subscribe({
      next: () => {
        this.users.update(list => list.filter(row => row.id !== user.id));
        this.totalUsers.update(total => Math.max(0, total - 1));
        this.deleteTarget.set(null);
        this.loadStats();
        this.alerts.showAlert('User deleted.', 'success');
      },
      error: err => this.alerts.showAlert(this.adminErrorMessage(err), 'error'),
    });
  }

  toggleBypass(user: AdminUserRow): void {
    if (this.isUpdatingBypass()) return;
    this.isUpdatingBypass.set(user.id);
    this.adminApi.toggleBillingBypass(user.id).subscribe({
      next: result => {
        this.users.update(list => list.map(row => row.id === user.id ? { ...row, billingBypass: result.billingBypass } : row));
        this.isUpdatingBypass.set(null);
        this.alerts.showAlert(result.billingBypass ? 'Billing bypass enabled.' : 'Billing bypass disabled.', 'success');
      },
      error: err => {
        this.isUpdatingBypass.set(null);
        this.alerts.showAlert(this.adminErrorMessage(err), 'error');
      },
    });
  }

  private adminErrorMessage(error: any): string {
    if (error?.status === 403) return 'Action Forbidden. Your account is not allowed to perform this operation.';
    if (error?.status === 504) return 'Server Timeout. Please try again.';
    return error?.error?.message ?? error?.message ?? 'The action could not be completed. Please try again.';
  }

  isCurrentAdmin(userId: string): boolean {
    return userId === this.auth.user()?.id;
  }

  previousPage(): void {
    if (this.currentPage() <= 1) return;
    this.currentPage.update(page => page - 1);
    this.loadUsers();
  }

  nextPage(): void {
    if (this.currentPage() >= this.pageCount()) return;
    this.currentPage.update(page => page + 1);
    this.loadUsers();
  }

  // ── Helpers ──────────────────────────────────────────────────────────────────

  engagementColour(score: number): string {
    return score >= 70 ? 'high' : score >= 40 ? 'mid' : 'low';
  }

  relativeTime(dateStr: string | null): string {
    if (!dateStr) return 'Never';
    const diff = Date.now() - new Date(dateStr).getTime();
    const days = Math.floor(diff / 86400000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    if (days < 7)   return `${days}d ago`;
    if (days < 30)  return `${Math.floor(days / 7)}w ago`;
    return `${Math.floor(days / 30)}mo ago`;
  }

  barHeightPct(count: number, max: number): number {
    return max > 0 ? Math.round((count / max) * 100) : 0;
  }
}
