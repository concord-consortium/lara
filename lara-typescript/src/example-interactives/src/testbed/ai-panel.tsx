import * as React from "react";
const { useEffect, useRef, useState } = React;
import {
  IRuntimeInitInteractive, IAiReplyMessage, IAiRunState, IAiActionRequest, AiRunStateName, AiReplySurface,
  AiActionResult, IAiActionCancellation, JsonObject, setAiActions, setAiContext, setAiContextHandler, startAiTurn,
  addAiReplyListener, removeAiReplyListener, reportAiReplyStatus, setAiActionHandler
} from "../../../interactive-api-client";
import { MessageLog, useMessageLog } from "./log";
import { BoldText } from "./bold-text";

interface Props {
  initMessage: IRuntimeInitInteractive<any, any>;
}

const sampleActions = [
  {
    name: "setSpeed", label: "Set speed", description: "Sets the speed, 0 to 10", kind: "setting",
    parameters: {
      type: "object", required: ["speed"], properties: { speed: { type: "number", minimum: 0, maximum: 10 } }
    }
  },
  { name: "reset", label: "Reset", kind: "command", parameters: { type: "object", properties: {} } }
];

// The row's buttons stand in for the interactive's confirmation, which opens once per request.
const confirmationIdOf = (changeId: string) => `${changeId}-c1`;

interface IPendingAction {
  id: number;
  request: Omit<IAiActionRequest, "hostRequestId">;
  changeId: string;
  canceled: boolean;
  outcome?: string;
  resolve: (result: AiActionResult) => void;
}

const parseJson = (text: string): JsonObject | undefined => {
  try {
    const value = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

export const AiPanel: React.FC<Props> = ({ initMessage }) => {
  const { entries, log } = useMessageLog();
  const [actionsJson, setActionsJson] = useState(JSON.stringify(sampleActions, null, 2));
  const [contextJson, setContextJson] = useState(JSON.stringify({ speed: 3 }, null, 2));
  const [answerContext, setAnswerContext] = useState(true);
  const [runState, setRunState] = useState<AiRunStateName>("idle");
  const [runId, setRunId] = useState("run-1");
  const [endReason, setEndReason] = useState("");
  const [turnText, setTurnText] = useState("Why did that happen?");
  const [targetId, setTargetId] = useState("help-button");
  const [replyTo, setReplyTo] = useState<AiReplySurface>("interactive");
  const [turnResult, setTurnResult] = useState<string>();
  const [reply, setReply] = useState<IAiReplyMessage>();
  const [actions, setActions] = useState<IPendingAction[]>([]);
  const [changesJson, setChangesJson] = useState(JSON.stringify([{ field: "speed", from: 3, to: 5 }]));
  const [refuseReason, setRefuseReason] = useState("running");
  const contextRef = useRef(contextJson);
  contextRef.current = contextJson;
  const answerContextRef = useRef(answerContext);
  answerContextRef.current = answerContext;
  const nextActionId = useRef(1);

  useEffect(() => {
    setAiContextHandler(() => {
      log("in", "getAiContext", "(request id not exposed to the handler)");
      if (!answerContextRef.current) {
        log("out", "(no answer)", "answering context requests is off");
        throw new Error("Not answering context requests");
      }
      const context = parseJson(contextRef.current);
      if (!context) {
        log("out", "(no answer)", "the context is not a JSON object");
        throw new Error("The context is not a JSON object");
      }
      log("out", "aiContext", { context });
      return context;
    });
    return () => setAiContextHandler();
  }, [log]);

  useEffect(() => {
    const handleReply = (message: IAiReplyMessage) => {
      log("in", "aiReply", message);
      setReply(message);
    };
    addAiReplyListener(handleReply);
    return () => removeAiReplyListener(handleReply);
  }, [log]);

  useEffect(() => {
    setAiActionHandler((request, cancellation: IAiActionCancellation) => {
      log("in", "aiAction", request);
      const id = nextActionId.current++;
      const changeId = `change-${id}`;
      return new Promise<AiActionResult>(resolve => {
        const settle = (result: AiActionResult) => {
          log("out", "aiActionResult", result);
          setActions(current => current.map(a => a.id === id ? { ...a, outcome: result.status } : a));
          resolve(result);
        };
        setActions(current => [...current, { id, request, changeId, canceled: false, resolve: settle }]);
        cancellation.onCancel(() => {
          log("in", "cancelAiAction", { canceled: request.name, note: "hostRequestId not exposed to the handler" });
          setActions(current => current.map(a => a.id === id ? { ...a, canceled: true } : a));
          settle({ status: "declined", changeId, confirmationId: confirmationIdOf(changeId) });
        });
      });
    });
    return () => setAiActionHandler();
  }, [log]);

  const handleSendActions = () => {
    try {
      const declarations = JSON.parse(actionsJson);
      setAiActions(declarations);
      log("out", "aiActions", { actions: declarations });
    } catch (e) {
      window.alert(`The actions are not valid JSON: ${e}`);
    }
  };

  const pushContext = (run?: IAiRunState) => {
    const context = parseJson(contextJson);
    if (!context) {
      window.alert("The context is not a JSON object");
      return;
    }
    setAiContext(context, run);
    log("out", "aiContext", run ? { context, run } : { context });
  };
  const handlePushContext = () => pushContext();
  const handlePushRun = () => {
    let run: IAiRunState;
    if (runState === "idle") {
      run = { state: "idle" };
    } else if (runState === "ended") {
      run = endReason === "completed" || endReason === "reset"
        ? { state: "ended", runId, endReason } : { state: "ended", runId };
    } else {
      run = { state: runState, runId };
    }
    pushContext(run);
  };

  const handleStartTurn = () => {
    const options = { text: turnText, targetId, replyTo };
    setTurnResult("waiting for aiTurnStarted...");
    setReply(undefined);
    log("out", "startAiTurn", options);
    startAiTurn(options).then(result => {
      log("in", "startAiTurn result", result);
      setTurnResult(JSON.stringify(result));
    });
  };

  const reportShown = (shown: boolean) => {
    if (reply) {
      reportAiReplyStatus(reply.turnId, shown);
      log("out", "aiReplyStatus", { turnId: reply.turnId, shown });
    }
  };
  const handleShown = () => reportShown(true);
  const handleNotShown = () => reportShown(false);

  const settleAction = (e: React.MouseEvent<HTMLButtonElement>) => {
    const id = Number(e.currentTarget.dataset.id);
    const kind = e.currentTarget.dataset.kind;
    const action = actions.find(a => a.id === id);
    if (!action) {
      return;
    }
    const ids = { changeId: action.changeId, confirmationId: confirmationIdOf(action.changeId) };
    if (kind === "applied") {
      let changes;
      try {
        changes = JSON.parse(changesJson);
      } catch {
        window.alert("The changes are not valid JSON");
        return;
      }
      action.resolve({ status: "applied", changes, ...ids });
    } else if (kind === "refused") {
      action.resolve({ status: "refused", reason: refuseReason, ...ids });
    } else if (kind === "failed") {
      action.resolve({ status: "failed", reason: "Failed in the testbed", ...ids });
    } else {
      action.resolve({ status: "declined", ...ids });
    }
  };

  const handleActionsJson = (e: React.ChangeEvent<HTMLTextAreaElement>) => setActionsJson(e.target.value);
  const handleContextJson = (e: React.ChangeEvent<HTMLTextAreaElement>) => setContextJson(e.target.value);
  const handleAnswerContext = (e: React.ChangeEvent<HTMLInputElement>) => setAnswerContext(e.target.checked);
  const handleRunState = (e: React.ChangeEvent<HTMLSelectElement>) => setRunState(e.target.value as AiRunStateName);
  const handleRunId = (e: React.ChangeEvent<HTMLInputElement>) => setRunId(e.target.value);
  const handleEndReason = (e: React.ChangeEvent<HTMLSelectElement>) => setEndReason(e.target.value);
  const handleTurnText = (e: React.ChangeEvent<HTMLInputElement>) => setTurnText(e.target.value);
  const handleTargetId = (e: React.ChangeEvent<HTMLInputElement>) => setTargetId(e.target.value);
  const handleReplyTo = (e: React.ChangeEvent<HTMLSelectElement>) => setReplyTo(e.target.value as AiReplySurface);
  const handleChangesJson = (e: React.ChangeEvent<HTMLInputElement>) => setChangesJson(e.target.value);
  const handleRefuseReason = (e: React.ChangeEvent<HTMLInputElement>) => setRefuseReason(e.target.value);

  const { aiConversation } = initMessage.hostFeatures;

  return (
    <fieldset>
      <legend>AI Conversation</legend>
      <div>Host support: {aiConversation ? `yes (version ${aiConversation.version})` : "no"}</div>

      <h4>Actions</h4>
      <textarea rows={6} cols={70} value={actionsJson} onChange={handleActionsJson} aria-label="Actions JSON" />
      <div><button onClick={handleSendActions}>Send actions</button></div>

      <h4>Context</h4>
      <textarea rows={3} cols={70} value={contextJson} onChange={handleContextJson} aria-label="Context JSON" />
      <div>
        <button onClick={handlePushContext}>Push</button>
        <label><input type="checkbox" checked={answerContext} onChange={handleAnswerContext} /> Answer context
          requests</label>
      </div>

      <h4>Run</h4>
      <div>
        <select value={runState} onChange={handleRunState} aria-label="Run state">
          <option value="idle">idle</option>
          <option value="running">running</option>
          <option value="paused">paused</option>
          <option value="ended">ended</option>
        </select>
        <input type="text" value={runId} onChange={handleRunId} disabled={runState === "idle"} placeholder="run id"
          aria-label="Run id" />
        <select value={endReason} onChange={handleEndReason} disabled={runState !== "ended"} aria-label="End reason">
          <option value="">no end reason</option>
          <option value="completed">completed</option>
          <option value="reset">reset</option>
        </select>
        <button onClick={handlePushRun}>Push run</button>
      </div>

      <h4>Turn</h4>
      <div>
        <label>Text: <input type="text" value={turnText} onChange={handleTurnText} /></label>
        <label>Target id: <input type="text" value={targetId} onChange={handleTargetId} /></label>
        <select value={replyTo} onChange={handleReplyTo} aria-label="Reply surface">
          <option value="interactive">reply to interactive</option>
          <option value="chat">reply in chat</option>
        </select>
        <button onClick={handleStartTurn} disabled={!targetId}>Start</button>
      </div>
      {turnResult && <div>Acknowledgment: {turnResult}</div>}
      {reply &&
        <div>
          Reply (turn {reply.turnId}):{" "}
          <span className="pre">{reply.text !== undefined ? <BoldText text={reply.text} />
            : reply.noReply ? "no reply" : `error: ${reply.error}`}</span>
          {reply.text !== undefined &&
            <span>
              <button onClick={handleShown}>Shown</button>
              <button onClick={handleNotShown}>Not shown</button>
            </span>
          }
        </div>
      }

      <h4>Action requests</h4>
      <div>
        <label>Changes: <input type="text" size={50} value={changesJson} onChange={handleChangesJson} /></label>
        <label>Refuse reason: <input type="text" value={refuseReason} onChange={handleRefuseReason} /></label>
      </div>
      {actions.map(a => {
        const disabled = a.canceled || !!a.outcome;
        return (
          <div key={a.id}>
            {a.request.name} {JSON.stringify(a.request.parameters)}
            {a.request.label && <span> &ldquo;{a.request.label}&rdquo;</span>}
            {a.canceled && " (canceled)"}{a.outcome && ` (${a.outcome})`}
            {["applied", "declined", "refused", "failed"].map(kind => (
              <button key={kind} data-id={a.id} data-kind={kind} disabled={disabled} onClick={settleAction}>
                {kind[0].toUpperCase() + kind.slice(1)}
              </button>
            ))}
          </div>
        );
      })}

      <MessageLog entries={entries} />
    </fieldset>
  );
};
