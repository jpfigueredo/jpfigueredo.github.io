import React from 'react';
import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LanguageSelector } from './LanguageSelector';

// Full-page message in the home page's look, with a way back home. Kept free
// of the site layout (header, sidebar, starfield): the error page must still
// render when one of those is what failed.
const StatusPage: React.FC<{ label: string; title: string; description: string }> = ({
  label,
  title,
  description,
}) => {
  const { t } = useTranslation();
  return (
    <div className="min-h-screen bg-[#0B0F1A] text-[#F5F1E8]">
      <div className="fixed top-4 right-4" style={{ zIndex: 10000 }}>
        <LanguageSelector />
      </div>
      <main className="max-w-3xl mx-auto px-5 sm:px-8 pt-24 sm:pt-32 pb-16">
        <p className="font-mono text-xs tracking-[0.2em] uppercase text-[#F97316] mb-4">{label}</p>
        <h1 className="text-4xl sm:text-6xl font-bold leading-[1.05] tracking-tight mb-5">{title}</h1>
        <p className="text-base sm:text-lg text-[#c9c1b0] max-w-2xl mb-10">{description}</p>
        <Link
          to="/"
          className="inline-block px-6 py-3 bg-[#2563EB] text-white font-semibold rounded-lg hover:opacity-90 transition"
        >
          {t('status.backHome')}
        </Link>
      </main>
    </div>
  );
};

// Route `*`: any address the router has no route for.
export const NotFoundPage: React.FC = () => {
  const { t } = useTranslation();
  return (
    <StatusPage
      label={t('status.notFound.label')}
      title={t('status.notFound.title')}
      description={t('status.notFound.description')}
    />
  );
};

// errorElement of the root route: an error thrown while a page renders (or a
// 404 the router raises itself). Shows no error message and no stack trace;
// React and React Router still report the error in the console.
export const RouteErrorPage: React.FC = () => {
  const error = useRouteError();
  const { t } = useTranslation();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;
  return (
    <StatusPage
      label={t('status.error.label')}
      title={t('status.error.title')}
      description={t('status.error.description')}
    />
  );
};
