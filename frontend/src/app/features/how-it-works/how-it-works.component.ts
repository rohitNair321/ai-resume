import { Component } from '@angular/core';
import { WorkflowAnimationComponent } from '../../shared/components/workflow-animation/workflow-animation.component';

@Component({
  selector: 'app-how-it-works',
  standalone: true,
  imports: [WorkflowAnimationComponent],
  template: `<app-workflow-animation />`,
})
export class HowItWorksComponent {}
