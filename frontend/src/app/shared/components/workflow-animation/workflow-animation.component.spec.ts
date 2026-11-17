import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { WorkflowAnimationComponent } from './workflow-animation.component';

describe('WorkflowAnimationComponent', () => {
  let component: WorkflowAnimationComponent;
  let fixture: ComponentFixture<WorkflowAnimationComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [WorkflowAnimationComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(WorkflowAnimationComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    // Ensure timer is cleared between tests
    (component as any)._clearTimer();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('"See How It Works" starts auto-play through all 7 stages', fakeAsync(() => {
    expect(component.hasStarted()).toBeFalse();
    component.startAnimation();
    expect(component.hasStarted()).toBeTrue();
    expect(component.isAnimating()).toBeTrue();
    expect(component.currentIndex()).toBe(0);

    // Advance through all 7 stages (2800ms each × 7 advances)
    for (let i = 0; i < 7; i++) tick(2800);

    expect(component.isComplete()).toBeTrue();
    expect(component.isAnimating()).toBeFalse();
  }));

  it('Nav dots jump to correct stage', () => {
    component.jumpToCard(3);
    expect(component.currentIndex()).toBe(3);
    component.jumpToCard(0);
    expect(component.currentIndex()).toBe(0);
  });

  it('nextCard / prevCard advance and retreat correctly', fakeAsync(() => {
    expect(component.currentIndex()).toBe(0);
    component.nextCard();
    tick(720);
    expect(component.currentIndex()).toBe(1);
    component.prevCard();
    tick(720);
    expect(component.currentIndex()).toBe(0);
  }));

  it('prevCard does nothing at index 0', fakeAsync(() => {
    component.prevCard();
    tick(720);
    expect(component.currentIndex()).toBe(0);
  }));

  it('nextCard does nothing at last stage', fakeAsync(() => {
    component.jumpToCard(6);
    tick(720);
    component.nextCard();
    tick(720);
    expect(component.currentIndex()).toBe(6);
  }));

  it('cardClass returns "active" for current index', () => {
    expect(component.cardClass(0)).toBe('active');
  });

  it('cardClass returns "behind-1" for index + 1', () => {
    expect(component.cardClass(1)).toBe('behind-1');
  });

  it('Replay resets to stage 0 with hasStarted = false', fakeAsync(() => {
    component.startAnimation();
    tick(2800 * 7);
    expect(component.isComplete()).toBeTrue();
    component.replay();
    expect(component.hasStarted()).toBeFalse();
    expect(component.currentIndex()).toBe(0);
    expect(component.isComplete()).toBeFalse();
  }));

  it('isTransitioning prevents double-tap race condition', fakeAsync(() => {
    component.nextCard();
    // isTransitioning is true immediately after first call
    const firstIdx = component.currentIndex();
    component.nextCard(); // should be blocked
    tick(720);
    // only one advance should have happened
    expect(component.currentIndex()).toBe(firstIdx);
  }));

  it('clearInterval called on ngOnDestroy', () => {
    component.startAnimation();
    const clearSpy = spyOn(window, 'clearInterval').and.callThrough();
    component.ngOnDestroy();
    expect(clearSpy).toHaveBeenCalled();
  });

  it('isCardActive returns true only for current index', () => {
    expect(component.isCardActive(0)).toBeTrue();
    expect(component.isCardActive(1)).toBeFalse();
  });

  it('progress computed is correct', () => {
    // index 0 → (0+1)/7 * 100 → 14
    expect(component.progress()).toBe(14);
    component.jumpToCard(6);
    expect(component.progress()).toBe(100);
  });

  it('should have no console errors on creation', () => {
    const consoleSpy = spyOn(console, 'error');
    fixture.detectChanges();
    expect(consoleSpy).not.toHaveBeenCalled();
  });
});
