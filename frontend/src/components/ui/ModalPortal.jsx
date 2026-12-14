import { createPortal } from 'react-dom';
import { useEffect, useState } from 'react';

// Fungsi untuk memastikan root element selalu ada
function getModalRoot() {
  let root = document.getElementById('serene-modal-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'serene-modal-root';
    // CRITICAL: NO position style! Let children use position: fixed relative to viewport
    // Adding position: relative here breaks fixed positioning for all modals
    document.body.appendChild(root);
  }
  return root;
}

function getPortalTarget() {
  if (typeof document !== 'undefined' && document.fullscreenElement) {
    return document.fullscreenElement;
  }
  return getModalRoot();
}

const ModalPortal = ({ children, disableScroll = true }) => {
  const [mounted, setMounted] = useState(false);
  const [portalTarget, setPortalTarget] = useState(null);

  useEffect(() => {
    setMounted(true);
    const syncTarget = () => {
      setPortalTarget(getPortalTarget());
    };
    syncTarget();
    document.addEventListener('fullscreenchange', syncTarget);

    // LOGIC SCROLL LOCK YANG AMAN (Hanya Mainkan Overflow)
    let cleanupScroll = undefined;
    if (disableScroll) {
      // Simpan overflow asli untuk dikembalikan nanti
      const originalStyle = window.getComputedStyle(document.body).overflow;
      document.body.style.overflow = 'hidden'; // Kunci scroll
      cleanupScroll = () => {
        document.body.style.overflow = originalStyle; // Lepas kunci
      };
    }

    return () => {
      document.removeEventListener('fullscreenchange', syncTarget);
      if (cleanupScroll) cleanupScroll();
    };
  }, [disableScroll]);

  // Jangan render apa-apa sampai client-side siap (Hydration fix)
  if (!mounted || !portalTarget) return null;

  return createPortal(children, portalTarget);
};

export default ModalPortal;