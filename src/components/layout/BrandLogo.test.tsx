import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BrandLogo } from './BrandLogo';
import { MedSphereLogo } from '@/pages/public/landing/Navbar';

describe('BrandLogo & MedSphereLogo', () => {
  it('renders the main MedSphere AI logo image in BrandLogo without fallback text', () => {
    render(<BrandLogo />);
    const img = screen.getByRole('img', { name: 'MedSphere AI' });
    expect(img).toHaveAttribute('src', '/medshereai.logo.png');
    expect(screen.queryByText(/Connected Healthcare/i)).not.toBeInTheDocument();
  });

  it('supports compact and inverted variants on BrandLogo', () => {
    const { rerender } = render(<BrandLogo compact />);
    expect(screen.getByRole('img', { name: 'MedSphere AI' }).className).toContain('h-8');

    rerender(<BrandLogo inverted />);
    const wrapper = screen.getByRole('img', { name: 'MedSphere AI' }).parentElement;
    expect(wrapper?.className).toContain('bg-white/95');
  });

  it('renders the main MedSphere AI logo image inside MedSphereLogo link on landing', () => {
    render(
      <MemoryRouter>
        <MedSphereLogo />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'MedSphere AI' });
    expect(link).toHaveAttribute('href', '/');
    const img = screen.getByRole('img', { name: 'MedSphere AI' });
    expect(img).toHaveAttribute('src', '/medshereai.logo.png');
    expect(screen.queryByText(/Connected Healthcare/i)).not.toBeInTheDocument();
  });
});
