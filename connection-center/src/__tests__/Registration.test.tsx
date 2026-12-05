import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RegistrationPage } from '../pages/RegistrationPage';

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
});
