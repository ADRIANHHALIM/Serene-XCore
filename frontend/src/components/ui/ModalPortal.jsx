import { createPortal } from 'react-dom';
import { useEffect, useState } from 'react';

function getModalRoot() {
  let root = document.getElementById('serene-modal-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'serene-modal-root';
    // CRITICAL: NO position style! Let children use position: fixed relative to viewport.
    document.body.appendChild(root);
  }
  return root;
}

function getPortalTarget() {
  if (typeof document === 'undefined') return null;
  if (document.fullscreenElement) {
    return document.fullscreenElement;
  }
  return getModalRoot();
}

const ModalPortal = ({ children, disableScroll = true }) => {
  // Initialize synchronously on the client to avoid a 1-frame empty render blip on modal open.
  const [portalTarget, setPortalTarget] = useState(() => getPortalTarget());

  useEffect(() => {
    const syncTarget = () => {
      setPortalTarget(getPortalTarget());
    };
    syncTarget();
    document.addEventListener('fullscreenchange', syncTarget);

    let cleanupScroll = undefined;
    if (disableScroll) {
      const originalStyle = window.getComputedStyle(document.body).overflow;
      document.body.style.overflow = 'hidden';
      cleanupScroll = () => {
        document.body.style.overflow = originalStyle;
      };
    }

    return () => {
      document.removeEventListener('fullscreenchange', syncTarget);
      if (cleanupScroll) cleanupScroll();
    };
  }, [disableScroll]);

  if (!portalTarget) return null;

  return createPortal(children, portalTarget);
};

export default ModalPortal;
