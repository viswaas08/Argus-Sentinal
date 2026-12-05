import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RegistrationPage } from '../pages/RegistrationPage';

const mocks = vi.hoisted(() => ({
  signInEmail: vi.fn(),
  signInGoogle: vi.fn(),
  invokeHostIpc: vi.fn(),
  setDoc: vi.fn(async () => undefined),
  updateDoc: vi.fn(async () => undefined),
  getDocs: vi.fn<() => Promise<{ docs: Array<{ data: () => Record<string, string> }> }>>(
    async () => ({ docs: [] })
  ),
  getDoc: vi.fn(async () => ({ exists: () => true, data: () => ({ name: 'Acme Corp' }) })),
}));

vi.mock('../services/firebase', () => ({
  auth: { currentUser: null },
  db: {},
  firebaseClientConfig: { apiKey: 'test-api-key', projectId: 'test-proj', authDomain: 'test.firebaseapp.com' },
  isFirebaseConfigured: true,
  signInEmail: mocks.signInEmail,
  signInGoogle: mocks.signInGoogle,
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({})),
  collectionGroup: vi.fn(() => ({})),
  doc: vi.fn(() => ({})),
  getDoc: mocks.getDoc,
  getDocs: mocks.getDocs,
  query: vi.fn(() => ({})),
  setDoc: mocks.setDoc,
  updateDoc: mocks.updateDoc,
  where: vi.fn(() => ({})),
}));

vi.mock('../services/tauriBridge', () => ({
  invokeHostIpc: mocks.invokeHostIpc,
}));

describe('Connection Center Registration', () => {
  it('renders Email and Google sign-in before organization selection', () => {
    render(
      <RegistrationPage
        systemInfo={{ os: 'windows', arch: 'x86_64', supported: true, hostname: 'win-box', webview2Available: true }}
        onRegistered={() => {}}
      />
    );
    expect(screen.getByText('Sign In with Email')).toBeInTheDocument();
    expect(screen.getByText('Continue with Google')).toBeInTheDocument();
  });

  it('delivers enrollment via claim_enrollment IPC and rolls back on local agent failure', async () => {
    mocks.signInEmail.mockResolvedValueOnce({ user: { uid: 'u-1' } });
    mocks.getDocs.mockResolvedValueOnce({
      docs: [{ data: () => ({ orgId: 'org-1', role: 'owner' }) }],
    });
    mocks.invokeHostIpc.mockResolvedValueOnce({
      ok: false,
      operation: 'claim_enrollment',
      error: 'Host Agent offline',
    });

    const onRegistered = vi.fn();
    render(
      <RegistrationPage
        systemInfo={{ os: 'windows', arch: 'x86_64', supported: true, hostname: 'win-box', webview2Available: true }}
        onRegistered={onRegistered}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('operator@company.com'), {
      target: { value: 'op@acme.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('Password'), {
      target: { value: 'Pass1234!' },
    });
    fireEvent.click(screen.getByText('Sign In with Email'));

    await waitFor(() => expect(screen.getByText('Enroll & Register Machine')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Enroll & Register Machine'));

    await waitFor(() => expect(screen.getByText(/Host Agent offline/i)).toBeInTheDocument());
    expect(screen.queryByText('Machine Registered & Synchronized')).not.toBeInTheDocument();
    expect(mocks.updateDoc).toHaveBeenCalled();
    expect(onRegistered).not.toHaveBeenCalled();
  });
});
