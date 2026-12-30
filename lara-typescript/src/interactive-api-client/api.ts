import {
  IInitInteractive,
  ISupportedFeaturesRequest,
  INavigationOptions,
  IAuthInfo,
  IGetFirebaseJwtResponse,
  ISupportedFeatures,
  IGetFirebaseJwtRequest,
  IGetAuthInfoRequest,
  IShowModal,
  ICloseModal,
  IGetInteractiveListOptions,
  IGetInteractiveListResponse,
  ISetLinkedInteractives,
  ISetDirtyStateRequest,
  IGetLibraryInteractiveListRequest,
  IGetInteractiveSnapshotRequest,
  IHintRequest,
  IJwtResponse,
  IGetInteractiveListRequest,
  ICustomMessageHandler,
  ICustomMessagesHandledMap,
  IGetInteractiveSnapshotOptions,
  IGetInteractiveSnapshotResponse,
  IAddLinkedInteractiveStateListenerOptions,
  ILinkedInteractiveStateResponse,
  IAddLinkedInteractiveStateListenerRequest,
  IRemoveLinkedInteractiveStateListenerRequest,
  IDecoratedContentEvent,
  ITextDecorationHandler,
  IAttachmentUrlRequest,
  IAttachmentUrlResponse,
  IWriteAttachmentRequest,
  WriteAttachmentParams,
  ReadAttachmentParams,
  GetAttachmentUrlParams,
  IGetReportItemAnswerHandler,
  IReportItemAnswer,
  OnUnloadFunction,
  IReportItemHandlerMetadata,
  ITextDecorationInfo,
  ICustomMessage,
  ICreateJobRequest,
  ICreateJobResponse,
  ICancelJobRequest,
  IJobInfo,
  IFocusEnterMessage,
  IFocusExitMessage,
  FocusExitMode,
  IUnlockQuestionsMessage,
  IGuidanceTarget,
  IGuidanceTargetsMessage,
  IShowGuidanceStepMessage,
  IEndGuidanceStepMessage,
  IGuidanceStepStatusMessage,
  JsonObject,
  IAiActionDeclaration,
  IAiActionsMessage,
  IAiRunState,
  IAiContextMessage,
  IGetAiContextMessage,
  IStartAiTurnRequest,
  IAiTurnStartedResponse,
  IAiReplyMessage,
  IAiReplyStatusMessage,
  IAiActionRequest,
  IAiActionResultMessage,
  ICancelAiActionMessage
} from "./types";
import { getClient } from "./client";
import { inIframe } from "./in-frame";
import { AiReplyListener, callEach } from "./ai-replies";
export { AiReplyListener } from "./ai-replies";
import { v4 as uuidv4 } from "uuid";
import { PubSubChannel } from "./pubsub";

export { PubSubChannel };

const THROW_NOT_IMPLEMENTED_YET = (method: string) => {
  throw new Error(`${method} is not yet implemented in the client!`);
};

export const getInitInteractiveMessage =
  <InteractiveState = {}, AuthoredState = {}, GlobalInteractiveState = {}>():
  Promise<IInitInteractive<InteractiveState, AuthoredState, GlobalInteractiveState> | null> => {
  const client = getClient();
  return new Promise<IInitInteractive<InteractiveState, AuthoredState, GlobalInteractiveState> | null>(resolve => {
    if (client.managedState.initMessage) {
      resolve(client.managedState.initMessage);
    } else {
      client.managedState.once("initInteractive", () => resolve(client.managedState.initMessage));
    }
  });
};

export const getMode = () => {
  return getInitInteractiveMessage().then(initInteractiveMessage => initInteractiveMessage?.mode);
};

export const getInteractiveState = <InteractiveState>(): InteractiveState | null => {
  return getClient().managedState.interactiveState;
};

let setInteractiveStateTimeoutId: number;
let delayedInteractiveStateUpdate: (() => void) | null = null;
export const setInteractiveStateTimeout = 2000; // ms
/**
 * Note that state will become frozen and should never be mutated.
 * Each time you update state, make sure that a new object is passed.
 *
 * Good:
 * ```
 * setInteractiveState(Object.assign({}, previousState, {someProperty: "a new value"}));
 * // or
 * setInteractiveState({...previousState, someProperty: "a new value"});
 * ```
 *
 * Bad:
 * ```
 * previousState.someProperty = "a new value";
 * setInteractiveState(previousState);
 * ```
 */
export const setInteractiveState = <InteractiveState>(newInteractiveState: InteractiveState | null) => {
  const client = getClient();
  client.managedState.interactiveState = newInteractiveState;
  window.clearTimeout(setInteractiveStateTimeoutId);
  delayedInteractiveStateUpdate = () => {
    client.post("interactiveState", newInteractiveState);
    client.managedState.interactiveStateDirty = false;
    delayedInteractiveStateUpdate = null;
  };
  setInteractiveStateTimeoutId = window.setTimeout(() => {
    // Note that delayedInteractiveStateUpdate might be equal to null if it was executed before using .flush()
    delayedInteractiveStateUpdate?.();
  }, setInteractiveStateTimeout);
};

/**
 * Useful in rare cases when it's not desirable to wait for the delayed state updates (at this point it only applies
 * to interactive state updates). Internally used by the showModal and closeModal functions, as opening modal
 * usually means reloading interactive. It's necessary to make sure that the state is up to date before it happens.
 */
export const flushStateUpdates = () => {
  // Note that if delayedInteractiveStateUpdate was set, it should set itself to null and setTimeout will ignore it.
  delayedInteractiveStateUpdate?.();
  window.clearTimeout(setInteractiveStateTimeoutId);
};

export const getAuthoredState = <AuthoredState>(): AuthoredState | null => {
  return getClient().managedState.authoredState;
};

/**
 * Note that state will become frozen and should never be mutated.
 * Each time you update state, make sure that a new object is passed.
 *
 * Good:
 * ```
 * setAuthoredState(Object.assign({}, previousState, {someProperty: "a new value"}));
 * // or
 * setAuthoredState({...previousState, someProperty: "a new value"});
 * ```
 *
 * Bad:
 * ```
 * previousState.someProperty = "a new value";
 * setAuthoredState(previousState);
 * ```
 */
export const setAuthoredState = <AuthoredState>(newAuthoredState: AuthoredState | null) => {
  const client = getClient();
  client.managedState.authoredState = newAuthoredState;
  client.post("authoredState", newAuthoredState);
};

export const getGlobalInteractiveState = <GlobalInteractiveState>(): GlobalInteractiveState | null => {
  return getClient().managedState.globalInteractiveState;
};

/**
 * Note that state will become frozen and should never be mutated.
 * Each time you update state, make sure that a new object is passed.
 *
 * Good:
 * ```
 * setGlobalInteractiveState(Object.assign({}, previousState, {someProperty: "a new value"}));
 * // or
 * setGlobalInteractiveState({...previousState, someProperty: "a new value"});
 * ```
 *
 * Bad:
 * ```
 * previousState.someProperty = "a new value";
 * setGlobalInteractiveState(previousState);
 * ```
 */
export const setGlobalInteractiveState = <GlobalInteractiveState>(newGlobalState: GlobalInteractiveState | null) => {
  const client = getClient();
  client.managedState.globalInteractiveState = newGlobalState;
  client.post("interactiveStateGlobal", newGlobalState);
};

export const addCustomMessageListener = (callback: ICustomMessageHandler, handles?: ICustomMessagesHandledMap) => {
  const client = getClient();
  if (handles) {
    client.customMessagesHandled = handles;
  }
  client.addListener("customMessage", callback);
};

export const removeCustomMessageListener = () => {
  return getClient().removeListener("customMessage");
};

export const addFocusEnterListener = (callback: (mode: IFocusEnterMessage["mode"]) => void) => {
  getClient().addListener("focusEnter", (msg: IFocusEnterMessage) => callback(msg.mode));
};

export const removeFocusEnterListener = () => {
  return getClient().removeListener("focusEnter");
};

export const sendFocusExit = (mode: FocusExitMode) => {
  const message: IFocusExitMessage = { mode };
  getClient().post("focusExit", message);
};

export const addDecorateContentListener = (callback: ITextDecorationHandler) => {
  getClient().addListener("decorateContent", (msg: ITextDecorationInfo) => {
    callback({
      words: msg.words,
      replace: msg.replace,
      wordClass: msg.wordClass,
      eventListeners: msg.listenerTypes.map((listener) => {
        return {
          type: listener.type,
          listener: (evt: Event) => {
            const wordElement = evt.srcElement as HTMLElement;
            if (!wordElement) {
              return;
            }
            const clickedWord = (wordElement.textContent || "").toLowerCase();
            postDecoratedContentEvent({type: listener.type,
                                       text: clickedWord,
                                       bounds: wordElement.getBoundingClientRect()});
          }
        };
      })
    });
  });
};

export const removeDecorateContentListener = () => {
  getClient().removeListener("decorateContent");
};

// tslint:disable-next-line:max-line-length
export const addGetReportItemAnswerListener = <InteractiveState, AuthoredState>(callback: IGetReportItemAnswerHandler<InteractiveState, AuthoredState>) => {
  getClient().addListener("getReportItemAnswer", callback);
};

export const removeGetReportItemAnswerListener = () => {
  getClient().removeListener("getReportItemAnswer");
};

export const notifyReportItemClientReady = (metadata?: IReportItemHandlerMetadata) => {
  getClient().post("reportItemClientReady", metadata);
};

export const setSupportedFeatures = (features: ISupportedFeatures) => {
  const request: ISupportedFeaturesRequest = {
    apiVersion: 1,
    features
  };
  getClient().setSupportedFeatures(request);
};

export const setHeight = (height: number | string) => {
  getClient().post("height", height);
};

export const postDecoratedContentEvent = (msg: IDecoratedContentEvent) => {
  getClient().post("decoratedContentEvent", msg);
};

/**
 * Providing empty string or null disables hint.
 */
export const setHint = (hint: string | null) => {
  const request: IHintRequest = { text: hint };
  getClient().post("hint", request);
};

export const setNavigation = (options: INavigationOptions) => {
  getClient().post("navigation", options);
};

/**
 * Tells the host that the questions this interactive gates can be unlocked. Declare
 * `questionGating: true` in `setSupportedFeatures`, then send this whenever the interactive's own
 * unlock condition holds: with `restored: true` at startup from saved state, and without it after
 * the triggering event. Repeats are harmless and unlocking is one-way for the page visit. Hosts that
 * do not set `hostFeatures.questionGating` ignore it.
 */
export const unlockQuestions = (options: IUnlockQuestionsMessage = {}) => {
  getClient().post("unlockQuestions", options);
};

export const getAuthInfo = (): Promise<IAuthInfo> => {
  return new Promise<IAuthInfo>((resolve, reject) => {
    const listener = (authInfo: IAuthInfo) => {
      resolve(authInfo);
    };
    const client = getClient();
    const requestId = client.getNextRequestId();
    const request: IGetAuthInfoRequest = {
      requestId
    };
    client.addListener("authInfo", listener, requestId);
    client.post("getAuthInfo", request);
  });
};

export const getFirebaseJwt = (firebaseApp: string): Promise<IJwtResponse> => {
  return new Promise<IJwtResponse>((resolve, reject) => {
    getInitInteractiveMessage().then(initMsg => {
      if (initMsg?.hostFeatures?.getFirebaseJwt?.version === "1.0.0") {
        const listener = (response: IGetFirebaseJwtResponse) => {
          if (response.response_type === "ERROR") {
            reject(response.message || "Error getting Firebase JWT");
          } else if (response.token) {
            try {
              const claimsJson = atob(response.token.split(".")[1]);
              resolve({token: response.token, claims: JSON.parse(claimsJson)});
            } catch (error) {
              reject("Unable to parse JWT Token");
            }
          } else {
            reject("Empty token");
          }
        };
        const client = getClient();
        const requestId = client.getNextRequestId();
        const request: IGetFirebaseJwtRequest = {
          requestId,
          firebase_app: firebaseApp
        };
        client.addListener("firebaseJWT", listener, requestId);
        client.post("getFirebaseJWT", request);
      } else {
        reject("getFirebaseJwt not supported by the host environment");
      }
    });
  });
};

export const log = (action: string, data?: object) => {
  getClient().post("log", {action, data});
};

// tslint:disable-next-line:max-line-length
export const addInteractiveStateListener = <InteractiveState>(listener: (interactiveState: InteractiveState) => void) => {
  getClient().managedState.on("interactiveStateUpdated", listener);
};

// tslint:disable-next-line:max-line-length
export const removeInteractiveStateListener = <InteractiveState>(listener: (interactiveState: InteractiveState) => void) => {
  getClient().managedState.off("interactiveStateUpdated", listener);
};

export const addAuthoredStateListener = <AuthoredState>(listener: (authoredState: AuthoredState) => void) => {
  getClient().managedState.on("authoredStateUpdated", listener);
};

export const removeAuthoredStateListener = <AuthoredState>(listener: (authoredState: AuthoredState) => void) => {
  getClient().managedState.off("authoredStateUpdated", listener);
};

// tslint:disable-next-line:max-line-length
export const addGlobalInteractiveStateListener = <GlobalInteractiveState>(listener: (globalInteractiveState: GlobalInteractiveState) => void) => {
  getClient().managedState.on("globalInteractiveStateUpdated", listener);
};

// tslint:disable-next-line:max-line-length
export const removeGlobalInteractiveStateListener = <GlobalInteractiveState>(listener: (globalInteractiveState: GlobalInteractiveState) => void) => {
  getClient().managedState.off("globalInteractiveStateUpdated", listener);
};

// Mapping between external listener and internal listener, so it's possible to remove linkedInteractiveState listeners.
const _linkedInteractiveStateListeners = new Map();
/**
 * The listener should be called immediately after it is added with any state of the linked
 * interactive that the host currently knows about. This first call might not happen
 * synchronously it could be slightly delayed. And then the listener should be called again
 * whenever the state of the linked interactive changes.
 */
export const addLinkedInteractiveStateListener = <LinkedInteractiveState>(
  listener: (linkedIntState: LinkedInteractiveState | undefined) => void,
  options: IAddLinkedInteractiveStateListenerOptions
) => {
  const client = getClient();
  const listenerId = uuidv4();
  const internalListener = (response: ILinkedInteractiveStateResponse<LinkedInteractiveState>) => {
    if (response.listenerId === listenerId) {
      listener(response.interactiveState);
    }
  };
  client.addListener("linkedInteractiveState", internalListener);
  // Initialize observing in the host environment.
  const request: IAddLinkedInteractiveStateListenerRequest = {
    ...options,
    listenerId
  };
  client.post("addLinkedInteractiveStateListener", request);
  // Save wrappedInternalListener so it's possible to remove it later.
  _linkedInteractiveStateListeners.set(listener, {
    listenerId: request.listenerId,
    internalListener
  });
};

export const removeLinkedInteractiveStateListener = <InteractiveState>(
  listener: (intState: InteractiveState | null) => void
) => {
  const client = getClient();
  if (_linkedInteractiveStateListeners.has(listener)) {
    const { internalListener, listenerId } = _linkedInteractiveStateListeners.get(listener);
    // Remove local message handler. Theoretically it's not necessary if host implementation is correct
    // (no more messages with this listenerId should be sent), but just to keep things cleaner.
    client.removeListener("linkedInteractiveState", undefined, internalListener);
    // Stop observing in the host environment.
    const request: IRemoveLinkedInteractiveStateListenerRequest = { listenerId };
    client.post("removeLinkedInteractiveStateListener", request);
    _linkedInteractiveStateListeners.delete(listener);
  }
};

/**
 * "lightbox" type is used for displaying images or generic iframes (e.g. help page, but NOT dynamic interactives).
 * "dialog" is used for showing dynamic interactives. It'll be initialized correctly by the host environment and
 * all the runtime features will be supported.
 */
export const showModal = (options: IShowModal) => {
  // Opening modal usually means reloading interactive. It's necessary to make sure that the state is up to date
  // before it happens.
  flushStateUpdates();
  getClient().post("showModal", options);
};

export const closeModal = (options: ICloseModal) => {
  // Opening modal usually means reloading interactive. It's necessary to make sure that the state is up to date
  // before it happens.
  flushStateUpdates();
  getClient().post("closeModal", options);
};

export const getInteractiveList = (options: IGetInteractiveListOptions) => {
  return new Promise<IGetInteractiveListResponse>((resolve, reject) => {
    return getMode()
      .then(mode => {
        if (mode === "authoring") {
          const client = getClient();
          const requestId = client.getNextRequestId();
          const request: IGetInteractiveListRequest = {
            requestId,
            ...options
          };
          client.addListener("interactiveList", resolve, requestId);
          client.post("getInteractiveList", request);
        } else {
          reject("getInteractiveList is only available in authoring mode");
        }
      });
  });
};

export const setLinkedInteractives = (options: ISetLinkedInteractives) => {
  getClient().post("setLinkedInteractives", options);
};

export const getInteractiveSnapshot = (options: IGetInteractiveSnapshotOptions) => {
  return new Promise<IGetInteractiveSnapshotResponse>((resolve, reject) => {
    const listener = (snapshotResponse: IGetInteractiveSnapshotResponse) => {
      resolve(snapshotResponse);
    };
    const client = getClient();
    const requestId = client.getNextRequestId();
    const request: IGetInteractiveSnapshotRequest = {
      requestId,
      ...options
    };
    client.addListener("interactiveSnapshot", listener, requestId);
    client.post("getInteractiveSnapshot", request);
  });
};

/**
 * @todo Implement this function.
 */
export const getLibraryInteractiveList = (options: IGetLibraryInteractiveListRequest) => {
  THROW_NOT_IMPLEMENTED_YET("getLibraryInteractiveList");
};

export const writeAttachment = (params: WriteAttachmentParams): Promise<Response> => {
  return new Promise<Response>((resolve, reject) => {
    const client = getClient();
    const { content, options = {}, ...others } = params;
    const { contentType = "text/plain" } = params;
    const request: IAttachmentUrlRequest = { ...others, operation: "write", requestId: client.getNextRequestId() };
    client.addListener("attachmentUrl", async (response: IAttachmentUrlResponse) => {
      if (response.url) {
        const headers: Record<string, string> = { ...(options.headers as Record<string, string>) };
        headers["Content-Type"] = contentType;
        options.headers = headers;
        try {
          // resolves with the fetch Response object, so clients can check status
          resolve(await fetch(response.url, { ...options, method: "PUT", body: content }));
        }
        catch (e) {
          reject(e);
        }
      }
      else {
        reject(new Error(response.error || "error writing attachment"));
      }
    }, request.requestId);
    client.post("getAttachmentUrl", request);
  });
};

export const readAttachment = (params: ReadAttachmentParams): Promise<Response> => {
  return new Promise<Response>((resolve, reject) => {
    // set up response listener
    const client = getClient();
    const request: IAttachmentUrlRequest = { ...params, operation: "read", requestId: client.getNextRequestId() };
    client.addListener("attachmentUrl", async (response: IAttachmentUrlResponse) => {
      if (response.url) {
        try {
          // resolves with the fetch Response object, so clients can check status
          // or convert to JSON or text or something else.
          resolve(await fetch(response.url));
        }
        catch (e) {
          reject(e);
        }
      }
      else {
        reject(new Error(response.error || "error reading attachment"));
      }
    }, request.requestId);
    client.post("getAttachmentUrl", request);
  });
};

export const getAttachmentUrl = (params: GetAttachmentUrlParams) => {
  return new Promise<string>((resolve, reject) => {
    // set up response listener
    const client = getClient();
    const requestId = client.getNextRequestId();
    const request: IAttachmentUrlRequest = { ...params, operation: "read", requestId };
    client.addListener("attachmentUrl", async (response: IAttachmentUrlResponse) => {
      if (response.url) {
        resolve(response.url);
      }
      else {
        reject(new Error(response.error || "error getting attachment url"));
      }
    }, request.requestId);
    client.post("getAttachmentUrl", request);
  });
};

export const sendReportItemAnswer = (request: Omit<IReportItemAnswer, "requestId">) => {
  getClient().post("reportItemAnswer", request);
};

export const setOnUnload = (onUnload?: OnUnloadFunction) => {
  getClient().setOnUnload(onUnload);
};

export const sendCustomMessage = (customMessage: ICustomMessage) => {
  getClient().post("customMessage", customMessage);
};

export const createPubSubChannel = (channelId: string, channelInfo?: any): PubSubChannel => {
  return getClient().createPubSubChannel(channelId, channelInfo);
};

export const setDirtyState = (isDirty: boolean) => {
  const request: ISetDirtyStateRequest = { isDirty };
  getClient().post("setDirtyState", request);
};

// Job API

export const createJob = (request: { task: string } & Record<string, any>): Promise<IJobInfo> => {
  return new Promise<IJobInfo>((resolve) => {
    const listener = (response: ICreateJobResponse) => {
      getClient().managedState.upsertJob(response.job);
      resolve(response.job);
    };
    const client = getClient();
    const requestId = client.getNextRequestId();
    const createJobRequest: ICreateJobRequest = {
      requestId,
      request
    };
    client.addListener("jobCreated", listener, requestId);
    client.post("createJob", createJobRequest);
  });
};

export const cancelJob = (jobId: string): void => {
  const cancelRequest: ICancelJobRequest = { jobId };
  getClient().post("cancelJob", cancelRequest);
};

export const getJobs = (): IJobInfo[] => {
  return getClient().managedState.jobs as IJobInfo[]; // ReadonlyArray<IJobInfo> -> mutable for API consumers
};

export const addJobUpdateListener = (listener: (job: IJobInfo) => void): void => {
  getClient().managedState.on("jobInfoReceived", listener);
};

export const removeJobUpdateListener = (listener: (job: IJobInfo) => void): void => {
  getClient().managedState.off("jobInfoReceived", listener);
};

// Guidance API

/**
 * Declares the interactive's guidance targets: the full list each time, replacing the last one. Send it after
 * initInteractive arrives and again whenever a target's visibility changes.
 */
export const setGuidanceTargets = (targets: IGuidanceTarget[]) => {
  const message: IGuidanceTargetsMessage = { targets };
  getClient().post("guidanceTargets", message);
};

export const addGuidanceStepListener = (listener: (step: IShowGuidanceStepMessage) => void) =>
  getClient().addListener("showGuidanceStep", listener);

export const removeGuidanceStepListener = (listener: (step: IShowGuidanceStepMessage) => void) =>
  getClient().removeListener("showGuidanceStep", undefined, listener);

export const addEndGuidanceStepListener = (listener: (message: IEndGuidanceStepMessage) => void) =>
  getClient().addListener("endGuidanceStep", listener);

export const removeEndGuidanceStepListener = (listener: (message: IEndGuidanceStepMessage) => void) =>
  getClient().removeListener("endGuidanceStep", undefined, listener);

/**
 * Reports a step's status: "shown" once it is drawn, then "completed" or "dismissed"; or "cannotShow" with a
 * reason instead of drawing it. "waiting" first, before "shown", says the step is accepted but will be drawn later.
 */
export const reportGuidanceStepStatus = (status: IGuidanceStepStatusMessage) => {
  getClient().post("guidanceStepStatus", status);
};

// AI API

// Any thrown value gives a message, even one String() cannot convert.
const errorMessage = (e: unknown, fallback: string) => {
  try {
    return e instanceof Error ? e.message : String(e);
  } catch {
    return fallback;
  }
};

export const setAiActions = (actions: IAiActionDeclaration[]) => {
  const message: IAiActionsMessage = { actions };
  getClient().post("aiActions", message);
};

/**
 * Pushes the interactive's context, replacing what the host last received. An interactive with simulation runs
 * passes its run state on each run change; the host keeps the last one it was given, so later pushes may leave it out.
 */
export const setAiContext = (context: JsonObject, run?: IAiRunState) => {
  const message: IAiContextMessage = run ? { context, run } : { context };
  getClient().post("aiContext", message);
};

export type AiContextHandler = () => JsonObject | Promise<JsonObject>;

let currentAiContextHandler: AiContextHandler | undefined;

/**
 * Answers the host's getAiContext requests with the handler's snapshot. Pass nothing to stop answering. A handler
 * that throws, or returns a context that cannot be posted, sends no answer, and the host's request times out.
 */
export const setAiContextHandler = (handler?: AiContextHandler) => {
  const client = getClient();
  client.removeListener("getAiContext");
  currentAiContextHandler = handler;
  if (handler) {
    client.addListener("getAiContext", async (request: IGetAiContextMessage) => {
      try {
        const context = await handler();
        // A call whose handler is no longer the registered one (removed, or replaced by another) does not answer.
        if (currentAiContextHandler !== handler) {
          return;
        }
        const response: IAiContextMessage = { context, hostRequestId: request.hostRequestId };
        client.post("aiContext", response);
      } catch {
        return;
      }
    });
  }
};

export type StartAiTurnOptions = Omit<IStartAiTurnRequest, "requestId">;
export type AiTurnStartedResult = Omit<IAiTurnStartedResponse, "requestId">;
export const defaultAiTurnTimeout = 10000; // ms; covers the host writing the turn, not the reply

/**
 * Starts a turn in the student's conversation. Always resolves, never rejects: with a turnId when the host
 * accepted the turn, otherwise with an error. "unavailable" comes back at once outside an iframe, outside runtime
 * mode, or when the host does not advertise hostFeatures.aiConversation, and after timeoutMs with no answer.
 */
export const startAiTurn = (options: StartAiTurnOptions, timeoutMs = defaultAiTurnTimeout) => {
  const unavailable: AiTurnStartedResult = { error: "unavailable" };
  if (!inIframe()) {
    return Promise.resolve(unavailable);
  }
  const client = getClient();
  return new Promise<AiTurnStartedResult>(resolve => {
    let settled = false;
    let requestId: number | undefined;
    const settle = (result: AiTurnStartedResult) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(result);
      }
    };
    const timer = setTimeout(() => {
      client.managedState.off("initInteractive", onInit);
      if (requestId !== undefined) {
        client.removeListener("aiTurnStarted", requestId);
      }
      settle(unavailable);
    }, timeoutMs);
    const onInit = () => {
      client.managedState.off("initInteractive", onInit);
      if (settled) {
        return;
      }
      const initMessage = client.managedState.initMessage;
      if (initMessage?.mode !== "runtime" || !initMessage.hostFeatures?.aiConversation) {
        settle(unavailable);
        return;
      }
      requestId = client.getNextRequestId();
      const id = requestId;
      try {
        const request: IStartAiTurnRequest = { ...options, requestId: id };
        client.addListener("aiTurnStarted", (response: AiTurnStartedResult) => {
          if (response.turnId && request.replyTo === "interactive") {
            client.aiReplies.expect(response.turnId);
            syncAiReplyReceiver();
          }
          settle(response);
        }, id);
        client.post("startAiTurn", request);
      } catch (e) {
        client.removeListener("aiTurnStarted", id);
        settle({ error: "failed", message: errorMessage(e, "The turn could not be sent.") });
      }
    };
    if (client.managedState.initMessage) {
      Promise.resolve().then(onInit);
    } else {
      client.managedState.on("initInteractive", onInit);
    }
  });
};

// The phone listener stays while anyone listens or a reply is still owed, so every owed reply is consumed.
const syncAiReplyReceiver = () => {
  const client = getClient();
  const router = client.aiReplies;
  const wanted = router.hasListeners || router.awaitingReplies;
  if (wanted && !router.receiving) {
    client.addListener("aiReply", receiveAiReply);
  } else if (!wanted && router.receiving) {
    client.removeListener("aiReply", undefined, receiveAiReply);
  }
  router.receiving = wanted;
};

const receiveAiReply = (reply: IAiReplyMessage) => {
  getClient().aiReplies.deliver(reply);
  syncAiReplyReceiver();
};

export const addAiReplyListener = (listener: AiReplyListener) => {
  getClient().aiReplies.add(listener);
  syncAiReplyReceiver();
};

export const removeAiReplyListener = (listener: AiReplyListener) => {
  getClient().aiReplies.remove(listener);
  syncAiReplyReceiver();
};

/** After an aiReply that carried text, tells the host whether the student was shown it. */
export const reportAiReplyStatus = (turnId: string, shown: boolean) => {
  const message: IAiReplyStatusMessage = { turnId, shown };
  getClient().post("aiReplyStatus", message);
};

export type AiActionResult = Omit<IAiActionResultMessage, "hostRequestId">;

/**
 * Tells an action handler the host withdrew the request: close any confirmation and do not apply the change. The
 * handler's result is still sent: applied if the change was already made, otherwise what happened, with the
 * confirmation's id when it had opened.
 */
export interface IAiActionCancellation {
  readonly canceled: boolean;
  onCancel: (listener: () => void) => void;
}

export type AiActionHandler = (
  request: Omit<IAiActionRequest, "hostRequestId">, cancellation: IAiActionCancellation
) => AiActionResult | Promise<AiActionResult>;

const createCancellation = () => {
  let canceled = false;
  const listeners: Array<() => void> = [];
  const cancellation: IAiActionCancellation = {
    get canceled() {
      return canceled;
    },
    onCancel: (listener: () => void) => {
      if (canceled) {
        listener();
      } else {
        listeners.push(listener);
      }
    }
  };
  const cancel = () => {
    if (!canceled) {
      canceled = true;
      callEach(listeners);
    }
  };
  return { cancellation, cancel };
};

/**
 * Answers the host's aiAction requests. The handler confirms with the student, applies the change, logs it and
 * returns what changed; a handler that throws answers "failed" with the error's message and no ids, so a handler
 * that has opened a confirmation catches its own errors and returns "failed" with its ids. A request the host
 * withdraws with cancelAiAction trips the handler's cancellation; its result is still sent, so the host learns
 * whether a change was made or a confirmation had opened. Pass nothing to stop.
 */
export const setAiActionHandler = (handler?: AiActionHandler) => {
  const client = getClient();
  client.removeListener("aiAction");
  client.removeListener("cancelAiAction");
  // Requests still being handled stay cancelable after their handler is replaced or removed.
  if (handler || client.aiActionCancels.size > 0) {
    client.addListener("cancelAiAction", ({ hostRequestId }: ICancelAiActionMessage) => {
      const cancel = client.aiActionCancels.get(hostRequestId);
      client.aiActionCancels.delete(hostRequestId);
      cancel?.();
    });
  }
  if (!handler) {
    return;
  }
  client.addListener("aiAction", async ({ hostRequestId, ...request }: IAiActionRequest) => {
    const { cancellation, cancel } = createCancellation();
    client.aiActionCancels.set(hostRequestId, cancel);
    let result: AiActionResult;
    try {
      result = await handler(request, cancellation);
    } catch (e) {
      result = { status: "failed", reason: errorMessage(e, "The action failed.") };
    }
    client.aiActionCancels.delete(hostRequestId);
    const response: IAiActionResultMessage = { ...result, hostRequestId };
    try {
      client.post("aiActionResult", response);
    } catch {
      // An applied change stays applied; only the description of what changed is lost.
      const ids = {
        ...(result.changeId !== undefined ? { changeId: result.changeId } : {}),
        ...(result.confirmationId !== undefined ? { confirmationId: result.confirmationId } : {})
      };
      const fallback: IAiActionResultMessage = result.status === "applied"
        ? { status: "applied", ...ids, hostRequestId }
        : { status: "failed", reason: "The action's result could not be sent.", ...ids, hostRequestId };
      try {
        client.post("aiActionResult", fallback);
      } catch {
        return;
      }
    }
  });
};
