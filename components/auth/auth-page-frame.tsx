import Link from "next/link";
import type { ReactNode } from "react";

type AuthPageFrameProps = {
  activeLink: "login" | "register" | null;
  children?: ReactNode;
  closeHref?: string;
  description?: string;
  modal?: boolean;
  title?: string;
};

const LANDING_MODULES = [
  {
    title: "Customer Management",
    previewTitle: "Customers",
    icon: "👥",
    previewDescription: "Manage contacts & accounts",
    description: "Manage customer profiles, contacts, and account history.",
  },
  {
    title: "Product Management",
    previewTitle: "Products",
    icon: "📦",
    previewDescription: "Catalog & inventory",
    description: "Maintain product details, categories, and pricing.",
  },
  {
    title: "Human Resources",
    previewTitle: "Human Resources",
    icon: "👤",
    previewDescription: "Employees & organization",
    description: "Organize employee records and HR information.",
  },
  {
    title: "Sales Management",
    previewTitle: "Sales",
    icon: "📈",
    previewDescription: "Orders & revenue",
    description: "Track sales orders, details, and revenue.",
  },
] as const;

function LandingPage() {
  return (
    <main className="landing-page">
      <header className="landing-header">
        <div className="landing-header-inner">
          <Link className="brand" href="/">
            <span aria-hidden="true" className="brand-mark">
              H
            </span>
            <span>Hope, Inc. ERP</span>
          </Link>
          <nav aria-label="Account navigation" className="landing-nav">
            <Link className="landing-signin" href="/login">
              Sign In
            </Link>
            <Link
              className="button button-primary landing-register"
              href="/register"
            >
              Register
            </Link>
          </nav>
        </div>
      </header>

      <section aria-label="About Hope Inc. ERP" className="landing-hero">
        <div className="landing-copy">
          <p className="eyebrow">One unified system</p>
          <h1>
            Work Smarter. <span className="landing-headline-accent">Manage Better.</span>
          </h1>
          <p className="landing-description">
            Hope, Inc. ERP unifies Customer Management, Product Catalog, Human
            Resources, and Sales into one powerful platform. Built for teams of
            every size.
          </p>
          <div className="landing-actions">
            <Link className="button button-primary" href="/login">
              Sign In to Dashboard
            </Link>
            <Link className="button button-outline" href="/register">
              Register
            </Link>
          </div>
        </div>

        <div
          aria-label="Preview of the Hope Inc. ERP dashboard"
          className="landing-preview"
        >
          <div className="landing-preview-heading">
            <span aria-hidden="true" className="landing-preview-dot" />
            <span aria-hidden="true" className="landing-preview-dot" />
            <span aria-hidden="true" className="landing-preview-dot" />
            <strong>Hope, Inc. ERP Dashboard</strong>
            <span aria-hidden="true" className="landing-preview-window">
              •••
            </span>
          </div>
          <div className="landing-preview-grid">
            {LANDING_MODULES.map((module) => (
              <div className="landing-preview-tile" key={module.title}>
                <span aria-hidden="true" className="landing-preview-icon">
                  {module.icon}
                </span>
                <strong>{module.previewTitle}</strong>
                <small>{module.previewDescription}</small>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section
        aria-labelledby="landing-modules-title"
        className="landing-modules"
      >
        <div className="landing-section-heading">
          <h2 id="landing-modules-title">Everything you need to grow</h2>
          <p>Four core modules. Three user roles. One unified system.</p>
        </div>
        <div className="landing-module-grid">
          {LANDING_MODULES.map((module) => (
            <article className="landing-module-card" key={module.title}>
              <span aria-hidden="true" className="landing-module-number">
                {module.icon}
              </span>
              <h3>{module.title}</h3>
              <p>{module.description}</p>
            </article>
          ))}
        </div>
      </section>

      <footer className="landing-footer">
        <p>
          © {new Date().getFullYear()} Hope, Inc. ERP System · All rights
          reserved
        </p>
      </footer>
    </main>
  );
}

export function AuthPageFrame({
  activeLink,
  children,
  closeHref,
  description,
  modal = false,
  title,
}: AuthPageFrameProps) {
  if (activeLink === null && !children && !modal) {
    return <LandingPage />;
  }

  const authCard = children ? (
    <section
      aria-label={title ?? "Account form"}
      aria-labelledby="showcase-card-title"
      aria-modal={modal || undefined}
      className={`showcase-auth-card${modal ? " showcase-auth-modal" : ""}`}
      role={modal ? "dialog" : undefined}
    >
      <div className="showcase-card-toolbar">
        <span className="showcase-card-label">HOPE, INC.</span>
        <Link
          aria-label="Close and return to the landing page"
          className="showcase-card-close"
          href={closeHref ?? "/login"}
        >
          ×
        </Link>
      </div>
      {title && description ? (
        <header className="showcase-card-heading">
          <h2 id="showcase-card-title">{title}</h2>
          <p>{description}</p>
        </header>
      ) : null}
      {children}
    </section>
  ) : null;

  return (
    <main className="auth-showcase">
      <header className="showcase-nav">
        <div className="showcase-nav-inner">
          <Link className="showcase-brand" href="/">
            <span className="showcase-brand-mark" aria-hidden="true">
              H
            </span>
            <span className="showcase-brand-name">
              Hope, Inc.
              <small>ERP</small>
            </span>
          </Link>
          <nav aria-label="Account navigation" className="showcase-nav-links">
            <Link
              aria-current={activeLink === "login" ? "page" : undefined}
              className={activeLink === "login" ? "is-active" : undefined}
              href="/login"
            >
              Sign In
            </Link>
            <Link
              aria-current={activeLink === "register" ? "page" : undefined}
              className={`showcase-register-link${activeLink === "register" ? " is-active" : ""}`}
              href="/register"
            >
              Register
            </Link>
          </nav>
        </div>
      </header>

      <div
        className={`showcase-content${modal || !children ? " showcase-content-landing" : ""}`}
      >
        <section aria-label="About Hope Inc. ERP" className="showcase-intro">
          <p className="showcase-eyebrow">
            <span aria-hidden="true" />
            One unified system
          </p>
          <h1>
            Work Smarter. <span className="landing-headline-accent">Manage Better.</span>
          </h1>
          <p className="showcase-description">
            Hope, Inc. ERP unifies Customer Management, Product Catalog, Human
            Resources, and Sales into one powerful platform. Built for teams of
            every size.
          </p>
          <div className="showcase-actions">
            <Link className="button button-primary" href="/login">
              Sign In <span aria-hidden="true">→</span>
            </Link>
            <Link className="button button-secondary" href="/register">
              Create Account
            </Link>
          </div>
        </section>
        {!modal ? authCard : null}
      </div>
      {modal && authCard ? (
        <div className="showcase-modal-layer">
          <div aria-hidden="true" className="showcase-modal-backdrop" />
          {authCard}
        </div>
      ) : null}
    </main>
  );
}
