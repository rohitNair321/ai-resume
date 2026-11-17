import { ChangeDetectionStrategy, Component, EventEmitter, Injector, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CommonApp } from 'src/app/core/services/common';

@Component({
  selector: 'app-resume-optimizer',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './resume-optimizer.component.html',
  styleUrls: ['./resume-optimizer.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResumeOptimizerComponent extends CommonApp {

  constructor(public override injector: Injector) {
    super(injector);
  }

  @Input() resume: any;
  @Input() jobMatch: any;
  /** Emitted when user clicks "Tailor Resume" — parent switches to the tailor tab */
  @Output() tailorRequested = new EventEmitter<void>();

  openTailor() {
    this.tailorRequested.emit();
  }
}