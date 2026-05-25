import {
  bookAppointment,
  bookAppointmentAsStaff,
  cancelByToken,
  ForbiddenError,
  InvalidManageTokenError,
  rescheduleByToken,
  searchGuestContacts,
  SlotTakenError,
  SlotUnavailableError,
  verifyManageToken,
} from '../booking';
import { supabase } from '../supabase';

jest.mock('../supabase', () => {
  const limit = jest.fn();
  const order = jest.fn(() => ({ limit }));
  const ilike = jest.fn(() => ({ order }));
  const eq = jest.fn(() => ({ ilike }));
  const select = jest.fn(() => ({ eq }));
  const from = jest.fn(() => ({ select }));
  return {
    supabase: {
      rpc: jest.fn(),
      functions: { invoke: jest.fn() },
      from,
      __chain: { from, select, eq, ilike, order, limit },
    },
  };
});

const rpc = supabase.rpc as jest.Mock;
const invoke = supabase.functions.invoke as jest.Mock;
const chain = (supabase as unknown as {
  __chain: {
    from: jest.Mock;
    select: jest.Mock;
    eq: jest.Mock;
    ilike: jest.Mock;
    order: jest.Mock;
    limit: jest.Mock;
  };
}).__chain;

beforeEach(() => {
  rpc.mockReset();
  invoke.mockReset();
  chain.from.mockClear();
  chain.select.mockClear();
  chain.eq.mockClear();
  chain.ilike.mockClear();
  chain.order.mockClear();
  chain.limit.mockReset();
});

describe('bookAppointment', () => {
  it('returns the booking row from the RPC', async () => {
    rpc.mockResolvedValueOnce({
      data: [{ appointment_id: 'a1', manage_token: 'plaintext' }],
      error: null,
    });
    const result = await bookAppointment({
      tenantSlug: 'demo-clinic',
      serviceId: 'svc1',
      startsAt: '2026-05-10T14:00:00.000Z',
      guestName: 'Mark',
      guestEmail: 'mark@example.com',
    });
    expect(result.appointment_id).toBe('a1');
    expect(result.manage_token).toBe('plaintext');
    expect(rpc).toHaveBeenCalledWith('book_appointment', expect.any(Object));
  });

  it('throws SlotTakenError on EXCLUDE collision', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'slot_taken: appointment exists in window' },
    });
    await expect(
      bookAppointment({
        tenantSlug: 'demo-clinic',
        serviceId: 'svc1',
        startsAt: '2026-05-10T14:00:00.000Z',
        guestName: 'Mark',
        guestEmail: 'mark@example.com',
      }),
    ).rejects.toBeInstanceOf(SlotTakenError);
  });

  it('throws SlotUnavailableError when slot is not in compute_available_slots', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'slot_unavailable' },
    });
    await expect(
      bookAppointment({
        tenantSlug: 'demo-clinic',
        serviceId: 'svc1',
        startsAt: '2026-05-10T14:00:00.000Z',
        guestName: 'Mark',
        guestEmail: 'mark@example.com',
      }),
    ).rejects.toBeInstanceOf(SlotUnavailableError);
  });
});

describe('verifyManageToken', () => {
  it('returns the appointment id when valid', async () => {
    rpc.mockResolvedValueOnce({ data: 'appt-123', error: null });
    await expect(verifyManageToken('plaintext')).resolves.toBe('appt-123');
  });

  it('throws InvalidManageTokenError on appointment_unavailable', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'appointment_unavailable' },
    });
    await expect(verifyManageToken('bad')).rejects.toBeInstanceOf(
      InvalidManageTokenError,
    );
  });

  it('throws InvalidManageTokenError when RPC returns a non-string', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(verifyManageToken('bad')).rejects.toBeInstanceOf(
      InvalidManageTokenError,
    );
  });
});

describe('cancelByToken', () => {
  it('returns the cancelled appointment', async () => {
    invoke.mockResolvedValueOnce({
      data: { appointment: { id: 'appt-123', status: 'cancelled' } },
      error: null,
    });
    const appt = await cancelByToken('plaintext');
    expect(appt.status).toBe('cancelled');
  });

  it('maps invalid_token to InvalidManageTokenError', async () => {
    invoke.mockResolvedValueOnce({
      data: null,
      error: { message: 'invalid_token' },
    });
    await expect(cancelByToken('bad')).rejects.toBeInstanceOf(InvalidManageTokenError);
  });
});

describe('rescheduleByToken', () => {
  it('returns the updated appointment on success', async () => {
    invoke.mockResolvedValueOnce({
      data: {
        appointment: {
          id: 'appt-123',
          status: 'confirmed',
          starts_at: '2026-05-12T14:00:00Z',
        },
      },
      error: null,
    });
    const appt = await rescheduleByToken('plaintext', '2026-05-12T14:00:00Z');
    expect(appt.starts_at).toBe('2026-05-12T14:00:00Z');
  });

  it('maps slot_taken to SlotTakenError', async () => {
    invoke.mockResolvedValueOnce({
      data: null,
      error: { message: 'slot_taken' },
    });
    await expect(
      rescheduleByToken('plaintext', '2026-05-12T14:00:00Z'),
    ).rejects.toBeInstanceOf(SlotTakenError);
  });

  it('maps invalid_token to InvalidManageTokenError', async () => {
    invoke.mockResolvedValueOnce({
      data: null,
      error: { message: 'invalid_token' },
    });
    await expect(
      rescheduleByToken('bad', '2026-05-12T14:00:00Z'),
    ).rejects.toBeInstanceOf(InvalidManageTokenError);
  });
});

describe('bookAppointmentAsStaff', () => {
  const args = {
    tenantId: '00000000-0000-0000-0000-0000000000aa',
    serviceId: 'svc1',
    startsAt: '2026-05-10T14:00:00.000Z',
    guestName: 'Lina',
    guestEmail: 'lina@example.com',
  };

  it('returns the booking row from the RPC', async () => {
    rpc.mockResolvedValueOnce({
      data: [{ appointment_id: 'a1', manage_token: 'plaintext' }],
      error: null,
    });
    const result = await bookAppointmentAsStaff(args);
    expect(result.appointment_id).toBe('a1');
    expect(result.manage_token).toBe('plaintext');
    expect(rpc).toHaveBeenCalledWith(
      'book_appointment_as_staff',
      expect.objectContaining({
        p_tenant_id: args.tenantId,
        p_service_id: args.serviceId,
        p_starts_at: args.startsAt,
        p_guest_name: args.guestName,
        p_guest_email: args.guestEmail,
      }),
    );
  });

  it('throws ForbiddenError when the RPC raises forbidden', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'forbidden', code: '42501' },
    });
    await expect(bookAppointmentAsStaff(args)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('throws SlotTakenError on EXCLUDE collision', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'slot_taken' },
    });
    await expect(bookAppointmentAsStaff(args)).rejects.toBeInstanceOf(SlotTakenError);
  });
});

describe('searchGuestContacts', () => {
  it('returns matches and applies tenant + ilike filters with limit 5', async () => {
    chain.limit.mockResolvedValueOnce({
      data: [{ id: 'g1', name: 'Lina', email: 'lina@example.com', phone: null }],
      error: null,
    });
    const result = await searchGuestContacts('t1', 'lina');
    expect(result).toEqual([
      { id: 'g1', name: 'Lina', email: 'lina@example.com', phone: null },
    ]);
    expect(chain.from).toHaveBeenCalledWith('guest_contacts');
    expect(chain.eq).toHaveBeenCalledWith('tenant_id', 't1');
    expect(chain.ilike).toHaveBeenCalledWith('email', '%lina%');
    expect(chain.limit).toHaveBeenCalledWith(5);
  });

  it('returns an empty array for an empty needle without querying', async () => {
    const result = await searchGuestContacts('t1', '   ');
    expect(result).toEqual([]);
    expect(chain.from).not.toHaveBeenCalled();
  });

  it('returns an empty array when there are no matches', async () => {
    chain.limit.mockResolvedValueOnce({ data: [], error: null });
    await expect(searchGuestContacts('t1', 'nomatch')).resolves.toEqual([]);
  });
});
