import {
  Component, ChangeDetectionStrategy, Injector, signal, computed, OnInit,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormBuilder, FormGroup, Validators, AbstractControl } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { CommonApp } from 'src/app/core/services/common';
import { trigger, transition, style, animate } from '@angular/animations';

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  templateUrl: './profile.component.html',
  styleUrls: ['./profile.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeIn', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(12px)' }),
        animate('280ms ease-out', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class ProfileComponent extends CommonApp implements OnInit {

  private readonly http = inject(HttpClient);
  private readonly fb   = inject(FormBuilder);

  readonly isLoading    = signal(true);
  readonly isSaving     = signal(false);
  readonly isUploadingAvatar = signal(false);
  readonly successMsg   = signal<string | null>(null);
  readonly errorMsg     = signal<string | null>(null);
  readonly avatarPreview = signal<string | null>(null);
  /** Set to true if the avatar <img> fails to load — shows initials fallback */
  readonly avatarImgError = signal(false);

  readonly profileData  = signal<any>(null);
  languages: { code: string; label: string }[] = [];

  form!: FormGroup;

  readonly memberSince = computed(() => {
    const d = this.profileData()?.createdAt;
    if (!d) return '—';
    return new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  });

  readonly providerLabel = computed(() => {
    const p = this.profileData()?.provider;
    return p === 'google' ? 'Google' : 'Email / Password';
  });

  constructor(override injector: Injector) {
    super(injector);
    this.form = this.fb.group({
      displayName: ['', [Validators.maxLength(60)]],
      username:    ['', [Validators.minLength(3), Validators.maxLength(30),
                         Validators.pattern(/^[a-z0-9_]+$/i)]],
      bio:         ['', [Validators.maxLength(300)]],
      location:    ['', [Validators.maxLength(100)]],
      linkedinUrl: ['', [Validators.pattern(/^https?:\/\/.+/)]],
      githubUrl:   ['', [Validators.pattern(/^https?:\/\/.+/)]],
      language:    ['en'],
    });

    this.languages = [
      { code: 'en', label: 'English' },
      { code: 'hi', label: 'हिन्दी (Hindi)' },
      { code: 'ta', label: 'தமிழ் (Tamil)' },
      { code: 'te', label: 'తెలుగు (Telugu)' },
      { code: 'kn', label: 'ಕನ್ನಡ (Kannada)' },
      { code: 'mr', label: 'मराठी (Marathi)' },
    ];
  }

  ngOnInit() {
    this.http.get<any>(`${this.appService.api.user}/me`, { withCredentials: true })
      .subscribe({
        next: (res) => {
          const data = res.data ?? res;
          this.profileData.set(data);
          this.avatarPreview.set(this._upgradeAvatarUrl(data.avatarUrl));
          this.avatarImgError.set(false);
          this.form.patchValue({
            displayName: data.displayName ?? '',
            username:    data.username    ?? '',
            bio:         data.bio         ?? '',
            location:    data.location    ?? '',
            linkedinUrl: data.linkedinUrl ?? '',
            githubUrl:   data.githubUrl   ?? '',
            language:    data.language    ?? 'en',
          });
          this.isLoading.set(false);
        },
        error: () => {
          this.errorMsg.set('Failed to load profile. Please try again.');
          this.isLoading.set(false);
        },
      });
  }

  save() {
    if (this.form.invalid || this.isSaving()) return;
    this.isSaving.set(true);
    this.successMsg.set(null);
    this.errorMsg.set(null);

    const payload: Record<string, string> = {};
    const raw = this.form.value;
    if (raw.displayName !== undefined) payload['displayName'] = raw.displayName;
    if (raw.username    !== undefined) payload['username']    = raw.username;
    if (raw.bio         !== undefined) payload['bio']         = raw.bio;
    if (raw.location    !== undefined) payload['location']    = raw.location;
    if (raw.linkedinUrl !== undefined) payload['linkedinUrl'] = raw.linkedinUrl;
    if (raw.githubUrl   !== undefined) payload['githubUrl']   = raw.githubUrl;
    if (raw.language    !== undefined) payload['language']    = raw.language;

    this.http.patch<any>(`${this.appService.api.user}/me`, payload, { withCredentials: true })
      .subscribe({
        next: (res) => {
          const data = res.data ?? res;
          this.profileData.set(data);
          if (data.avatarUrl) {
            this.avatarPreview.set(this._upgradeAvatarUrl(data.avatarUrl));
            this.avatarImgError.set(false);
          }
          // Sync into auth user signal so topbar updates immediately
          this.authService.user.update(u => ({
            ...u,
            displayName: data.displayName,
            name: data.name,
            avatarUrl: data.avatarUrl,
          }));
          this.isSaving.set(false);
          this.successMsg.set('Profile saved successfully.');
          setTimeout(() => this.successMsg.set(null), 4000);
        },
        error: (err) => {
          const msg = err?.error?.message ?? 'Failed to save. Please try again.';
          this.errorMsg.set(msg);
          this.isSaving.set(false);
        },
      });
  }

  onAvatarSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file  = input.files?.[0];
    if (!file) return;

    // Local preview
    const reader = new FileReader();
    reader.onload = () => this.avatarPreview.set(reader.result as string);
    reader.readAsDataURL(file);

    // Upload
    this.isUploadingAvatar.set(true);
    const fd = new FormData();
    fd.append('avatar', file);

    this.http.post<any>(`${this.appService.api.user}/avatar`, fd, { withCredentials: true })
      .subscribe({
        next: (res) => {
          const url = res.data?.avatarUrl ?? res.avatarUrl;
          if (url) {
            this.avatarPreview.set(url);   // local upload URL — use as-is (already full URL)
            this.avatarImgError.set(false);
            this.profileData.update(p => ({ ...p, avatarUrl: url }));
            this.authService.user.update(u => ({ ...u, avatarUrl: url }));
          }
          this.isUploadingAvatar.set(false);
          this.successMsg.set('Avatar updated.');
          setTimeout(() => this.successMsg.set(null), 3000);
        },
        error: (err) => {
          const msg = err?.error?.message ?? 'Avatar upload failed.';
          this.errorMsg.set(msg);
          this.isUploadingAvatar.set(false);
        },
      });
  }

  /** Returns the highest-resolution version of a Google photo URL, passes others through */
  private _upgradeAvatarUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    if (url.startsWith('http')) return url.replace(/=s\d+-c$/, '=s400-c');
    return url;
  }

  fieldError(name: string): string | null {
    const ctrl: AbstractControl | null = this.form.get(name);
    if (!ctrl || !ctrl.dirty || ctrl.valid) return null;
    if (ctrl.errors?.['minlength']) return `Minimum ${ctrl.errors['minlength'].requiredLength} characters.`;
    if (ctrl.errors?.['maxlength']) return `Maximum ${ctrl.errors['maxlength'].requiredLength} characters.`;
    if (ctrl.errors?.['pattern'] && name === 'username') return 'Only letters, numbers, and underscores.';
    if (ctrl.errors?.['pattern']) return 'Please enter a valid URL (starting with https://).';
    return null;
  }
}
