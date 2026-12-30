import { IEventListeners } from "../plugin-api";

// Export some shared types.
export { IPortalClaims, IJwtClaims, IJwtResponse } from "../shared/types";

// Discussion about naming of these interfaces:
// https://github.com/concord-consortium/lara/pull/550#issuecomment-639021815

export interface IAttachmentInfo {
  contentType?: string;
}
export type AttachmentInfoMap = Record<string, IAttachmentInfo>;

export interface IInteractiveStateProps<InteractiveState = {}> {
  interactiveState: InteractiveState | null;
  hasLinkedInteractive?: boolean;
  linkedState?: object;
  allLinkedStates?: IInteractiveStateProps[];
  createdAt?: string;
  updatedAt?: string;
  interactiveStateUrl?: string;
  interactive: {
    id?: string;
    name?: string;
  };
  pageNumber?: number;
  pageName?: string;
  activityName?: string;
  externalReportUrl?: string;
  attachments?: AttachmentInfoMap;
}

export interface IHostFeatureSupport extends Record<string, unknown> {
  version: string;
}

export interface IHostModalSupport extends IHostFeatureSupport {
  dialog?: boolean;
  lightbox?: boolean;
  alert?: boolean;
}

export interface IHostFeatures extends Record<string, IHostFeatureSupport | string | undefined> {
  modal?: IHostModalSupport;
  getFirebaseJwt?: IHostFeatureSupport;
  // Set by hosts that honor the "unlockQuestions" message.
  questionGating?: IHostFeatureSupport;
  // Set by hosts that handle the AI messages (startAiTurn, aiContext, aiActions and the rest). It says the host
  // speaks them, not that a conversation is available: startAiTurn answers that per turn.
  aiConversation?: IHostFeatureSupport;
  // Set by hosts that handle the guidance messages (guidanceTargets, showGuidanceStep and the rest).
  guidance?: IHostFeatureSupport;
  domain?: string;
}

export interface IAccessibilitySettings {
  fontSize: string;
  fontSizeInPx: number;
  fontType: string;
  fontFamilyForType: string;
}

export interface IRuntimeInitInteractive<InteractiveState = {}, AuthoredState = {}, GlobalInteractiveState = {}>
       extends IInteractiveStateProps<InteractiveState> {
  version: 1;
  error: any;
  mode: "runtime";
  hostFeatures: IHostFeatures;
  authoredState: AuthoredState | null;
  globalInteractiveState: GlobalInteractiveState | null;
  interactiveStateUrl: string;
  runRemoteEndpoint?: string;
  collaboratorUrls: string[] | null;
  classInfoUrl: string;
  interactive: {
    id: string;
    name: string;
  };
  authInfo: {
    provider: string;
    loggedIn: boolean;
    email: string;
  };
  linkedInteractives: ILinkedInteractive[];
  themeInfo: IThemeInfo;
  attachments?: AttachmentInfoMap;
  accessibility: IAccessibilitySettings;
  mediaLibrary: IMediaLibrary;
  objectStorageConfig: IOpaqueObjectStorageConfig;
}

export interface IThemeInfo {
  colors: {
    colorA: string;
    colorB: string;
  };
}

export type InteractiveItemId = string;
export interface ILinkedInteractive {
  id: InteractiveItemId;
  label: string;
}

export interface IAuthoringInitInteractive<AuthoredState = {}> {
  version: 1;
  error: null;
  mode: "authoring";
  hostFeatures: IHostFeatures;
  authoredState: AuthoredState | null;
  themeInfo: IThemeInfo;
  interactiveItemId: string;
  linkedInteractives?: ILinkedInteractive[];
}

export interface IReportInitInteractive<InteractiveState = {}, AuthoredState = {}> {
  version: 1;
  mode: "report";
  view?: "standalone";
  hostFeatures: IHostFeatures;
  authoredState: AuthoredState;
  interactiveState: InteractiveState;
  themeInfo: IThemeInfo;
  attachments?: AttachmentInfoMap;
  linkedInteractives: ILinkedInteractive[];
  objectStorageConfig: IOpaqueObjectStorageConfig;
}

export interface IReportItemInitInteractive<InteractiveState = {}, AuthoredState = {}> {
  version: 1;
  mode: "reportItem";
  hostFeatures: IHostFeatures;
  interactiveItemId: string;
  view: "singleAnswer" | "multipleAnswer" | "hidden";
  users: Record<string, {hasAnswer: boolean}>;
  attachments?: AttachmentInfoMap;
  objectStorageConfig: IOpaqueObjectStorageConfig;
}

export type IInitInteractive<InteractiveState = {}, AuthoredState = {}, GlobalInteractiveState = {}> =
  IRuntimeInitInteractive<InteractiveState, AuthoredState, GlobalInteractiveState> |
  IAuthoringInitInteractive<AuthoredState> |
  IReportInitInteractive<InteractiveState, AuthoredState> |
  IReportItemInitInteractive<InteractiveState, AuthoredState>;

export type InitInteractiveMode = "runtime" | "authoring" | "report" | "reportItem";

// Custom Report Fields
//
// These interfaces are used by interactives to define their custom fields and provide values for them.

export interface ICustomReportFieldsAuthoredStateField {
  key: string;
  columnHeader: string;
}
export interface ICustomReportFieldsAuthoredState {
  customReportFields: {
    version: 1;
    fields: ICustomReportFieldsAuthoredStateField[]
  };
}

export interface ICustomReportFieldsInteractiveState {
  customReportFields: {
    version: 1;
    values: {[key: string]: any};
  };
}

/*

TODO:

Full window header buttons

*/

//
// client/lara request messages
//

// the iframesaver messages are 1 per line to reduce merge conflicts as new ones are added
export type IRuntimeClientMessage = "interactiveState" |
                                       "height" |
                                       "hint" |
                                       "getAttachmentUrl" |
                                       "getAuthInfo" |
                                       "supportedFeatures" |
                                       "navigation" |
                                       "getFirebaseJWT" |
                                       "authoredState" |
                                       "authoringCustomReportFields" |
                                       "runtimeCustomReportValues" |
                                       "showModal" |
                                       "closeModal" |
                                       "getLibraryInteractiveList" |
                                       "getInteractiveSnapshot" |
                                       "addLinkedInteractiveStateListener" |
                                       "removeLinkedInteractiveStateListener" |
                                       "decoratedContentEvent" |
                                       "setDirtyState" |
                                       // intentionally same name as server message to allow bi-directional messages
                                       "customMessage" |
                                       "createChannel" |
                                       "publish" |
                                       "subscribe" |
                                       "unsubscribe" |
                                       "createJob" |
                                       "cancelJob" |
                                       "focusExit" |
                                       "unlockQuestions" |
                                       "guidanceTargets" |
                                       "guidanceStepStatus" |
                                       "aiActions" |
                                       "aiContext" |
                                       "startAiTurn" |
                                       "aiReplyStatus" |
                                       "aiActionResult"
                                      ;

export type IRuntimeServerMessage = "attachmentUrl" |
                                       "authInfo" |
                                       "getInteractiveState" |
                                       "initInteractive" |
                                       "firebaseJWT" |
                                       "closedModal" |
                                       "customMessage" |
                                       "libraryInteractiveList" |
                                       "interactiveSnapshot" |
                                       "contextMembership" |
                                       "linkedInteractiveState" |
                                       "decorateContent" |
                                       "pubSubMessage" |
                                       "pubSubChannelInfo" |
                                       "jobCreated" |
                                       "jobInfo" |
                                       "focusEnter" |
                                       "showGuidanceStep" |
                                       "endGuidanceStep" |
                                       "getAiContext" |
                                       "aiTurnStarted" |
                                       "aiReply" |
                                       "aiAction" |
                                       "cancelAiAction"
                                       ;

export type IAuthoringClientMessage = "getInteractiveList" |
                                      "setLinkedInteractives" |
                                      "getFirebaseJWT"
                                      ;

export type IAuthoringServerMessage = "interactiveList" |
                                      "firebaseJWT"
                                      ;

export type IReportItemClientMessage = "reportItemAnswer" |
                                       "reportItemClientReady";

export type IReportItemServerMessage = "getReportItemAnswer";

export type GlobalIFrameSaverClientMessage = "interactiveStateGlobal";
export type GlobalIFrameSaverServerMessage = "loadInteractiveGlobal";

export type LoggerClientMessage = "log";

export type IframePhoneServerMessage = "hello";

export type DeprecatedRuntimeClientMessage = "setLearnerUrl";
export type DeprecatedRuntimeServerMessage = "getLearnerUrl" | "loadInteractive";

export type ClientMessage = DeprecatedRuntimeClientMessage |
                            IRuntimeClientMessage |
                            IAuthoringClientMessage |
                            GlobalIFrameSaverClientMessage |
                            LoggerClientMessage |
                            IReportItemClientMessage;

export type ServerMessage = IframePhoneServerMessage |
                            DeprecatedRuntimeServerMessage |
                            IRuntimeServerMessage |
                            IAuthoringServerMessage |
                            GlobalIFrameSaverServerMessage |
                            IReportItemServerMessage;

// server messages

export interface IContextMember {
  userId: string;
  firstName: string;
  lastName: string;
}
export interface IContextMembership {
  members: IContextMember[];
}

//
// client requests only (no responses from lara)
//

export type ICustomMessageOptions = Record<string, any>;
export type ICustomMessagesHandledMap = Record<string, boolean | ICustomMessageOptions>;

// Focus protocol (Phase C2 — AP-108 / LARA-215). Host->interactive focusEnter and
// interactive->host focusExit. Payloads are objects so they can gain fields without
// a breaking change. Capability is advertised via ISupportedFeatures.focusProtocol.
export type FocusEnterMode = "forward" | "reverse" | "restore";
export type FocusExitMode = "forward" | "reverse" | "escape";
export interface IFocusEnterMessage {
  mode: FocusEnterMode;
}
export interface IFocusExitMessage {
  mode: FocusExitMode;
}

export interface ISupportedFeatures {
  aspectRatio?: number;
  authoredState?: boolean;
  interactiveState?: boolean;
  customMessages?: {
    handles?: ICustomMessagesHandledMap;
    // TODO: extend later to allow for sending custom messages from interactive
  };
  // When true, the interactive speaks the focus protocol (focusEnter/focusExit).
  // Absent/false => non-cooperating (host falls back to sentinel landing hints).
  focusProtocol?: boolean;
  // When true, the interactive sends "unlockQuestions". Hosts lock questions only behind
  // interactives that declare it.
  questionGating?: boolean;
  // When true, the interactive draws guidance steps that point inside it and reports their status.
  guidance?: boolean;
  // When true, the interactive answers getAiContext and, for the actions it declared, aiAction.
  aiConversation?: boolean;
}

export interface ISupportedFeaturesRequest {
  apiVersion: 1;
  features: ISupportedFeatures;
}

export interface INavigationOptions {
  enableForwardNav?: boolean;
  message?: string;
}

// Sent by an interactive whose own condition for unlocking the questions it gates is met, both at
// startup from saved state and after the triggering event. The rule for unlocking belongs to the
// interactive, never to this payload.
export interface IUnlockQuestionsMessage {
  // True when the unlock comes from saved state at startup rather than from something the student
  // just did, so the host shows no "now unlocked" feedback.
  restored?: boolean;
}

export interface IHintRequest {
  text: string | null;
}

export interface IAuthoringCustomReportField {
  id: string;
  columnHeading: string;
}
export interface IAuthoringCustomReportFields {
  fields: IAuthoringCustomReportField[];
}

export interface IRuntimeCustomReportValues {
  values: {[key: string]: any};    // TODO: try to type the keys based on passed in type
}

//
// client requests with responses with id other than requestId
//

export interface IBaseShowModal {
  uuid?: string;
}

export type ModalType = "alert" | "lightbox" | "dialog";

export interface IShowAlert extends IBaseShowModal {
  type: "alert";
  style: "correct" | "incorrect" | "info" /* | "warning" | "error" */;
  title?: string;
  text?: string;
}

// Lightbox is used for displaying images or generic iframes (e.g. help page, but NOT dynamic interactives).
export interface IShowLightbox extends IBaseShowModal {
  type: "lightbox";
  url: string;
  title?: string;
  isImage?: boolean;
  size?: { width: number, height: number };
  allowUpscale?: boolean;
}

// Dialog is used for interactives. It'll be initialized correctly by the host environment.
export interface IShowDialog extends IBaseShowModal {
  type: "dialog";
  url: string;
  // Disables click-to-close backdrop and X icon in modal (depends on host environment).
  // Only interactive own UI itself can request modal closing by using `closeModal()` function.
  notCloseable?: boolean;
}

export type IShowModal = IShowAlert | IShowLightbox | IShowDialog;

export interface ICloseModal {
  // Necessary only when there are multiple modals. Otherwise it'll close the currently open modal.
  uuid?: string;
}

export interface IDecoratedContentEvent {
  type: string;
  text: string;
  bounds?: DOMRect;
}

interface ITextDecorationBaseInfo {
  words: string[];
  replace: string;
  wordClass: string;
}

export interface ITextDecorationInfo extends ITextDecorationBaseInfo {
  listenerTypes: Array<{type: string}>;
}

export interface ITextDecorationHandlerInfo extends ITextDecorationBaseInfo {
  eventListeners: IEventListeners;
}

export type ITextDecorationHandler = (message: ITextDecorationHandlerInfo) => void;

export interface ICustomMessage {
  type: string;
  content: Record<string, any>;
}
export type ICustomMessageHandler = (message: ICustomMessage) => void;

export interface ISetLinkedInteractives {
  linkedInteractives?: ILinkedInteractive[];
  linkedState?: InteractiveItemId;
}

export interface ISetDirtyStateRequest {
  isDirty: boolean;
}

//
// client requests with responses
//

interface IBaseRequestResponse {
  requestId: number;
}

export interface IAuthInfo {
  provider: string;
  loggedIn: boolean;
  email?: string;
}

export interface IAttachmentUrlRequest extends IBaseRequestResponse {
  name: string;
  operation: "read" | "write";
  interactiveId?: string;
  contentType?: string; // defaults to text/plain
  expiresIn?: number; // seconds
  platformUserId?: string;
}
export interface IWriteAttachmentRequest extends IAttachmentUrlRequest {
  content: any;
  options?: RequestInit;
}
export interface IAttachmentUrlResponse extends IBaseRequestResponse {
  url?: string;
  error?: string;
}

export type ReadAttachmentParams = Omit<IAttachmentUrlRequest, "requestId" | "operation" | "contentType" | "expiresIn">;
export type WriteAttachmentParams = Omit<IWriteAttachmentRequest, "requestId" | "operation">;
export type GetAttachmentUrlParams = Omit<IAttachmentUrlRequest, "requestId" | "operation">;

export interface IGetAuthInfoRequest extends IBaseRequestResponse {
  // no extra options, just the requestId
}
export interface IGetAuthInfoResponse extends IBaseRequestResponse, IAuthInfo {
  // no extra options, just the requestId and the auth info
}

export interface IGetFirebaseJwtRequest extends IBaseRequestResponse {
  firebase_app: string;
}

export interface IGetFirebaseJwtResponse extends IBaseRequestResponse {
  response_type?: "ERROR";
  message?: string;
  token?: string;
}

export interface IGetInteractiveListOptions {
  scope: "page"; // to allow for adding other scopes in the future
  supportsSnapshots?: boolean;
}
export interface IGetInteractiveListRequest extends IBaseRequestResponse, IGetInteractiveListOptions {
  // no extra options
}

export interface IInteractiveListResponseItem {
  id: InteractiveItemId;
  pageId: number;
  name: string;
  section: "header_block" | "assessment_block" | "interactive_box";
  url: string;
  thumbnailUrl: string | null;
  supportsSnapshots: boolean;
}
export interface IGetInteractiveListResponse extends IBaseRequestResponse {
  interactives: IInteractiveListResponseItem[];
}

export interface IGetLibraryInteractiveListOptions {
  // no extra options
}
export interface IGetLibraryInteractiveListRequest extends IBaseRequestResponse, IGetLibraryInteractiveListOptions {
  // no extra options
}

export interface ILibraryInteractiveListResponseItem {
  id: string;
  name: string;
  description: string;
  thumbnailUrl: string;
}
export interface IGetLibraryInteractiveListResponse extends IBaseRequestResponse {
  libraryInteractives: ILibraryInteractiveListResponseItem[];
}

export interface IGetInteractiveSnapshotOptions {
  interactiveItemId: InteractiveItemId;
}
export interface IGetInteractiveSnapshotRequest extends IBaseRequestResponse, IGetInteractiveSnapshotOptions {
  // no extra options
}

export interface IGetInteractiveSnapshotResponse extends IBaseRequestResponse {
  success: boolean;
  snapshotUrl?: string;
}

export interface IAddLinkedInteractiveStateListenerOptions {
  interactiveItemId: InteractiveItemId;
}

export interface IAddLinkedInteractiveStateListenerRequest extends IAddLinkedInteractiveStateListenerOptions {
  listenerId: string; // functions cannot be passed via postMessage, so additional ID is necessary
}

export interface IRemoveLinkedInteractiveStateListenerRequest {
  listenerId: string; // functions cannot be passed via postMessage, so additional ID is necessary
}

export interface ILinkedInteractiveStateResponse<LinkedInteractiveState> {
  listenerId: string;
  interactiveState: LinkedInteractiveState | undefined;
}

export type ReportItemsType = "fullAnswer" | "compactAnswer";

export interface IGetReportItemAnswer<InteractiveState = {}, AuthoredState = {}> extends IBaseRequestResponse {
  version: "2.1.0";
  platformUserId: string;
  interactiveState: InteractiveState;
  authoredState: AuthoredState;
  itemsType: ReportItemsType;
}

export interface IReportItemAnswerItemAttachment {
  type: "attachment";
  name: string;
  label?: string;
}
export interface IReportItemAnswerItemAnswerText {
  type: "answerText";
}
export interface IReportItemAnswerItemHtml {
  type: "html";
  html: string;
}
export interface IReportItemAnswerItemLinks {
  type: "links";
  hideViewInline?: boolean;
  hideViewInNewTab?: boolean;
}
export interface IReportItemAnswerItemScore {
  type: "score";
  score: number;
  maxScore: number;
}

export type IReportItemAnswerItem =
  IReportItemAnswerItemAttachment |
  IReportItemAnswerItemAnswerText |
  IReportItemAnswerItemHtml |
  IReportItemAnswerItemLinks |
  IReportItemAnswerItemScore;

export interface IReportItemAnswer extends IBaseRequestResponse {
  version: "2.1.0";
  platformUserId: string;
  items: IReportItemAnswerItem[];
  /**
   * When not provided, host should assume that itemsType is equal to "fullAnswer" (to maintain backward compatibility
   * with version 2.0.0).
   */
  itemsType?: ReportItemsType;
}

export type IGetReportItemAnswerHandler<InteractiveState = {}, AuthoredState = {}> =
  (message: IGetReportItemAnswer<InteractiveState, AuthoredState>) => void;

export interface IReportItemHandlerMetadata {
  /**
   * When compactAnswerReportItems is present and equal to true, report will try to get report items related to compact
   * answer (small icons visible in the dashboard grid view). An example of compact answer report item is "score"
   * used by ScoreBOT question.
   */
  compactAnswerReportItemsAvailable?: boolean;
}

/**
 * Interface that can be used by interactives to export and consume datasets. For example:
 * - Vortex interactive is exporting its dataset in the interactive state
 * - Graph interactive (part of the question-interactives) can observe Vortex interactive state
 *   (via linked interactive state observing API) and render dataset columns as bar graphs.
 */
export interface IDataset {
  type: "dataset";
  version: 1;
  properties: string[];
  rows: Array<Array<(number | string | null)>>;
  // Row indices will be used when xAxisProp is undefined.
  xAxisProp?: string;
}

/**
 * Dataset should be saved as a part of the interactive state. Example:
 * Vortex interactive state implements this interface, graph interactive uses it to make assumptions about Vortex
 * interactive state.
 */
export interface IInteractiveStateWithDataset {
  dataset?: IDataset | null;
}

export interface IGetInteractiveState {
  unloading?: boolean;  // set to true to tell the interactive it is getting the final state
}
export type OnUnloadFunction<InteractiveState = {}> = (options: IGetInteractiveState) => Promise<InteractiveState>;

/**
 * Type of the exported media library items found in the activity or sequence.  Initially this will just
 * be "image" but could be extended in the future to "video" or "audio".  The exact mime type would be
 * preferable but that is not always detectable from the exported media library urls.
 */
export type IMediaLibraryItemType = "image";

/**
 * Interface for the exported media library items found in the activity or sequence.
 */
export interface IMediaLibraryItem {
  url: string;
  type: IMediaLibraryItemType;
  caption?: string;
}

/**
 * Interface for the media library.
 */
export interface IMediaLibrary {
  enabled: boolean;
  items: IMediaLibraryItem[];
}

/**
 * Configuration for object store - this is "opaque" as it is not intended to be inspected or modified by the consumer
 * but instead passed through to the object store implementation defined in @concord-consortium/object-storage.
 *
 * The QI demo system returns a demo configuration which is uses to store objects in memory only for the duration of
 * the session.
 *
 * AP returns a configuration which allows storage and retrieval of objects via Firebase.
 * The @concord-consortium/object-storage package implements both the in-memory and Firebase backends.
 */

export type IOpaqueObjectStorageConfig = Record<string, unknown>;

// Pub/Sub types

export interface IPubSubCreateChannel {
  channelId: string;
  channelInfo: any;
  timestamp: number;
}

export interface IPubSubPublish {
  channelId: string;
  message: any;
  timestamp: number;
}

export interface IPubSubSubscribe {
  channelId: string;
  subscriptionId: string;
}

export interface IPubSubUnsubscribe {
  channelId: string;
  subscriptionId: string;
}

export interface IPubSubMessage {
  channelId: string;
  message: any;
  publisherId: string;
  timestamp: number;
}

export interface IPubSubChannelInfo {
  channelId: string;
  channelInfo: any;
  timestamp: number;
}

export type PubSubMessageHandler = (message: any, publisherId: string) => void;
export type PubSubChannelInfoHandler = (channelInfo: any) => void;

// Job types

export interface IJobInfo {
  version: 1;
  id: string;
  status: "queued" | "running" | "success" | "failure" | "cancelled";
  request: { task: string } & Record<string, any>;
  result?: { message: string; processingMessage?: string } & Record<string, any>;
  createdAt: number;
  updatedAt?: number;
  startedAt?: number;
  completedAt?: number;
}

export interface ICreateJobRequest extends IBaseRequestResponse {
  request: { task: string } & Record<string, any>;
}

export interface ICreateJobResponse extends IBaseRequestResponse {
  job: IJobInfo;
}

export interface ICancelJobRequest {
  jobId: string;
}

export interface IJobInfoMessage {
  job: IJobInfo;
}

export interface IJobExecutor {
  createJob(request: { task: string } & Record<string, any>, context?: Record<string, any>): Promise<IJobInfo>;
  cancelJob(jobId: string): Promise<void>;
  getJobs(context?: Record<string, any>): Promise<IJobInfo[]>;
  onJobUpdate(callback: (job: IJobInfo) => void): void;
}

/*
 * Host-to-interactive requests in the guidance and AI APIs carry their correlation id as hostRequestId (or stepId)
 * inside the payload, never as a top-level requestId: the client drops a host message with a top-level requestId
 * that none of its own requests is waiting for.
 */

// Guidance API

export interface IGuidanceTarget {
  // Unique within the interactive; stable while the control exists (and across reloads for fixed UI).
  id: string;
  // The control's on-screen name.
  label: string;
  // Visible to the student right now.
  visible: boolean;
}

export interface IGuidanceTargetsMessage {
  targets: IGuidanceTarget[];
}

export interface IGuidanceTourPosition {
  tourId: string;
  // 0-based position of this step in the tour.
  index: number;
  // Number of steps in the tour.
  count: number;
}

export interface IShowGuidanceStepMessage {
  // Host-generated, unique per host page; the correlation id.
  stepId: string;
  // An id from the interactive's guidanceTargets.
  targetId: string;
  // Plain text in which **bold** is the only markup; line breaks are \n.
  title?: string;
  // Plain text in which **bold** is the only markup; line breaks are \n.
  text: string;
  // Absent for a single highlight.
  tour?: IGuidanceTourPosition;
  // "button": complete when the student presses the step's Next/Done control.
  // "targetAction": complete when the student acts on the target (the interactive defines what counts).
  advance: "button" | "targetAction";
}

// waiting: accepted, but drawn later; the host stops the step's timeout. Not final, like shown.
export type GuidanceStepStatus = "waiting" | "shown" | "completed" | "dismissed" | "cannotShow";

export interface IGuidanceStepStatusMessage {
  stepId: string;
  status: GuidanceStepStatus;
  // For cannotShow: "unknownTarget", "notVisible", "locked", "busy", "readOnly" or interactive-specific text.
  // For dismissed: set only when the interactive closed the step itself, e.g. "replaced".
  reason?: string;
}

export interface IEndGuidanceStepMessage {
  stepId: string;
}

// AI API

// JSON-serializable values only; `any` so interface-typed values are accepted.
export type JsonObject = Record<string, any>;

export type AiActionKind = "setting" | "command";

export interface IAiActionDeclaration {
  // Unique within the interactive, e.g. "setWind".
  name: string;
  // Short human-readable name.
  label: string;
  // What it does and its limits, for the tutor.
  description?: string;
  // A JSON Schema ({ type: "object", properties, required }) for the parameters object.
  parameters: JsonObject;
  // "setting" changes one of the interactive's settings; "command" does anything else, such as starting a run.
  kind?: AiActionKind;
}

export interface IAiActionsMessage {
  actions: IAiActionDeclaration[];
}

export type AiRunStateName = "idle" | "running" | "paused" | "ended";

// A runId exists only while there is a run.
export type IAiRunState =
  | { state: "idle" }
  | { state: "running" | "paused"; runId: string }
  | { state: "ended"; runId: string; endReason?: "completed" | "reset" };

export interface IAiContextMessage {
  // The interactive's state summary; replaces the previous context.
  context: JsonObject;
  // For interactives with simulation runs; the host's only source of run state.
  run?: IAiRunState;
  // Set only when answering getAiContext.
  hostRequestId?: string;
}

export interface IGetAiContextMessage {
  hostRequestId: string;
}

export type AiReplySurface = "interactive" | "chat";

export interface IStartAiTurnRequest extends IBaseRequestResponse {
  // Absent or empty: a turn with no learner text.
  text?: string;
  // The control the turn came from; need not be a declared guidance target.
  targetId: string;
  replyTo: AiReplySurface;
  // Context for this turn; also replaces the pushed context.
  context?: JsonObject;
}

// unavailable: no conversation is offered here (chat off, unsupported activity, no host handler, not in an iframe,
//              host lacks hostFeatures.aiConversation, or the client helper timed out); fall back.
// refused:     a conversation exists but this turn is not accepted (for example while the host's chat panel shows a
//              failed turn awaiting recovery); fall back.
// failed:      the host hit an error starting the turn, or cannot take it.
export type AiTurnError = "unavailable" | "refused" | "failed";

export interface IAiTurnStartedResponse extends IBaseRequestResponse {
  // Set when accepted.
  turnId?: string;
  // Set when not accepted.
  error?: AiTurnError;
  // Optional detail for logs, not for students.
  message?: string;
}

export type AiReplyError = "failed" | "timeout";

export interface IAiReplyMessage {
  turnId: string;
  // Plain text in which **bold** is the only markup; set unless noReply or error.
  text?: string;
  // The tutor stayed silent; nothing to show.
  noReply?: true;
  error?: AiReplyError;
}

export interface IAiReplyStatusMessage {
  turnId: string;
  // Whether the reply was shown to the student.
  shown: boolean;
}

export interface IAiActionRequest {
  hostRequestId: string;
  // A declared action.
  name: string;
  // Tutor-supplied; the interactive validates and narrows them.
  parameters: Record<string, unknown>;
  // The turn that produced the request, when there is one.
  turnId?: string;
  // The tutor's question for the interactive's confirmation, when the tutor wrote one.
  label?: string;
}

export interface IAiActionChange {
  // Interactive-defined, e.g. "windSpeed" or "zones[1].vegetation".
  field: string;
  from?: unknown;
  to?: unknown;
}

export type AiActionStatus = "applied" | "declined" | "refused" | "failed";

export interface IAiActionResultMessage {
  hostRequestId: string;
  status: AiActionStatus;
  // For applied: what changed. Otherwise, when the interactive reached its confirmation: the changes it showed (or
  // would have shown).
  changes?: IAiActionChange[];
  // For refused or failed: why, for the tutor.
  reason?: string;
  // The interactive's id for this attempt.
  changeId?: string;
  // The confirmation the student last saw for this request; absent when no confirmation opened.
  confirmationId?: string;
}

export interface ICancelAiActionMessage {
  // The aiAction being withdrawn.
  hostRequestId: string;
}
