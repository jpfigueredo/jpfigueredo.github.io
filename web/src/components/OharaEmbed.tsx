import React from 'react';
import { Navigate, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { IframeViewport } from './IframeViewport';
import { oharaHash } from '../oharaHash';

export const OHARA_FRAME_TITLE = 'Ohara – Trilhas de Leitura';

// Body of the Ohara project page: title, a link to the app on its own and the
// app in an iframe. The page hash (#/obras/<id>...) goes to both, so a shared
// /projects/ohara#/obras/<id> opens that work. `src` is the app's index.html.
export const OharaEmbed: React.FC<{ src: string }> = ({ src }) => {
  const { t } = useTranslation();
  const { hash } = useLocation();
  const frameSrc = src + oharaHash(hash);

  return (
    <>
      <div className="mb-4 sm:mb-6">
        <h1 className="text-2xl sm:text-3xl font-bold text-white mb-2">
          <span className="text-neon">{t('ohara.title')}</span>
        </h1>
        <p className="text-slate-400 text-sm sm:text-base">{t('ohara.description')}</p>
        <p className="mt-2 text-sm">
          <a
            href={frameSrc}
            target="_blank"
            rel="noopener noreferrer"
            className="text-slate-400 hover:text-neon transition-colors"
          >
            {t('ohara.openOutside')} ↗
          </a>
        </p>
      </div>

      <IframeViewport src={frameSrc} title={OHARA_FRAME_TITLE} />
    </>
  );
};

// Endereço antigo da página do Ohara: redireciona mantendo query e âncora,
// para os links existentes continuarem funcionando.
export const LegacyOharaRedirect: React.FC = () => {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: '/projects/ohara', search, hash }} replace />;
};
