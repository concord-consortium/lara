import * as React from "react";
const { useEffect, useRef, useState } = React;
import {
  IRuntimeInitInteractive, IGuidanceTarget, IShowGuidanceStepMessage, IEndGuidanceStepMessage,
  IGuidanceStepStatusMessage, GuidanceStepStatus, setGuidanceTargets, addGuidanceStepListener,
  removeGuidanceStepListener, addEndGuidanceStepListener, removeEndGuidanceStepListener, reportGuidanceStepStatus
} from "../../../interactive-api-client";
import { MessageLog, useMessageLog } from "./log";
import { BoldText } from "./bold-text";

interface Props {
  initMessage: IRuntimeInitInteractive<any, any>;
}

const sampleTargets: IGuidanceTarget[] = [
  { id: "sample-button", label: "Sample button", visible: true },
  { id: "sample-slider", label: "Sample slider", visible: true },
  { id: "sample-hidden", label: "Hidden sample", visible: false }
];

const outlineStyle: React.CSSProperties = { outline: "3px solid orange", outlineOffset: 2 };

export const GuidancePanel: React.FC<Props> = ({ initMessage }) => {
  const { entries, log } = useMessageLog();
  const [targets, setTargets] = useState(sampleTargets);
  const [step, setStep] = useState<IShowGuidanceStepMessage>();
  const [held, setHeld] = useState(false);
  const [cannotShowReason, setCannotShowReason] = useState("notVisible");
  const [slider, setSlider] = useState(5);
  const [holdNewSteps, setHoldNewSteps] = useState(false);
  const stepRef = useRef<IShowGuidanceStepMessage>();
  stepRef.current = step;
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  const holdNewStepsRef = useRef(holdNewSteps);
  holdNewStepsRef.current = holdNewSteps;

  const report = (status: GuidanceStepStatus, reason?: string) => {
    const current = stepRef.current;
    if (!current) {
      return;
    }
    const message: IGuidanceStepStatusMessage = reason ? { stepId: current.stepId, status, reason }
      : { stepId: current.stepId, status };
    reportGuidanceStepStatus(message);
    log("out", "guidanceStepStatus", message);
    if (status !== "waiting" && status !== "shown") {
      setStep(undefined);
    }
  };

  useEffect(() => {
    setGuidanceTargets(targets);
    log("out", "guidanceTargets", { targets });
  }, [targets, log]);

  useEffect(() => {
    const handleStep = (message: IShowGuidanceStepMessage) => {
      log("in", "showGuidanceStep", message);
      const stepTarget = targetsRef.current.find(t => t.id === message.targetId);
      setHeld(holdNewStepsRef.current || !stepTarget?.visible);
      setStep(message);
    };
    const handleEnd = (message: IEndGuidanceStepMessage) => {
      log("in", "endGuidanceStep", message);
      setStep(current => current?.stepId === message.stepId ? undefined : current);
    };
    addGuidanceStepListener(handleStep);
    addEndGuidanceStepListener(handleEnd);
    return () => {
      removeGuidanceStepListener(handleStep);
      removeEndGuidanceStepListener(handleEnd);
    };
  }, [log]);

  const stepId = step?.stepId;
  const drawn = !!step && !held;
  useEffect(() => {
    if (drawn && stepId) {
      const message: IGuidanceStepStatusMessage = { stepId, status: "shown" };
      reportGuidanceStepStatus(message);
      log("out", "guidanceStepStatus", message);
    }
  }, [drawn, stepId, log]);

  const target = step && targets.find(t => t.id === step.targetId);
  const outlined = (id: string) => drawn && step?.targetId === id ? outlineStyle : undefined;
  const handleTargetAction = (id: string) => {
    if (drawn && step?.targetId === id && step.advance === "targetAction") {
      report("completed");
    }
  };

  const handleVisibleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const id = e.target.name;
    const visible = e.target.checked;
    setTargets(current => current.map(t => t.id === id ? { ...t, visible } : t));
  };
  const handleBringIntoView = () => {
    const id = stepRef.current?.targetId;
    setTargets(current => current.map(t => t.id === id ? { ...t, visible: true } : t));
    setHeld(false);
  };
  const isVisible = (id: string) => !!targets.find(t => t.id === id)?.visible;
  const handleSampleButton = () => handleTargetAction("sample-button");
  const handleHiddenButton = () => handleTargetAction("sample-hidden");
  const handleSlider = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSlider(Number(e.target.value));
    handleTargetAction("sample-slider");
  };
  const handleWait = () => report("waiting");
  const handleShown = () => {
    if (held) {
      setHeld(false);
    } else {
      report("shown");
    }
  };
  const handleNext = () => report("completed");
  const handleClose = () => report("dismissed");
  const handleReplace = () => report("dismissed", "replaced");
  const handleCannotShow = () => report("cannotShow", cannotShowReason || undefined);
  const handleReasonChange = (e: React.ChangeEvent<HTMLInputElement>) => setCannotShowReason(e.target.value);
  const handleHoldNewSteps = (e: React.ChangeEvent<HTMLInputElement>) => setHoldNewSteps(e.target.checked);

  const { guidance } = initMessage.hostFeatures;
  const isLast = !step?.tour || step.tour.index === step.tour.count - 1;

  return (
    <fieldset>
      <legend>Guidance</legend>
      <div>Host support: {guidance ? `yes (version ${guidance.version})` : "no"}</div>
      <div>
        Targets:
        {targets.map(t => (
          <label key={t.id} style={{ marginLeft: 10 }}>
            <input type="checkbox" name={t.id} checked={t.visible} onChange={handleVisibleChange} /> {t.id} visible
          </label>
        ))}
      </div>
      <label>
        <input type="checkbox" checked={holdNewSteps} onChange={handleHoldNewSteps} /> Hold new steps undrawn
        (steps on hidden targets are always held)
      </label>
      <div className="padded">
        {isVisible("sample-button") &&
          <button style={outlined("sample-button")} onClick={handleSampleButton}>Sample button</button>}
        {isVisible("sample-slider") &&
          <input type="range" aria-label="Sample slider" min={0} max={10} value={slider}
            style={{ ...outlined("sample-slider"), marginLeft: 10 }} onChange={handleSlider} />}
        {isVisible("sample-hidden") &&
          <button style={{ ...outlined("sample-hidden"), marginLeft: 10 }} onClick={handleHiddenButton}>
            Hidden sample
          </button>}
      </div>
      {step &&
        <div className="padded" style={{ border: "1px solid #888", margin: "5px 0" }}>
          {step.title && <div><strong><BoldText text={step.title} /></strong></div>}
          <div className="pre"><BoldText text={step.text} /></div>
          <div>
            Target: {step.targetId} · Advance: {step.advance}
            {step.tour && ` · Tour ${step.tour.tourId}: step ${step.tour.index + 1} of ${step.tour.count}`}
            {held && " · held (not drawn)"}
          </div>
          {target && !target.visible && <button onClick={handleBringIntoView}>Bring into view</button>}
          <div>
            <button onClick={handleWait} disabled={!held}>Wait</button>
            <button onClick={handleShown} disabled={!target?.visible}>Shown</button>
            <button onClick={handleNext}>{isLast ? "Done" : "Next"}</button>
            <button onClick={handleClose}>Close</button>
            <button onClick={handleReplace}>Replace</button>
            <button onClick={handleCannotShow}>Cannot show</button>
            <input type="text" value={cannotShowReason} onChange={handleReasonChange} placeholder="reason"
              aria-label="Cannot show reason" />
          </div>
        </div>
      }
      <MessageLog entries={entries} />
    </fieldset>
  );
};
