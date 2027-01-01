export interface ConfirmRequest {
  message: string;
  /** The text of the accept button, also used as the dialog title. */
  confirmLabel: string;
  destructive?: boolean;
}

interface ConfirmState {
  request: ConfirmRequest | null;
  open: boolean;
}

let state: ConfirmState = { request: null, open: false };
let settle: ((accepted: boolean) => void) | null = null;
const listeners = new Set<() => void>();

function setState(next: ConfirmState) {
  state = next;
  listeners.forEach((listener) => listener());
}

/** Ask in the app's confirmation dialog. A newer question cancels the one that is open. */
export function confirmDialog(request: ConfirmRequest): Promise<boolean> {
  settle?.(false);
  return new Promise((resolve) => {
    settle = resolve;
    setState({ request, open: true });
  });
}

export function answerConfirm(accepted: boolean) {
  settle?.(accepted);
  settle = null;
  // The request stays, so the text does not vanish while the dialog fades out.
  setState({ request: state.request, open: false });
}

export function getConfirmState(): ConfirmState {
  return state;
}

export function subscribeConfirm(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
