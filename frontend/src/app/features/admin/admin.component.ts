import { Component, OnInit, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import {
  AdminApiService,
  AdminUserRow,
  AdminUserDetail,
  PlatformStats,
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

  readonly activeView     = signal<AdminView>('overview');
  readonly stats          = signal<PlatformStats | null>(null);
  readonly users          = signal<AdminUserRow[]>([]);
  readonly totalUsers     = signal<number>(0);
  readonly selectedUser   = signal<AdminUserDetail | null>(null);
  readonly searchQuery    = signal<string>('');
  readonly currentPage    = signal<number>(1);
  readonly isLoadingStats = signal<boolean>(true);
  readonly isLoadingUsers = signal<boolean>(false);
  readonly isUpdatingRole = signal<string | null>(null);   // userId being updated

  // Phase 15.3 — feedback
  readonly feedback         = signal<FeedbackResponse | null>(null);
  readonly isLoadingFeedback = signal<boolean>(false);
  readonly feedbackStatuses = ['new', 'reviewed', 'resolved'];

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
    this.adminApi.getFeedback().subscribe({
      next: res => { this.feedback.set(res); this.isLoadingFeedback.set(false); },
      error: () => this.isLoadingFeedback.set(false),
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
      error: () => this.isUpdatingRole.set(null),
    });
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
