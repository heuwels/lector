import { describe, expect, it } from 'vitest';
import { answerConfirm, confirmDialog, getConfirmState } from './confirm';

const request = { message: 'Delete "a"?', confirmLabel: 'Delete' };

describe('confirmDialog', () => {
  it('opens with the request and resolves with the answer', async () => {
    const accepted = confirmDialog(request);
    expect(getConfirmState()).toEqual({ request, open: true });
    answerConfirm(true);
    await expect(accepted).resolves.toBe(true);
    expect(getConfirmState().open).toBe(false);

    const cancelled = confirmDialog(request);
    answerConfirm(false);
    await expect(cancelled).resolves.toBe(false);
  });

  it('cancels the open question when a newer one arrives', async () => {
    const first = confirmDialog(request);
    const second = confirmDialog({ ...request, message: 'Delete "b"?' });
    await expect(first).resolves.toBe(false);
    answerConfirm(true);
    await expect(second).resolves.toBe(true);
  });
});
