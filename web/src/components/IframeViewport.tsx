import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';

// Enhanced Iframe Component with Fullscreen
export const IframeViewport: React.FC<{ src: string; title: string }> = ({ src, title }) => {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const { t } = useTranslation();

  const toggleFullscreen = () => {
    setIsFullscreen(!isFullscreen);
  };

  if (isFullscreen) {
    return (
      <div className="fixed inset-0 z-50 bg-black">
        <div className="absolute top-4 right-4 z-10">
          <button
            onClick={toggleFullscreen}
            className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg transition-colors text-sm sm:text-base"
            aria-label={t('common.exitFullscreen')}
          >
            ✕ {t('common.exitFullscreen')}
          </button>
        </div>
        <iframe
          title={title}
          src={src}
          className="w-full h-full border-0"
          allowFullScreen
        />
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="absolute top-2 right-2 sm:top-4 sm:right-4 z-10">
        <button
          onClick={toggleFullscreen}
          className="bg-slate-700 hover:bg-slate-600 text-white px-2 py-1.5 sm:px-3 sm:py-2 rounded-lg transition-colors text-xs sm:text-sm"
          aria-label={t('common.enterFullscreen')}
        >
          ⛶ {t('common.enterFullscreen')}
        </button>
      </div>
      <iframe
        title={title}
        src={src}
        className="w-full h-[78vh] sm:h-[82vh] md:h-[86vh] min-h-[520px] border border-slate-600 rounded-lg"
        allowFullScreen
      />
    </div>
  );
};
