import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from '../App';

describe('Connection Center Foundation', () => {
  it('locks registration and integration center until host service is verified', () => {
    render(<App />);
    const regBtn = screen.getByText('2. Machine Registration').closest('button');
    const intBtn = screen.getByText('3. Integration Center').closest('button');
    expect(regBtn).toBeDisabled();
    expect(intBtn).toBeDisabled();
  });
});
