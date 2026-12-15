import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Logo } from '../components/Logo.js';

/**
 * The frame of the public pages (design: Main.dc.html): wordmark header, the page's
 * sections, and a footer. Light and dark follow the operating system, as in the staff app.
 */
export function PublicLayout({
  title,
  footer,
  children,
}: {
  /** The browser tab title. */
  title: string;
  /** Left side of the footer, e.g. "Last updated 2:14 PM · refreshes automatically". */
  footer?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    document.title = title;
  }, [title]);

  return (
    <div className="pub">
      <div className="pwrap">
        <header className="phead">
          <Link to="/" className="text-tx no-underline" aria-label="Bayview Status home">
            <Logo subtitle="Bayview Precision Fabrication" />
          </Link>
        </header>
        {/* display: contents keeps the sections in .pwrap's column and gap. */}
        <main className="contents">{children}</main>
        <footer className="pfoot">
          <span aria-live="polite">{footer}</span>
          <span>
            Times in Eastern Time · <Link to="/admin">IT staff sign-in</Link>
          </span>
        </footer>
      </div>
    </div>
  );
}
