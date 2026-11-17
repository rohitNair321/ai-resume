import { Component, Input, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { trigger, transition, style, animate } from '@angular/animations';
import { PrepRoadmapData, PrepRoadmapTask } from 'src/app/core/services/chat-api.service';
import { ChatApiService } from 'src/app/core/services/chat-api.service';

interface WeekView {
  week: number;
  tasks: PrepRoadmapTask[];
  locked: boolean;
}

@Component({
  selector: 'app-prep-roadmap',
  standalone: true,
  imports: [CommonModule, RouterModule],
  animations: [
    trigger('fadeIn', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(8px)' }),
        animate('200ms ease-out', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
  template: `
    @if (_roadmap()) {
      <div class="roadmap" @fadeIn>
        <div class="roadmap__header">
          <span class="material-icons">route</span>
          <div>
            <h3 class="roadmap__title">4-Week Prep Roadmap</h3>
            <p class="roadmap__subtitle">
              Domain: <strong>{{ _roadmap()!.domain }}</strong> ·
              {{ _roadmap()!.missingSkills.length }} skills to learn
            </p>
          </div>
        </div>

        <!-- Week tabs -->
        <div class="roadmap__tabs">
          @for (w of [1,2,3,4]; track w) {
            <button
              class="roadmap__tab"
              [class.roadmap__tab--active]="activeWeek() === w"
              [class.roadmap__tab--locked]="weeks()[w - 1].locked"
              (click)="activeWeek.set(w)">
              <span class="material-icons roadmap__tab-icon">
                {{ weeks()[w - 1].locked ? 'lock' : 'check_circle_outline' }}
              </span>
              Week {{ w }}
            </button>
          }
        </div>

        <!-- Active week content -->
        @let wk = weeks()[activeWeek() - 1];

        @if (wk.locked) {
          <div class="roadmap__locked">
            <span class="material-icons roadmap__lock-icon">lock</span>
            <p>Weeks 2–4 are available after signing in.</p>
            <a routerLink="/auth/login" class="btn btn-primary btn-sm">Sign in to unlock</a>
          </div>
        } @else {
          <div class="roadmap__tasks">
            @for (task of wk.tasks; track task.day; let i = $index) {
              <label
                class="roadmap__task"
                [class.roadmap__task--done]="task.completed"
                @fadeIn>
                <input
                  type="checkbox"
                  class="roadmap__checkbox"
                  [checked]="task.completed"
                  [disabled]="savingTask() === (activeWeek() + '-' + i)"
                  (change)="toggleTask($event, i)">
                <div class="roadmap__task-body">
                  <span class="roadmap__task-day">Day {{ task.day }}</span>
                  <span class="roadmap__task-label">{{ task.task }}</span>
                  <div class="roadmap__task-meta">
                    <span class="roadmap__hours">~{{ task.estimatedHours }}h</span>
                    @if (task.resource) {
                      <a [href]="task.resource" target="_blank" rel="noopener" class="roadmap__resource">
                        Resource ↗
                      </a>
                    }
                  </div>
                </div>
                @if (savingTask() === (activeWeek() + '-' + i)) {
                  <span class="material-icons roadmap__spinner">sync</span>
                }
              </label>
            }
          </div>
        }

        <!-- Skills summary -->
        @if (_roadmap()!.missingSkills.length) {
          <div class="roadmap__skills">
            <span class="roadmap__skills-label">Focus skills:</span>
            @for (s of _roadmap()!.missingSkills.slice(0, 6); track s) {
              <span class="roadmap__chip roadmap__chip--missing">{{ s }}</span>
            }
          </div>
        }
      </div>
    }
  `,
  styleUrls: ['./prep-roadmap.component.scss'],
})
export class PrepRoadmapComponent {
  private readonly api = inject(ChatApiService);

  @Input() isAuthenticated: boolean = false;

  @Input() set roadmap(val: PrepRoadmapData | null) {
    this._roadmap.set(val);
  }

  readonly _roadmap   = signal<PrepRoadmapData | null>(null);
  readonly activeWeek = signal<number>(1);
  readonly savingTask = signal<string | null>(null);

  readonly weeks = computed<WeekView[]>(() => {
    const r = this._roadmap();
    return [
      { week: 1, tasks: r?.week1 ?? [], locked: false },
      { week: 2, tasks: r?.week2 ?? [], locked: !this.isAuthenticated || !!r?.locked },
      { week: 3, tasks: r?.week3 ?? [], locked: !this.isAuthenticated || !!r?.locked },
      { week: 4, tasks: r?.week4 ?? [], locked: !this.isAuthenticated || !!r?.locked },
    ];
  });

  toggleTask(event: Event, taskIndex: number): void {
    const roadmap = this._roadmap();
    if (!roadmap) return;
    const completed = (event.target as HTMLInputElement).checked;
    const week = this.activeWeek();
    const key = `${week}-${taskIndex}`;

    this.savingTask.set(key);

    this._updateWeekTask(week, taskIndex, completed);

    this.api.markRoadmapProgress(roadmap.id, week, taskIndex, completed).subscribe({
      next: () => this.savingTask.set(null),
      error: () => {
        this._updateWeekTask(week, taskIndex, !completed);
        this.savingTask.set(null);
      },
    });
  }

  private _updateWeekTask(week: number, taskIndex: number, completed: boolean): void {
    const weekKeys: Record<number, string> = { 1: 'week1', 2: 'week2', 3: 'week3', 4: 'week4' };
    const key = weekKeys[week];
    if (!key) return;
    this._roadmap.update(r => {
      if (!r) return r;
      const tasks = [...((r as any)[key] as PrepRoadmapTask[] ?? [])];
      tasks[taskIndex] = { ...tasks[taskIndex], completed };
      return { ...r, [key]: tasks };
    });
  }
}
