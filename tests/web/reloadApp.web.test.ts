import { reloadApp } from '@/services/reloadApp.web';

describe('reloadApp (web)', () => {
  it('calls window.location.reload', async () => {
    // jsdom (Jest 30) makes window.location and its methods non-configurable, so
    // reload can't be replaced with a mock. jsdom does not navigate; it reports
    // the reload attempt as "Not implemented: navigation", which proves the call.
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    await reloadApp();
    const reported = errors.mock.calls.flat().map((e) => String((e as Error)?.message ?? e));
    errors.mockRestore();
    expect(reported.some((m) => m.includes('Not implemented: navigation'))).toBe(true);
  });
});
