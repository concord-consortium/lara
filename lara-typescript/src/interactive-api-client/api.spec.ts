import { mockIFramePhone, MockPhone } from "../interactive-api-lara-host/mock-iframe-phone";
import * as iframePhone from "iframe-phone";
import * as api from "./api";
import { getClient } from "./client";
import {
  IGetFirebaseJwtResponse,
  IShowAlert,
  IShowDialog,
  IShowLightbox,
  ICloseModal,
  IGetInteractiveListOptions,
  IGetInteractiveSnapshotOptions,
  ILinkedInteractiveStateResponse,
  ITextDecorationInfo,
  IWriteAttachmentRequest,
  IAttachmentUrlResponse
} from "./types";

const inIframe = jest.fn(() => true);
jest.mock("./in-frame", () => ({
  inIframe: () => inIframe()
}));

jest.mock("iframe-phone", () => {
  return mockIFramePhone();
});

const mockedPhone = iframePhone.getIFrameEndpoint() as unknown as MockPhone;

describe("api", () => {
  beforeEach(() => {
    mockedPhone.reset();
    // Initialize client after resetting mock iframe phone.
    getClient();
  });

  it("supports getInitInteractiveMessage", async () => {
    setTimeout(() => {
      mockedPhone.fakeServerMessage({
        type: "initInteractive",
        content: { mode: "runtime", interactiveState: {foo: "bar"}}
      });
    }, 10);
    expect(await api.getInitInteractiveMessage()).toEqual({
      mode: "runtime",
      interactiveState: {foo: "bar"}
    });
    // interactive state shouldn't be dirty after initial load.
    expect(getClient().managedState.interactiveStateDirty).toEqual(false);
  });

  it("supports setInteractiveState and getInteractiveState", (done) => {
    api.setInteractiveState({foo: true});
    expect(api.getInteractiveState()).toEqual({foo: true});
    expect(getClient().managedState.interactiveStateDirty).toEqual(true);
    setTimeout(() => {
      expect(mockedPhone.messages).toEqual([{type: "interactiveState", content: {foo: true}}]);
      expect(getClient().managedState.interactiveStateDirty).toEqual(false);
      done();
    }, api.setInteractiveStateTimeout + 1);
  });

  it("supports setAuthoredState and getAuthoredState", () => {
    api.setAuthoredState({bar: true});
    expect(mockedPhone.messages).toEqual([{type: "authoredState", content: {bar: true}}]);
    expect(api.getAuthoredState()).toEqual({bar: true});
  });

  it("supports setGlobalInteractiveState", () => {
    api.setGlobalInteractiveState({baz: true});
    expect(mockedPhone.messages).toEqual([{type: "interactiveStateGlobal", content: {baz: true}}]);
    expect(api.getGlobalInteractiveState()).toEqual({baz: true});
  });

  it("supports setHeight", () => {
    api.setHeight(123);
    expect(mockedPhone.messages).toEqual([{type: "height", content: 123}]);
  });

  it("supports setHint", () => {
    api.setHint("test hint");
    expect(mockedPhone.messages).toEqual([{type: "hint", content: {text: "test hint"}}]);
  });

  it("supports log", () => {
    api.log("test action", {param1: 1});
    expect(mockedPhone.messages).toEqual([{type: "log", content: {action: "test action", data: {param1: 1}}}]);
  });

  it("can add/remove custom message listener and pass supported messages to setSupportedFeatures", () => {
    const listener = jest.fn();
    api.addCustomMessageListener(listener, { handles: { foo: true } });
    api.setSupportedFeatures({ apiVersion: 1, features: {} } as any);
    expect(api.removeCustomMessageListener()).toBe(true);
  });

  it("supports content decoration", () => {
    const callback = jest.fn();
    api.addDecorateContentListener(callback);
    const content: ITextDecorationInfo = {
      listenerTypes: [{ type: "type" }],
      words: [],
      replace: "",
      wordClass: "word"
    };
    mockedPhone.fakeServerMessage({type: "decorateContent", content});
    api.postDecoratedContentEvent({ type: "type", text: "text" });
    expect(callback).toHaveBeenCalledTimes(1);
    api.removeDecorateContentListener();
    api.postDecoratedContentEvent({ type: "type", text: "text" });
    // verify that listener wasn't called again after removal
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("supports setSupportedFeatures", () => {
    api.setSupportedFeatures({ interactiveState: true, authoredState: true, aspectRatio: 1 });
    expect(mockedPhone.messages).toEqual([{
      type: "supportedFeatures", content: {
        apiVersion: 1,
        features: { interactiveState: true, authoredState: true, aspectRatio: 1 }
      }
    }]);
  });

  it("supports setNavigation", () => {
    api.setNavigation({ enableForwardNav: true, message: "foo" });
    expect(mockedPhone.messages).toEqual([{
      type: "navigation",
      content: {
        enableForwardNav: true,
        message: "foo"
      }
    }]);
  });

  it("supports unlockQuestions", () => {
    api.unlockQuestions();
    api.unlockQuestions({ restored: true });
    expect(mockedPhone.messages).toEqual([
      { type: "unlockQuestions", content: {} },
      { type: "unlockQuestions", content: { restored: true } }
    ]);
  });

  it("supports getAuthInfo called multiple times", async () => {
    const requestContent = [
      {},
      {},
      {}
    ];
    await testRequestResponse({
      method: api.getAuthInfo,
      requestType: "getAuthInfo",
      requestContent,
      responseType: "authInfo",
      responseContent: [
        {user: "foo"},
        {user: "bar"},
        {user: "baz"}
      ],
      resolvesTo: [
        {user: "foo"},
        {user: "bar"},
        {user: "baz"}
      ]
    });
  });

  describe("getFirebaseJwt", () => {
    it("supports multiple calls", async () => {
      const requestContent: string[] = [
        "foo",
        "bar",
        "baz"
      ];

      // 1 assertion for each requestContent, plus 1 additional assertion
      expect.assertions(requestContent.length + 1);

      mockedPhone.fakeServerMessage({
        type: "initInteractive",
        content: {
          hostFeatures: {
            getFirebaseJwt: {version: "1.0.0"}
          }
        }
      });
      await testRequestResponse({
        method: api.getFirebaseJwt,
        requestType: "getFirebaseJwt",
        requestContent,
        responseType: "firebaseJWT",
        responseContent: [
          // Tokens generated using: https://jwt.io/
          {token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjbGFpbXMiOnsicGxhdGZvcm1fdXNlcl9pZCI6MX19.uA1QBaqlcsWv7cGIEn9WvhBT1PZW7l1VD28dz9mu-U8"},
          {token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjbGFpbXMiOnsicGxhdGZvcm1fdXNlcl9pZCI6Mn19.--dC7AzrLHCGENkoGbwtJvst0OEG2IDZmDZSMZG-6D0"},
          {token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjbGFpbXMiOnsicGxhdGZvcm1fdXNlcl9pZCI6M319.yxGmCe0ZDavxl1NFrVw9-WDhbDFZ6J5hKdhXDeUPkAQ"}
        ],
        resolvesTo: [
          {claims: { claims: { platform_user_id: 1 } }, token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjbGFpbXMiOnsicGxhdGZvcm1fdXNlcl9pZCI6MX19.uA1QBaqlcsWv7cGIEn9WvhBT1PZW7l1VD28dz9mu-U8"},
          {claims: { claims: { platform_user_id: 2 } }, token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjbGFpbXMiOnsicGxhdGZvcm1fdXNlcl9pZCI6Mn19.--dC7AzrLHCGENkoGbwtJvst0OEG2IDZmDZSMZG-6D0"},
          {claims: { claims: { platform_user_id: 3 } }, token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjbGFpbXMiOnsicGxhdGZvcm1fdXNlcl9pZCI6M319.yxGmCe0ZDavxl1NFrVw9-WDhbDFZ6J5hKdhXDeUPkAQ"},
        ]
      });
    });

    it("fails when hostFeatures.getFirebaseJwt is not present", async () => {
      expect.assertions(1);
      mockedPhone.fakeServerMessage({
        type: "initInteractive",
        content: {
        }
      });
      await expect(api.getFirebaseJwt("foo")).rejects.toEqual("getFirebaseJwt not supported by the host environment");
    });

    it("handles errors from getFirebaseJwt", () => {
      const promise = api.getFirebaseJwt("foo");
      const content: IGetFirebaseJwtResponse = {
        requestId: 1,
        response_type: "ERROR",
        message: "it's broke!"
      };
      mockedPhone.fakeServerMessage({type: "firebaseJWT", content});
      expect(promise).rejects.toEqual("it's broke!");
    });

    it("handles incorrect JWTs", () => {
      const promise = api.getFirebaseJwt("foo");
      const content: IGetFirebaseJwtResponse = {
        requestId: 1,
        token: "invalid JWT"
      };
      mockedPhone.fakeServerMessage({type: "firebaseJWT", content});
      expect(promise).rejects.toEqual("Unable to parse JWT Token");
    });
  });

  it("supports interactive state observing", () => {
    const listener = jest.fn();
    api.addInteractiveStateListener(listener);
    getClient().managedState.interactiveState = {foo: 123};
    expect(listener).toHaveBeenCalledWith({foo: 123});
    expect(listener).toHaveBeenCalledTimes(1);

    api.removeInteractiveStateListener(listener);
    getClient().managedState.interactiveState = {bar: 123};
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("supports authored state observing", () => {
    const listener = jest.fn();
    api.addAuthoredStateListener(listener);
    getClient().managedState.authoredState = {foo: 123};
    expect(listener).toHaveBeenCalledWith({foo: 123});
    expect(listener).toHaveBeenCalledTimes(1);

    api.removeAuthoredStateListener(listener);
    getClient().managedState.authoredState = {bar: 123};
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("supports global interactive state observing", () => {
    const listener = jest.fn();
    api.addGlobalInteractiveStateListener(listener);
    getClient().managedState.globalInteractiveState = {foo: 123};
    expect(listener).toHaveBeenCalledWith({foo: 123});
    expect(listener).toHaveBeenCalledTimes(1);

    api.removeGlobalInteractiveStateListener(listener);
    getClient().managedState.globalInteractiveState = {bar: 123};
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("supports linked interactive state observing", () => {
    const listener = jest.fn();
    const options = { interactiveItemId: "interactive_123" };
    api.addLinkedInteractiveStateListener(listener, options);
    expect(mockedPhone.messages[0].type).toEqual("addLinkedInteractiveStateListener");
    expect(mockedPhone.messages[0].content.interactiveItemId).toEqual("interactive_123");
    const listenerId = mockedPhone.messages[0].content.listenerId;
    expect(listenerId).toBeDefined();

    const correctResponse: ILinkedInteractiveStateResponse<any> = {
      listenerId,
      interactiveState: {foo: 123}
    };
    mockedPhone.fakeServerMessage({
      type: "linkedInteractiveState",
      content: correctResponse
    });
    expect(listener).toHaveBeenCalledWith({foo: 123});
    expect(listener).toHaveBeenCalledTimes(1);

    const incorrectResponse: ILinkedInteractiveStateResponse<any> = {
      listenerId: "foo_bar", // wrong listenerId
      interactiveState: {foo: 123}
    };
    mockedPhone.fakeServerMessage({
      type: "linkedInteractiveState",
      content: incorrectResponse
    });
    // Listener should NOT be called.
    expect(listener).toHaveBeenCalledTimes(1);

    api.removeLinkedInteractiveStateListener(listener);
    expect(mockedPhone.messages[1]).toEqual({ type: "removeLinkedInteractiveStateListener", content: { listenerId } });

    mockedPhone.fakeServerMessage({
      type: "linkedInteractiveState",
      content: correctResponse
    });
    // Listener should NOT be called after it's been removed.
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("should implement showModal [alert]", () => {
    const options: IShowAlert = {
      uuid: "foo",
      type: "alert",
      style: "correct",
      title: "Custom Title",
      text: "Custom message"
    };
    api.showModal(options);
    expect(mockedPhone.messages).toEqual([{ type: "showModal", content: options }]);
  });

  it("should implement showModal [lightbox]", () => {
    const options: IShowLightbox = {
      uuid: "foo",
      type: "lightbox",
      url: "https://concord.org"
    };
    api.showModal(options);
    expect(mockedPhone.messages).toEqual([{ type: "showModal", content: options }]);
  });

  it("should implement getInteractiveList", async () => {
    const requestContent = [
      {scope: "page", supportsSnapshots: true}
    ];
    mockedPhone.fakeServerMessage({
      type: "initInteractive",
      content: { mode: "authoring" },
    });
    await testRequestResponse({
      method: api.getInteractiveList,
      requestType: "getInteractiveList",
      requestContent,
      responseType: "interactiveList",
      responseContent: [
        {interactives: ["abc"]}
      ],
      resolvesTo: [
        {interactives: ["abc"]}
      ]
    });
  });

  it("should reject on getInteractiveList outside of authoring", async () => {
    const request: IGetInteractiveListOptions = {scope: "page", supportsSnapshots: true};
    mockedPhone.fakeServerMessage({
      type: "initInteractive",
      content: { mode: "runtime" }
    });
    expect(api.getInteractiveList(request)).rejects.toBeDefined();
  });

  it("should implement setLinkedInteractives", () => {
    api.setLinkedInteractives({
      linkedInteractives: [
        {id: "interactive_1", label: "one"},
        {id: "interactive_2", label: "two"}
      ],
      linkedState: "interactive_1"
    });
    expect(mockedPhone.messages).toEqual([{type: "setLinkedInteractives", content: {
      linkedInteractives: [
        {id: "interactive_1", label: "one"},
        {id: "interactive_2", label: "two"}
      ],
      linkedState: "interactive_1"
    }}]);
  });

  it("does not yet implement showModal [dialog]", () => {
    const options: IShowDialog = {
      uuid: "foo",
      type: "dialog",
      url: "https://concord.org"
    };
    api.showModal(options);
    expect(mockedPhone.messages).toEqual([{ type: "showModal", content: options }]);
  });

  it("should close a modal alert/lightbox/dialog", () => {
    const options: ICloseModal = { uuid: "foo" };
    api.closeModal(options);
    expect(mockedPhone.messages).toEqual([{ type: "closeModal", content: options }]);
  });

  it("should implement getInteractiveSnapshot", async () => {
    const requestContent: IGetInteractiveSnapshotOptions[] = [
      {interactiveItemId: "interactive_123"}
    ];
    await testRequestResponse({
      method: api.getInteractiveSnapshot,
      requestType: "getInteractiveSnapshot",
      requestContent,
      responseType: "interactiveSnapshot",
      responseContent: [
        {success: true, snapshotUrl: "http://snapshot.com/123"}
      ],
      resolvesTo: [
        {success: true, snapshotUrl: "http://snapshot.com/123"}
      ]
    });
  });

  it("does not yet implement getLibraryInteractiveList", () => {
    expect(() => api.getLibraryInteractiveList({} as any)).toThrow();
  });

  describe("attachments support", () => {
    const globalFetch = global.fetch;
    const fetchMock = jest.fn();
    const kUrlError = "No url for you!";
    const kFetchError = "No fetch for you!";

    beforeEach(() => {
      global.fetch = fetchMock;
      fetchMock.mockReset();
    });

    afterEach(() => {
      global.fetch = globalFetch;
    });

    interface ITestAttachmentResponse {
      requestContent: any[];
      responseContent: any[];
      resolvesTo?: any[];
      rejectsWith?: any[];
    }
    const testWriteAttachmentResponse = (others: ITestAttachmentResponse) =>
      testRequestResponse({
        method: api.writeAttachment,
        requestType: "getAttachmentUrl",
        responseType: "attachmentUrl",
        ...others
      });

    it("can write attachments", async () => {
      const request: Partial<IWriteAttachmentRequest> = { name: "name.ext", content: "foo" };
      const url = "https://concord.org/foo";
      const apiResponse: Partial<IAttachmentUrlResponse> = { url };
      fetchMock.mockReturnValue(Promise.resolve());
      await testWriteAttachmentResponse({
        requestContent: [request],
        responseContent: [apiResponse],
        resolvesTo: [undefined]
      });
      expect(fetchMock.mock.calls[0][0]).toBe(url);
      const fetchOptions = { method: "PUT", headers: { "Content-Type": "text/plain" }, body: "foo" };
      expect(fetchMock.mock.calls[0][1]).toEqual(fetchOptions);
    });

    it("returns error when write attachment api fails", async () => {
      const request: Partial<IWriteAttachmentRequest> = { name: "name.ext", content: "foo" };
      const response: Partial<IAttachmentUrlResponse> = { error: kUrlError };
      fetchMock.mockReturnValue(Promise.resolve());
      await testWriteAttachmentResponse({
        requestContent: [request],
        responseContent: [response],
        rejectsWith: [new Error(kUrlError)]
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("returns error when write attachment fetch fails", async () => {
      const request: Partial<IWriteAttachmentRequest> = { name: "name.ext", content: "foo" };
      const response: Partial<IAttachmentUrlResponse> = { url: "https://concord.org/foo" };
      fetchMock.mockImplementation(() => { throw new Error(kFetchError); });
      await testWriteAttachmentResponse({
        requestContent: [request],
        responseContent: [response],
        rejectsWith: [new Error(kFetchError)]
      });
      expect(fetchMock.mock.calls[0][0]).toBe(response.url);
      const fetchOptions = { method: "PUT", headers: { "Content-Type": "text/plain" }, body: "foo" };
      expect(fetchMock.mock.calls[0][1]).toEqual(fetchOptions);
    });

    const testReadAttachmentResponse = (others: ITestAttachmentResponse) =>
      testRequestResponse({
        method: api.readAttachment,
        requestType: "getAttachmentUrl",
        responseType: "attachmentUrl",
        ...others
      });

    it("can read attachments", async () => {
      const url = "https://concord.org/foo";
      const apiResponse: Partial<IAttachmentUrlResponse> = { url };
      const fetchResponse = { ok: true, text: () => "foo" };
      fetchMock.mockReturnValue(Promise.resolve(fetchResponse));
      await testReadAttachmentResponse({
        requestContent: [{ name: "name.ext" }],
        responseContent: [apiResponse],
        resolvesTo: [fetchResponse]
      });
      expect(fetchMock.mock.calls[0].length).toBe(1);
      expect(fetchMock.mock.calls[0][0]).toBe(url);
    });

    it("returns error when read attachment api fails", async () => {
      const url = "https://concord.org/foo";
      const apiResponse: Partial<IAttachmentUrlResponse> = { error: kUrlError };
      fetchMock.mockReturnValue(Promise.resolve());
      await testReadAttachmentResponse({
        requestContent: [{ name: "name.ext" }],
        responseContent: [apiResponse],
        rejectsWith: [new Error(kUrlError)]
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("returns error when read attachment fetch fails", async () => {
      const url = "https://concord.org/foo";
      const apiResponse: Partial<IAttachmentUrlResponse> = { url };
      fetchMock.mockImplementation(() => { throw new Error(kFetchError); });
      await testReadAttachmentResponse({
        requestContent: [{ name: "name.ext" }],
        responseContent: [apiResponse],
        rejectsWith: [new Error(kFetchError)]
      });
      expect(fetchMock.mock.calls[0].length).toBe(1);
      expect(fetchMock.mock.calls[0][0]).toBe(url);
    });

    it("can return attachment urls", async () => {
      const url = "https://concord.org/foo";
      const apiResponse: Partial<IAttachmentUrlResponse> = { url };
      await testRequestResponse({
        method: api.getAttachmentUrl,
        requestType: "getAttachmentUrl",
        requestContent: [{ name: "name.ext" }],
        responseType: "attachmentUrl",
        responseContent: [apiResponse],
        resolvesTo: [url]
      });
    });

    it("returns error when request for attachment urls fails", async () => {
      const url = "https://concord.org/foo";
      const apiResponse: Partial<IAttachmentUrlResponse> = { error: kUrlError };
      await testRequestResponse({
        method: api.getAttachmentUrl,
        requestType: "getAttachmentUrl",
        requestContent: [{ name: "name.ext" }],
        responseType: "attachmentUrl",
        responseContent: [apiResponse],
        rejectsWith: [new Error(kUrlError)]
      });
    });
  });

  describe("job API", () => {
    it("supports createJob with requestId correlation", async () => {
      const promise = api.createJob({ task: "generate" });
      const content = {
        requestId: 1,
        job: { version: 1, id: "job-1", status: "queued", request: { task: "generate" }, createdAt: 1000 }
      };
      mockedPhone.fakeServerMessage({ type: "jobCreated", content });
      const result = await promise;
      expect(result).toEqual(content.job);
    });

    it("createJob updates managed state before resolving", async () => {
      const promise = api.createJob({ task: "generate" });
      const job = { version: 1, id: "job-1", status: "queued", request: { task: "generate" }, createdAt: 1000 };
      const content = { requestId: 1, job };
      mockedPhone.fakeServerMessage({ type: "jobCreated", content });
      await promise;
      expect(api.getJobs()).toContainEqual(job);
    });

    it("createJob emits jobInfoReceived event", async () => {
      const listener = jest.fn();
      api.addJobUpdateListener(listener);
      const promise = api.createJob({ task: "generate" });
      const job = { version: 1, id: "job-1", status: "queued", request: { task: "generate" }, createdAt: 1000 };
      mockedPhone.fakeServerMessage({ type: "jobCreated", content: { requestId: 1, job } });
      await promise;
      expect(listener).toHaveBeenCalledWith(job);
      api.removeJobUpdateListener(listener);
    });

    it("supports cancelJob", () => {
      api.cancelJob("job-1");
      expect(mockedPhone.messages).toEqual([{ type: "cancelJob", content: { jobId: "job-1" } }]);
    });

    it("supports getJobs returning managed state", () => {
      expect(api.getJobs()).toEqual([]);
    });

    it("supports addJobUpdateListener and removeJobUpdateListener", () => {
      const listener = jest.fn();
      api.addJobUpdateListener(listener);
      const job = { version: 1, id: "job-1", status: "queued", request: { task: "test" }, createdAt: 1000 };
      getClient().managedState.emit("jobInfoReceived", job);
      expect(listener).toHaveBeenCalledWith(job);
      expect(listener).toHaveBeenCalledTimes(1);

      api.removeJobUpdateListener(listener);
      getClient().managedState.emit("jobInfoReceived", job);
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe("report item support", () => {
    it("supports addGetReportItemAnswerListener and removeGetReportItemAnswerListener", () => {
      const listener = jest.fn();
      api.addGetReportItemAnswerListener(listener);
      mockedPhone.fakeServerMessage({type: "getReportItemAnswer" });
      expect(listener).toHaveBeenCalledTimes(1);

      api.removeGetReportItemAnswerListener();
      mockedPhone.fakeServerMessage({type: "getReportItemAnswer" });
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it("supports sendReportItemAnswer", () => {
      const mockAnswer: any = { foo: 1 };
      api.sendReportItemAnswer(mockAnswer);
      expect(mockedPhone.messages[0]).toEqual({ type: "reportItemAnswer", content: mockAnswer });
    });

    it("supports notifyReportItemClientReady", () => {
      const mockMetadata: any = { foo: 1 };
      api.notifyReportItemClientReady(mockMetadata);
      expect(mockedPhone.messages[0]).toEqual({ type: "reportItemClientReady", content: mockMetadata });
    });
  });

  describe("guidance API", () => {
    const step = {
      stepId: "s1", targetId: "wind", title: "Wind", text: "Set the **wind**.", advance: "button" as const
    };

    it("posts the full target list, hidden targets included", () => {
      const targets = [
        { id: "wind", label: "Wind speed", visible: true },
        { id: "zones", label: "Zones", visible: false }
      ];
      api.setGuidanceTargets(targets);
      expect(mockedPhone.messages).toEqual([{ type: "guidanceTargets", content: { targets } }]);
    });

    it("delivers a step to every listener and removes only the listener it is given", () => {
      const first = jest.fn();
      const second = jest.fn();
      api.addGuidanceStepListener(first);
      api.addGuidanceStepListener(second);
      mockedPhone.fakeServerMessage({ type: "showGuidanceStep", content: { ...step } });
      expect(first).toHaveBeenCalledTimes(1);
      expect(first).toHaveBeenCalledWith(step);
      expect(second).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledWith(step);

      api.removeGuidanceStepListener(first);
      mockedPhone.fakeServerMessage({ type: "showGuidanceStep", content: { ...step, stepId: "s2" } });
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(2);
      expect(second).toHaveBeenLastCalledWith({ ...step, stepId: "s2" });
    });

    it("delivers endGuidanceStep only to end-step listeners", () => {
      const stepListener = jest.fn();
      const endListener = jest.fn();
      const otherEndListener = jest.fn();
      api.addGuidanceStepListener(stepListener);
      api.addEndGuidanceStepListener(endListener);
      api.addEndGuidanceStepListener(otherEndListener);
      mockedPhone.fakeServerMessage({ type: "endGuidanceStep", content: { stepId: "s1" } });
      expect(endListener).toHaveBeenCalledTimes(1);
      expect(endListener).toHaveBeenCalledWith({ stepId: "s1" });
      expect(otherEndListener).toHaveBeenCalledTimes(1);
      expect(stepListener).not.toHaveBeenCalled();

      api.removeEndGuidanceStepListener(endListener);
      mockedPhone.fakeServerMessage({ type: "endGuidanceStep", content: { stepId: "s2" } });
      expect(endListener).toHaveBeenCalledTimes(1);
      expect(otherEndListener).toHaveBeenCalledTimes(2);
      expect(otherEndListener).toHaveBeenLastCalledWith({ stepId: "s2" });
    });

    it("reports each step status", () => {
      api.reportGuidanceStepStatus({ stepId: "s1", status: "waiting" });
      api.reportGuidanceStepStatus({ stepId: "s1", status: "shown" });
      api.reportGuidanceStepStatus({ stepId: "s1", status: "completed" });
      api.reportGuidanceStepStatus({ stepId: "s2", status: "dismissed", reason: "replaced" });
      api.reportGuidanceStepStatus({ stepId: "s3", status: "cannotShow", reason: "locked" });
      expect(mockedPhone.messages).toEqual([
        { type: "guidanceStepStatus", content: { stepId: "s1", status: "waiting" } },
        { type: "guidanceStepStatus", content: { stepId: "s1", status: "shown" } },
        { type: "guidanceStepStatus", content: { stepId: "s1", status: "completed" } },
        { type: "guidanceStepStatus", content: { stepId: "s2", status: "dismissed", reason: "replaced" } },
        { type: "guidanceStepStatus", content: { stepId: "s3", status: "cannotShow", reason: "locked" } }
      ]);
    });
  });

  describe("AI API", () => {
    const flush = async () => {
      for (let i = 0; i < 10; i++) {
        await Promise.resolve();
      }
    };
    const fakeInit = (content: Record<string, any>) => {
      mockedPhone.fakeServerMessage({ type: "initInteractive", content });
    };
    const runtimeWithAi = { mode: "runtime", hostFeatures: { aiConversation: { version: "1.0.0" } } };
    const postedOfType = (type: string) => mockedPhone.messages.filter(m => m.type === type);
    const turnOptions = {
      text: "Why?", targetId: "help-button", replyTo: "interactive" as const, context: { wind: 3 }
    };
    const startAndAnswer = async (options: api.StartAiTurnOptions, answer: Record<string, any>) => {
      const promise = api.startAiTurn(options);
      await flush();
      const posted = postedOfType("startAiTurn");
      const requestId = posted[posted.length - 1].content.requestId;
      mockedPhone.fakeServerMessage({ type: "aiTurnStarted", content: { requestId, ...answer } });
      return promise;
    };

    afterEach(() => {
      jest.useRealTimers();
    });

    it("resolves unavailable at once outside an iframe, posting nothing", async () => {
      inIframe.mockReturnValueOnce(false);
      await expect(api.startAiTurn(turnOptions)).resolves.toEqual({ error: "unavailable" });
      expect(mockedPhone.messages).toEqual([]);
    });

    it("resolves unavailable at once without the host feature or outside runtime, posting nothing", async () => {
      const inits = [
        { mode: "runtime", hostFeatures: { questionGating: { version: "1.0.0" } } },
        { mode: "runtime" },
        { mode: "authoring", hostFeatures: { aiConversation: { version: "1.0.0" } } }
      ];
      for (const init of inits) {
        mockedPhone.reset();
        getClient();
        jest.useFakeTimers();
        fakeInit(init);
        const result = jest.fn();
        api.startAiTurn(turnOptions).then(result);
        await flush();
        expect(result).toHaveBeenCalledWith({ error: "unavailable" });
        expect(postedOfType("startAiTurn")).toEqual([]);
        jest.useRealTimers();
      }
    });

    it("posts startAiTurn and resolves with the host's turnId", async () => {
      fakeInit(runtimeWithAi);
      const promise = api.startAiTurn(turnOptions);
      await flush();
      const posted = postedOfType("startAiTurn");
      expect(posted).toHaveLength(1);
      const { requestId, ...rest } = posted[0].content;
      expect(typeof requestId).toBe("number");
      expect(rest).toEqual(turnOptions);

      const result = jest.fn();
      promise.then(result);
      mockedPhone.fakeServerMessage({ type: "aiTurnStarted", content: { requestId: requestId + 1, turnId: "other" } });
      await flush();
      expect(result).not.toHaveBeenCalled();

      mockedPhone.fakeServerMessage({ type: "aiTurnStarted", content: { requestId, turnId: "t1" } });
      await expect(promise).resolves.toEqual({ turnId: "t1" });
    });

    it("forgets a turn timed out before initInteractive and posts nothing when it arrives", async () => {
      jest.useFakeTimers();
      const emitter = (getClient().managedState as any).emitter;
      const before = emitter.listenerCount("initInteractive");
      const result = jest.fn();
      api.startAiTurn(turnOptions, 1000).then(result);
      api.startAiTurn(turnOptions, 1000);
      expect(emitter.listenerCount("initInteractive")).toBe(before + 2);
      jest.advanceTimersByTime(1000);
      await flush();
      expect(result).toHaveBeenCalledWith({ error: "unavailable" });
      expect(emitter.listenerCount("initInteractive")).toBe(before);
      fakeInit(runtimeWithAi);
      await flush();
      expect(postedOfType("startAiTurn")).toEqual([]);
    });

    it("resolves unavailable after the timeout and ignores a late answer", async () => {
      jest.useFakeTimers();
      fakeInit(runtimeWithAi);
      const result = jest.fn();
      api.startAiTurn(turnOptions, 1000).then(result);
      await flush();
      const requestId = postedOfType("startAiTurn")[0].content.requestId;
      expect(mockedPhone.listenerMessages).toContain("aiTurnStarted");

      jest.advanceTimersByTime(1000);
      await flush();
      expect(result).toHaveBeenCalledWith({ error: "unavailable" });
      expect(mockedPhone.listenerMessages).not.toContain("aiTurnStarted");

      expect(() => mockedPhone.fakeServerMessage({ type: "aiTurnStarted", content: { requestId, turnId: "late" } }))
        .not.toThrow();
      await flush();
      expect(result).toHaveBeenCalledTimes(1);
    });

    it("delivers replies only for the client's own interactive turns, once each", async () => {
      fakeInit(runtimeWithAi);
      const first = jest.fn();
      const second = jest.fn();
      api.addAiReplyListener(first);
      api.addAiReplyListener(second);
      await startAndAnswer(turnOptions, { turnId: "t1" });
      await startAndAnswer({ ...turnOptions, replyTo: "chat" }, { turnId: "c1" });

      mockedPhone.fakeServerMessage({ type: "aiReply", content: { turnId: "t1", text: "Because." } });
      mockedPhone.fakeServerMessage({ type: "aiReply", content: { turnId: "t1", text: "Again." } });
      mockedPhone.fakeServerMessage({ type: "aiReply", content: { turnId: "t2", text: "Not mine." } });
      mockedPhone.fakeServerMessage({ type: "aiReply", content: { turnId: "c1", text: "In chat." } });
      expect(first).toHaveBeenCalledTimes(1);
      expect(first).toHaveBeenCalledWith({ turnId: "t1", text: "Because." });
      expect(second).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledWith({ turnId: "t1", text: "Because." });
    });

    it("delivers a no-reply outcome like a reply with text", async () => {
      fakeInit(runtimeWithAi);
      const listener = jest.fn();
      api.addAiReplyListener(listener);
      await startAndAnswer(turnOptions, { turnId: "t1" });
      mockedPhone.fakeServerMessage({ type: "aiReply", content: { turnId: "t1", noReply: true } });
      expect(listener).toHaveBeenCalledWith({ turnId: "t1", noReply: true });
    });

    it("removes the phone listener with the last reply listener and adds it again", () => {
      const listener = jest.fn();
      api.addAiReplyListener(listener);
      expect(mockedPhone.listenerMessages).toContain("aiReply");
      api.removeAiReplyListener(listener);
      expect(mockedPhone.listenerMessages).not.toContain("aiReply");
      api.addAiReplyListener(listener);
      expect(mockedPhone.listenerMessages).toContain("aiReply");
    });

    it("keeps receiving while a reply is owed, so a listener added mid-turn gets it and nothing is left", async () => {
      fakeInit(runtimeWithAi);
      await startAndAnswer(turnOptions, { turnId: "t1" });
      expect(mockedPhone.listenerMessages).toContain("aiReply");
      const first = jest.fn();
      api.addAiReplyListener(first);
      await startAndAnswer(turnOptions, { turnId: "t2" });
      api.removeAiReplyListener(first);
      expect(mockedPhone.listenerMessages).toContain("aiReply");
      mockedPhone.fakeServerMessage({ type: "aiReply", content: { turnId: "t2", text: "Unheard." } });
      const second = jest.fn();
      api.addAiReplyListener(second);
      mockedPhone.fakeServerMessage({ type: "aiReply", content: { turnId: "t1", text: "Owed." } });
      expect(second).toHaveBeenCalledWith({ turnId: "t1", text: "Owed." });
      api.removeAiReplyListener(second);
      expect(getClient().aiReplies.awaitingReplies).toBe(false);
      expect(mockedPhone.listenerMessages).not.toContain("aiReply");
    });

    it("keeps delivering to the other listeners when one of several is removed", async () => {
      fakeInit(runtimeWithAi);
      const removed = jest.fn();
      const kept = jest.fn();
      api.addAiReplyListener(removed);
      api.addAiReplyListener(kept);
      api.removeAiReplyListener(removed);
      expect(mockedPhone.listenerMessages).toContain("aiReply");
      await startAndAnswer(turnOptions, { turnId: "t1" });
      mockedPhone.fakeServerMessage({ type: "aiReply", content: { turnId: "t1", text: "Because." } });
      expect(kept).toHaveBeenCalledWith({ turnId: "t1", text: "Because." });
      expect(removed).not.toHaveBeenCalled();
    });

    it("answers getAiContext from a sync or async handler, and stops when the handler is removed", async () => {
      api.setAiContextHandler(() => ({ wind: 3 }));
      mockedPhone.fakeServerMessage({ type: "getAiContext", content: { hostRequestId: "h1" } });
      await flush();
      api.setAiContextHandler(async () => ({ wind: 4 }));
      mockedPhone.fakeServerMessage({ type: "getAiContext", content: { hostRequestId: "h2" } });
      await flush();
      api.setAiContextHandler();
      mockedPhone.fakeServerMessage({ type: "getAiContext", content: { hostRequestId: "h3" } });
      await flush();
      expect(postedOfType("aiContext")).toEqual([
        { type: "aiContext", content: { context: { wind: 3 }, hostRequestId: "h1" } },
        { type: "aiContext", content: { context: { wind: 4 }, hostRequestId: "h2" } }
      ]);
    });

    it("sends no context answer when the handler throws or rejects", async () => {
      api.setAiContextHandler(() => { throw new Error("broken"); });
      mockedPhone.fakeServerMessage({ type: "getAiContext", content: { hostRequestId: "h1" } });
      await flush();
      api.setAiContextHandler(() => Promise.reject(new Error("broken")));
      mockedPhone.fakeServerMessage({ type: "getAiContext", content: { hostRequestId: "h2" } });
      await flush();
      expect(postedOfType("aiContext")).toEqual([]);
    });

    it("answers aiAction with the handler's result, or failed when it throws", async () => {
      const handler = jest.fn(() => ({ status: "applied" as const, changes: [{ field: "wind", from: 1, to: 3 }] }));
      api.setAiActionHandler(handler);
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h1", name: "setWind", parameters: { speed: 3 }, turnId: "t1" }
      });
      await flush();
      expect(handler).toHaveBeenCalledTimes(1);
      expect((handler.mock.calls[0] as any[])[0]).toEqual({ name: "setWind", parameters: { speed: 3 }, turnId: "t1" });

      api.setAiActionHandler(() => { throw new Error("no wind"); });
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h2", name: "setWind", parameters: {} }
      });
      await flush();
      // tslint:disable-next-line:no-string-throw
      api.setAiActionHandler(() => { throw "no rain"; });
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h3", name: "setWind", parameters: {} }
      });
      await flush();
      expect(handler).toHaveBeenCalledTimes(1);
      expect(postedOfType("aiActionResult")).toEqual([
        { type: "aiActionResult",
          content: { status: "applied", changes: [{ field: "wind", from: 1, to: 3 }], hostRequestId: "h1" } },
        { type: "aiActionResult", content: { status: "failed", reason: "no wind", hostRequestId: "h2" } },
        { type: "aiActionResult", content: { status: "failed", reason: "no rain", hostRequestId: "h3" } }
      ]);
    });

    it("passes a request's label to the handler and a result's ids to the host", async () => {
      const handler = jest.fn(() => ({ status: "declined" as const, changeId: "c1", confirmationId: "c1-c1" }));
      api.setAiActionHandler(handler);
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h1", name: "setWind", parameters: {}, label: "Raise the wind?" }
      });
      await flush();
      expect((handler.mock.calls[0] as any[])[0])
        .toEqual({ name: "setWind", parameters: {}, label: "Raise the wind?" });
      expect(postedOfType("aiActionResult")).toEqual([{ type: "aiActionResult",
        content: { status: "declined", changeId: "c1", confirmationId: "c1-c1", hostRequestId: "h1" } }]);
    });

    it("stops answering aiAction and cancelAiAction when the handler is removed", async () => {
      const handler = jest.fn(() => ({ status: "declined" as const }));
      api.setAiActionHandler(handler);
      expect(mockedPhone.listenerMessages).toContain("aiAction");
      api.setAiActionHandler();
      expect(mockedPhone.listenerMessages).not.toContain("aiAction");
      expect(mockedPhone.listenerMessages).not.toContain("cancelAiAction");
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h1", name: "setWind", parameters: {} }
      });
      await flush();
      expect(handler).not.toHaveBeenCalled();
      expect(postedOfType("aiActionResult")).toEqual([]);
    });

    it("still cancels a pending action after its handler is removed", async () => {
      let finish: (result: api.AiActionResult) => void = () => undefined;
      const onCancel = jest.fn();
      api.setAiActionHandler((request, cancellation) => {
        cancellation.onCancel(onCancel);
        return new Promise(resolve => finish = resolve);
      });
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h1", name: "setWind", parameters: {} }
      });
      await flush();
      api.setAiActionHandler();
      expect(mockedPhone.listenerMessages).not.toContain("aiAction");
      mockedPhone.fakeServerMessage({ type: "cancelAiAction", content: { hostRequestId: "h1" } });
      expect(onCancel).toHaveBeenCalledTimes(1);
      finish({ status: "declined" });
      await flush();
      expect(postedOfType("aiActionResult")).toEqual([
        { type: "aiActionResult", content: { status: "declined", hostRequestId: "h1" } }
      ]);
    });

    it("trips a pending action's cancellation and still sends its result", async () => {
      let finish: (result: api.AiActionResult) => void = () => undefined;
      const cancellations: api.IAiActionCancellation[] = [];
      const onCancel = jest.fn();
      api.setAiActionHandler((request, cancellation) => {
        cancellations.push(cancellation);
        if (request.name === "quick") {
          return { status: "declined" };
        }
        cancellation.onCancel(onCancel);
        return new Promise(resolve => finish = resolve);
      });

      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h0", name: "quick", parameters: {} }
      });
      await flush();
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h1", name: "slow", parameters: {} }
      });
      await flush();
      mockedPhone.fakeServerMessage({ type: "cancelAiAction", content: { hostRequestId: "unknown" } });
      mockedPhone.fakeServerMessage({ type: "cancelAiAction", content: { hostRequestId: "h0" } });
      expect(onCancel).not.toHaveBeenCalled();
      expect(cancellations[0].canceled).toBe(false);

      mockedPhone.fakeServerMessage({ type: "cancelAiAction", content: { hostRequestId: "h1" } });
      expect(cancellations[1].canceled).toBe(true);
      expect(onCancel).toHaveBeenCalledTimes(1);
      const late = jest.fn();
      cancellations[1].onCancel(late);
      expect(late).toHaveBeenCalledTimes(1);

      finish({ status: "declined", confirmationId: "h1-c1" });
      await flush();
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(postedOfType("aiActionResult")).toEqual([
        { type: "aiActionResult", content: { status: "declined", hostRequestId: "h0" } },
        { type: "aiActionResult", content: { status: "declined", confirmationId: "h1-c1", hostRequestId: "h1" } }
      ]);
    });

    it("still sends an applied result for an action canceled after it was applied", async () => {
      let finish: (result: api.AiActionResult) => void = () => undefined;
      api.setAiActionHandler(() => new Promise(resolve => finish = resolve));
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h1", name: "setWind", parameters: {} }
      });
      await flush();
      mockedPhone.fakeServerMessage({ type: "cancelAiAction", content: { hostRequestId: "h1" } });
      finish({ status: "applied", changes: [{ field: "wind", from: 1, to: 3 }] });
      await flush();
      expect(postedOfType("aiActionResult")).toEqual([
        { type: "aiActionResult",
          content: { status: "applied", changes: [{ field: "wind", from: 1, to: 3 }], hostRequestId: "h1" } }
      ]);
    });

    it("leaves no rejection when the fallback action result cannot be posted either", async () => {
      const failing = failPostsOf("aiActionResult");
      const { rejections, stop } = catchRejections();
      api.setAiActionHandler(() => ({ status: "declined" }));
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h1", name: "setWind", parameters: {} }
      });
      await flush();
      await waitForRejections();
      stop();
      failing.mockRestore();
      expect(rejections).toEqual([]);
    });

    it("settles a turn as failed when its options cannot be read, without breaking initInteractive", async () => {
      const options = { ...turnOptions } as api.StartAiTurnOptions;
      Object.defineProperty(options, "text", { enumerable: true, get: () => { throw new Error("getter"); } });
      const result = jest.fn();
      api.startAiTurn(options).then(result);
      expect(() => fakeInit({ ...runtimeWithAi, interactiveState: { saved: true } })).not.toThrow();
      await flush();
      expect(getClient().managedState.interactiveState).toEqual({ saved: true });
      expect(result).toHaveBeenCalledWith({ error: "failed", message: "getter" });
      expect(mockedPhone.listenerMessages).not.toContain("aiTurnStarted");
      expect(postedOfType("startAiTurn")).toEqual([]);

      const { rejections, stop } = catchRejections();
      const late = jest.fn();
      api.startAiTurn(options).then(late);
      await flush();
      await waitForRejections();
      stop();
      expect(late).toHaveBeenCalledWith({ error: "failed", message: "getter" });
      expect(rejections).toEqual([]);
    });

    it("posts actions and context with no hostRequestId, and run only when given", () => {
      const actions = [{ name: "setWind", label: "Set wind", parameters: { type: "object" } }];
      api.setAiActions(actions);
      api.setAiContext({ wind: 3 });
      api.setAiContext({ wind: 3 }, { state: "running", runId: "r1" });
      expect(mockedPhone.messages).toEqual([
        { type: "aiActions", content: { actions } },
        { type: "aiContext", content: { context: { wind: 3 } } },
        { type: "aiContext", content: { context: { wind: 3 }, run: { state: "running", runId: "r1" } } }
      ]);
      expect("run" in mockedPhone.messages[1].content).toBe(false);
    });

    const failPostsOf = (type: string) => {
      const post = mockedPhone.post.bind(mockedPhone);
      return jest.spyOn(mockedPhone, "post").mockImplementation((message: any, content?: any) => {
        if (message === type) {
          throw new Error("could not be cloned");
        }
        post(message, content);
      });
    };
    const catchRejections = () => {
      const rejections: unknown[] = [];
      const onRejection = (reason: unknown) => rejections.push(reason);
      process.on("unhandledRejection", onRejection);
      return { rejections, stop: () => process.off("unhandledRejection", onRejection) };
    };
    const waitForRejections = () => new Promise(resolve => setTimeout(resolve, 0));

    it("settles a turn as failed when it cannot be posted, without breaking initInteractive", async () => {
      const failing = failPostsOf("startAiTurn");
      const result = jest.fn();
      api.startAiTurn(turnOptions).then(result);
      const otherInitListener = jest.fn();
      getClient().managedState.on("initInteractive", otherInitListener);
      expect(() => fakeInit(runtimeWithAi)).not.toThrow();
      await flush();
      expect(otherInitListener).toHaveBeenCalled();
      expect(result).toHaveBeenCalledWith({ error: "failed", message: "could not be cloned" });
      expect(mockedPhone.listenerMessages).not.toContain("aiTurnStarted");
      failing.mockRestore();
    });

    it("routes a reply by the replyTo that was sent, even if the options change afterward", async () => {
      fakeInit(runtimeWithAi);
      const listener = jest.fn();
      api.addAiReplyListener(listener);
      const options: api.StartAiTurnOptions = { ...turnOptions };
      const promise = api.startAiTurn(options);
      await flush();
      options.replyTo = "chat";
      const requestId = postedOfType("startAiTurn")[0].content.requestId;
      mockedPhone.fakeServerMessage({ type: "aiTurnStarted", content: { requestId, turnId: "t1" } });
      await promise;
      mockedPhone.fakeServerMessage({ type: "aiReply", content: { turnId: "t1", text: "Because." } });
      expect(listener).toHaveBeenCalledWith({ turnId: "t1", text: "Because." });
    });

    it("delivers a reply to every listener when one throws, then rethrows", async () => {
      fakeInit(runtimeWithAi);
      const throwing = jest.fn(() => { throw new Error("listener broke"); });
      const after = jest.fn();
      api.addAiReplyListener(throwing);
      api.addAiReplyListener(after);
      await startAndAnswer(turnOptions, { turnId: "t1" });
      expect(() => mockedPhone.fakeServerMessage({ type: "aiReply", content: { turnId: "t1", text: "Hi." } }))
        .toThrow("listener broke");
      expect(after).toHaveBeenCalledWith({ turnId: "t1", text: "Hi." });
    });

    it("drops a context answer whose handler was removed or replaced while it ran", async () => {
      const finishes: Array<() => void> = [];
      const slow = () => new Promise<Record<string, any>>(resolve => finishes.push(() => resolve({ wind: 1 })));
      api.setAiContextHandler(slow);
      mockedPhone.fakeServerMessage({ type: "getAiContext", content: { hostRequestId: "h1" } });
      api.setAiContextHandler();
      finishes[0]();
      await flush();
      api.setAiContextHandler(slow);
      mockedPhone.fakeServerMessage({ type: "getAiContext", content: { hostRequestId: "h2" } });
      api.setAiContextHandler(() => ({ wind: 2 }));
      finishes[1]();
      await flush();
      expect(postedOfType("aiContext")).toEqual([]);
    });

    it("sends no context answer, and leaves no rejection, when the context cannot be posted", async () => {
      const failing = failPostsOf("aiContext");
      const { rejections, stop } = catchRejections();
      api.setAiContextHandler(() => ({ wind: 3 }));
      mockedPhone.fakeServerMessage({ type: "getAiContext", content: { hostRequestId: "h1" } });
      await flush();
      await waitForRejections();
      stop();
      failing.mockRestore();
      expect(postedOfType("aiContext")).toEqual([]);
      expect(rejections).toEqual([]);
    });

    it("answers without the unsendable details when an action result cannot be posted", async () => {
      const post = mockedPhone.post.bind(mockedPhone);
      const failing = jest.spyOn(mockedPhone, "post").mockImplementation((message: any, content?: any) => {
        if (message === "aiActionResult" && (content.changes || content.reason === "bad")) {
          throw new Error("could not be cloned");
        }
        post(message, content);
      });
      const { rejections, stop } = catchRejections();
      api.setAiActionHandler(request => request.name === "apply"
        ? { status: "applied", changes: [{ field: "wind", from: 1, to: () => 3 }], changeId: "c1" }
        : request.name === "refuseShown"
          ? { status: "refused", reason: "bad", changeId: "c3", confirmationId: "c3-c1" }
          : { status: "refused", reason: "bad" });
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h1", name: "apply", parameters: {} }
      });
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h2", name: "refuse", parameters: {} }
      });
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h3", name: "refuseShown", parameters: {} }
      });
      await flush();
      await waitForRejections();
      stop();
      failing.mockRestore();
      expect(postedOfType("aiActionResult")).toEqual([
        { type: "aiActionResult", content: { status: "applied", changeId: "c1", hostRequestId: "h1" } },
        { type: "aiActionResult",
          content: { status: "failed", reason: "The action's result could not be sent.", hostRequestId: "h2" } },
        { type: "aiActionResult", content: { status: "failed", reason: "The action's result could not be sent.",
          changeId: "c3", confirmationId: "c3-c1", hostRequestId: "h3" } }
      ]);
      expect(rejections).toEqual([]);
    });

    it("answers failed with a fallback reason when the thrown value cannot become a string", async () => {
      const { rejections, stop } = catchRejections();
      api.setAiActionHandler(() => { throw Object.create(null); });
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h1", name: "setWind", parameters: {} }
      });
      await flush();
      await waitForRejections();
      stop();
      expect(rejections).toEqual([]);
      expect(postedOfType("aiActionResult")).toEqual([
        { type: "aiActionResult", content: { status: "failed", reason: "The action failed.", hostRequestId: "h1" } }
      ]);
      expect(getClient().aiActionCancels.size).toBe(0);
    });

    it("runs every cancellation callback when one throws", async () => {
      const closeConfirmation = jest.fn();
      api.setAiActionHandler((request, cancellation) => {
        cancellation.onCancel(() => { throw new Error("cleanup broke"); });
        cancellation.onCancel(closeConfirmation);
        return new Promise(() => undefined);
      });
      mockedPhone.fakeServerMessage({
        type: "aiAction", content: { hostRequestId: "h1", name: "setWind", parameters: {} }
      });
      await flush();
      expect(() => mockedPhone.fakeServerMessage({ type: "cancelAiAction", content: { hostRequestId: "h1" } }))
        .toThrow("cleanup broke");
      expect(closeConfirmation).toHaveBeenCalledTimes(1);
    });

    it("reports whether a reply was shown", () => {
      api.reportAiReplyStatus("t1", false);
      expect(mockedPhone.messages).toEqual([{ type: "aiReplyStatus", content: { turnId: "t1", shown: false } }]);
    });
  });
});

// helpers

interface IRequestResponseOptions {
  method: (options: any) => Promise<any>;
  requestType: string;
  requestContent: any[];
  responseType: string;
  responseContent: any[];
  resolvesTo?: any[];
  rejectsWith?: any[];
}

const testRequestResponse = async (options: IRequestResponseOptions) => {
  const startListeners = mockedPhone.numListeners;
  const requestIds: number[] = [];
  const promises: Array<Promise<any>> = [];

  options.requestContent.forEach((rc, index) => {
    const requestId = index + 1;
    requestIds.push(requestId);
    promises.push(options.method(options.requestContent[index]));
  });

  // fake out of order responses to ensure requests are routed correctly
  requestIds.sort(() => Math.random() - 0.5);

  // Why responses are sent with some delay?
  // Note that some client functions might add message listeners with a delay. E.g. getFirebaseJwt adds response
  // listener AFTER it gets init interactive msg / current mode. In tests everything is mocked, so 10ms is enough to
  // make sure these responses are triggered after listeners. Generally, this function doesn't seem to be the best
  // option, but it's already used by multiple tests. It seems that these confusing parts could be replaced by more
  // advanced iframe-phone mock.
  setTimeout(() => {
    // in case you want to see the order...
    // console.log(`${options.responseType} random response order: ${requestIds.join(",")}`);
    requestIds.forEach(requestId => {
      const content = { requestId, ...options.responseContent[requestId - 1] };
      mockedPhone.fakeServerMessage({type: options.responseType, content});
    });
  }, 10);

  await Promise.all(promises.map(async (promise, index) => {
    if ((options.rejectsWith?.length || 0) > index) {
      await expect(promise).rejects.toEqual(options.rejectsWith?.[index]);
    }
    else if ((options.resolvesTo?.length || 0) > index) {
      await expect(promise).resolves.toEqual(options.resolvesTo?.[index]);
    }
  }));

  mockedPhone.removeListener(options.requestType);

  // it removes the listener
  expect(mockedPhone.numListeners).toEqual(startListeners);
};
