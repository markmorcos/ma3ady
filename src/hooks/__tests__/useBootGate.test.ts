import { renderHook, act } from '@testing-library/react-native';
import type { Session } from '@supabase/supabase-js';
import { useBootGate } from '../useBootGate';
import { useAppStore } from '@/state/appStore';
import { useAuthStore } from '@/state/authStore';
import { useTenantStore } from '@/state/tenantStore';

const STUB_SESSION = { user: { id: 'u1' } } as unknown as Session;

async function resetStores() {
  await act(() => {
    useAppStore.setState({ bootPhase: 'config', bootError: null });
    useAuthStore.setState({ session: null, profile: null, loading: false });
    useTenantStore.setState({ tenants: [], currentTenantId: null, loading: false });
  });
}

describe('useBootGate', () => {
  beforeEach(resetStores);

  it('returns false while the boot sequence is still running', async () => {
    await act(() => useAppStore.setState({ bootPhase: 'auth' }));
    const { result } = await renderHook(() => useBootGate());
    expect(result.current).toBe(false);
  });

  it('returns true once bootPhase reaches `ready`', async () => {
    await act(() => useAppStore.setState({ bootPhase: 'ready' }));
    const { result } = await renderHook(() => useBootGate());
    expect(result.current).toBe(true);
  });

  it('also accepts `degraded` and `misconfigured` as boot-settled', async () => {
    const { result, rerender } = await renderHook(() => useBootGate());
    await act(() => useAppStore.setState({ bootPhase: 'degraded' }));
    await rerender(undefined);
    expect(result.current).toBe(true);
    await act(() => useAppStore.setState({ bootPhase: 'misconfigured' }));
    await rerender(undefined);
    expect(result.current).toBe(true);
  });

  it('stays false while session is present but tenants are loading', async () => {
    await act(() => {
      useAppStore.setState({ bootPhase: 'ready' });
      useAuthStore.setState({ session: STUB_SESSION });
      useTenantStore.setState({ loading: true });
    });
    const { result } = await renderHook(() => useBootGate());
    expect(result.current).toBe(false);
  });

  it('returns true after tenants finish loading', async () => {
    await act(() => {
      useAppStore.setState({ bootPhase: 'ready' });
      useAuthStore.setState({ session: STUB_SESSION });
      useTenantStore.setState({ loading: false });
    });
    const { result } = await renderHook(() => useBootGate());
    expect(result.current).toBe(true);
  });

  it('does not wait on tenant loading when there is no session (anonymous)', async () => {
    await act(() => {
      useAppStore.setState({ bootPhase: 'ready' });
      useAuthStore.setState({ session: null });
      useTenantStore.setState({ loading: true });
    });
    const { result } = await renderHook(() => useBootGate());
    expect(result.current).toBe(true);
  });
});
