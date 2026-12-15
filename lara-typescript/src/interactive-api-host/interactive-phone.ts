/** The slice of an iframe-phone ParentEndpoint the host managers use. */
export interface IInteractivePhone {
  post: (message: string, content?: any) => void;
  addListener: (message: string, callback: (content?: any) => void) => void;
  removeListener: (message: string) => void;
}
