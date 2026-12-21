import { IGuidanceTourPosition, IShowGuidanceStepMessage } from "../interactive-api-shared/types";
import { GuidanceManager, GuidanceStepEnd } from "./guidance-manager";

export interface IGuidanceTourStep extends Omit<IShowGuidanceStepMessage, "stepId" | "tour"> {
  // The interactive (its ref_id) whose target the step points at; absent for a step on the host's own UI.
  interactiveId?: string;
}
export interface IGuidanceTour {
  tourId: string;
  steps: IGuidanceTourStep[];
}
/**
 * A step the host draws itself: on its own UI, or pointing at the frame of an interactive without guidance. end()
 * takes the step down; the runner counts the step as ended at once and does not wait for finished after calling it.
 */
export interface IHostGuidanceStep {
  finished: Promise<GuidanceStepEnd>;
  end: () => void;
}
export type HostGuidanceStepDrawer = (step: IGuidanceTourStep, position: IGuidanceTourPosition) => IHostGuidanceStep;
export type GuidanceTourStepCheck =
  (step: IGuidanceTourStep, position: IGuidanceTourPosition) => boolean | Promise<boolean>;
export type GuidanceTourEnd =
  { status: "completed" } |
  { status: "dismissed"; index: number; reason?: string } |
  { status: "canceled"; index: number } |
  { status: "failed"; index: number; step: GuidanceStepEnd | { status: "notPermitted" } };
export interface IGuidanceTourRunnerOptions {
  // Draws host steps, and steps for an interactive that does not support guidance. Without it such a step fails.
  showHostStep?: HostGuidanceStepDrawer;
  // Awaited before each step is shown, for example to reserve it; false, a throw or a rejection fails the tour there.
  beforeStep?: GuidanceTourStepCheck;
}

// A drawer whose cleanup throws must not keep the tour from settling or the caller of cancel() from returning.
const endHostStep = (hostStep: IHostGuidanceStep) => {
  try {
    hostStep.end();
  } catch {
    return;
  }
};

interface ITourRun {
  canceled: boolean;
  endStep: () => void;
}

/**
 * Runs one tour at a time across the host's UI and its interactives: shows each step through the GuidanceManager
 * or the host's drawer, advances on completed, and ends on dismissed, on cancel(), or when a step cannot be shown.
 */
export class GuidanceTourRunner {
  private run?: ITourRun;

  constructor(private manager: GuidanceManager, private options: IGuidanceTourRunnerOptions = {}) {}

  /** Starts a tour, canceling any tour still running. Always resolves, with how the tour ended. */
  public start(tour: IGuidanceTour): Promise<GuidanceTourEnd> {
    // The new run owns the runner before the old step is taken down, in case taking it down starts another tour.
    const previous = this.run;
    const run: ITourRun = { canceled: false, endStep: () => undefined };
    this.run = run;
    if (previous) {
      previous.canceled = true;
      previous.endStep();
    }
    return this.runSteps(tour, run).then(end => {
      if (this.run === run) {
        this.run = undefined;
      }
      return end;
    });
  }

  /** Cancels the running tour, taking its current step down. */
  public cancel() {
    const run = this.run;
    if (!run) {
      return;
    }
    this.run = undefined;
    run.canceled = true;
    run.endStep();
  }

  public get running(): boolean {
    return this.run !== undefined;
  }

  private async runSteps(tour: IGuidanceTour, run: ITourRun): Promise<GuidanceTourEnd> {
    const count = tour.steps.length;
    for (let index = 0; index < count; index++) {
      const step = tour.steps[index];
      const position: IGuidanceTourPosition = { tourId: tour.tourId, index, count };
      if (run.canceled) {
        return { status: "canceled", index };
      }
      const permitted = await this.permitted(step, position, run);
      if (run.canceled) {
        return { status: "canceled", index };
      }
      if (!permitted) {
        return { status: "failed", index, step: { status: "notPermitted" } };
      }
      const end = await this.showOne(step, position, run);
      if (run.canceled) {
        return { status: "canceled", index };
      }
      if (end.status === "completed") {
        continue;
      }
      if (end.status === "dismissed") {
        return { status: "dismissed", index, reason: end.reason };
      }
      return { status: "failed", index, step: end };
    }
    return { status: "completed" };
  }

  // Settles false at once when the tour is canceled, so cancel() never waits on the host's check.
  private permitted(step: IGuidanceTourStep, position: IGuidanceTourPosition, run: ITourRun): Promise<boolean> {
    const beforeStep = this.options.beforeStep;
    if (!beforeStep) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>(resolve => {
      run.endStep = () => resolve(false);
      try {
        Promise.resolve(beforeStep(step, position)).then(ok => resolve(ok !== false), () => resolve(false));
      } catch {
        resolve(false);
      }
    });
  }

  private showOne(step: IGuidanceTourStep, position: IGuidanceTourPosition, run: ITourRun) {
    const { interactiveId, ...input } = step;
    if (interactiveId === undefined) {
      return this.showOnHost(step, position, run);
    }
    const shown = this.manager.showStep(interactiveId, { ...input, tour: position });
    run.endStep = () => this.manager.endStep(interactiveId, shown.stepId);
    return shown.finished.then(end =>
      end.status === "unsupported" && this.options.showHostStep ? this.showOnHost(step, position, run) : end);
  }

  private showOnHost(step: IGuidanceTourStep, position: IGuidanceTourPosition, run: ITourRun) {
    if (run.canceled) {
      return Promise.resolve<GuidanceStepEnd>({ status: "ended" });
    }
    if (!this.options.showHostStep) {
      return Promise.resolve<GuidanceStepEnd>({ status: "unsupported" });
    }
    run.endStep = () => undefined;
    let hostStep: IHostGuidanceStep;
    try {
      hostStep = this.options.showHostStep(step, position);
    } catch {
      // A drawer that cannot draw is the same as having none.
      return Promise.resolve<GuidanceStepEnd>({ status: "unsupported" });
    }
    // The drawer may cancel the tour, or start another, before it returns.
    if (run.canceled) {
      hostStep.finished.then(undefined, () => undefined);
      endHostStep(hostStep);
      return Promise.resolve<GuidanceStepEnd>({ status: "ended" });
    }
    return new Promise<GuidanceStepEnd>(resolve => {
      run.endStep = () => {
        resolve({ status: "ended" });
        endHostStep(hostStep);
      };
      hostStep.finished.then(resolve, () => resolve({ status: "unsupported" }));
    });
  }
}
